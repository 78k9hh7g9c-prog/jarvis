// servicos/leitura-link.js
// Leitura de link em todos os modos textuais: HTML/artigo, texto puro
// e PDF (extracao propria, sem dependencia). Redirect/encurtado segue
// revalidando cada salto contra SSRF (url-segura). Falha, login e
// paywall voltam como motivo honesto, nunca texto inventado.

const http = require('http');
const https = require('https');
const zlib = require('zlib');
const { validarUrlPublica, criarLookupFixo } = require('./url-segura');

const LIMITE_BYTES = 20 * 1024 * 1024; // Teto do download (PDF de TCC cabe; gigante nao trava)
const LIMITE_TEXTO = 60000;
const LIMITE_TEXTO_PDF = 400000; // Extracao interna p/ achar sumario/titulos; amostra do resumo tem teto proprio
const TIMEOUT_PADRAO_MS = 120000; // Download: ate 2 min (pedido da Bun)
const TIMEOUT_CONEXAO_MS = 20000; // Conectar+esperar headers: servidor morto nao segura 2 min

function htmlParaTexto(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|section|article|h1|h2|h3|h4|h5|li|tr|br|blockquote)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (m, n) => {
      const c = Number(n);
      return c > 31 && c < 0x110000 ? String.fromCodePoint(c) : ' ';
    })
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

// --- PDF: extracao de texto sem dependencia ---
// Le os streams (FlateDecode via zlib) e os operadores de texto
// Tj/TJ/'/" com strings literais e hexadecimais, aplicando ToUnicode
// CMap quando existir. PDF escaneado (so imagem) nao tem operador de
// texto: volta vazio e quem chama avisa honesto.

function decodificarStringPdf(bruto) {
  // String literal PDF: escapes \( \) \\ \n \r \t e octal \ddd.
  let saida = '';
  for (let i = 0; i < bruto.length; i++) {
    const c = bruto[i];
    if (c !== '\\') { saida += c; continue; }
    const prox = bruto[++i];
    if (prox === undefined) break;
    if (prox === 'n') saida += '\n';
    else if (prox === 'r') saida += '\r';
    else if (prox === 't') saida += '\t';
    else if (prox === 'b') saida += '\b';
    else if (prox === 'f') saida += '\f';
    else if (prox === '(' || prox === ')' || prox === '\\') saida += prox;
    else if (/[0-7]/.test(prox)) {
      let octal = prox;
      while (octal.length < 3 && /[0-7]/.test(bruto[i + 1] || '')) octal += bruto[++i];
      saida += String.fromCharCode(parseInt(octal, 8));
    } else if (prox !== '\n' && prox !== '\r') saida += prox;
  }
  return saida;
}

// Bytes de string PDF (literal ou hex) -> texto: UTF-16BE com BOM,
// senao latin1 (WinAnsi aproxima bem o portugues de PDF antigo).
function bytesPdfParaTexto(bytes) {
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let s = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) s += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    return s;
  }
  return Buffer.from(bytes).toString('latin1');
}

function stringLiteralParaBytes(conteudoLatin1) {
  const decodificada = decodificarStringPdf(conteudoLatin1);
  const bytes = [];
  for (const ch of decodificada) bytes.push(ch.charCodeAt(0) & 0xff);
  return bytes;
}

function hexParaBytes(hex) {
  const limpo = String(hex || '').replace(/\s+/g, '');
  const par = limpo.length % 2 ? limpo + '0' : limpo;
  const bytes = [];
  for (let i = 0; i < par.length; i += 2) bytes.push(parseInt(par.slice(i, i + 2), 16));
  return bytes;
}

// ToUnicode CMaps: <codigo> <unicode> em beginbfchar/beginbfrange.
function extrairCMaps(textoPdfLatin1, streamsDecodificados) {
  const mapas = [];
  const fontes = [textoPdfLatin1, ...streamsDecodificados];
  for (const fonte of fontes) {
    if (!fonte.includes('beginbf')) continue;
    const mapa = new Map();
    for (const m of fonte.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      const codigo = parseInt(m[1], 16);
      const destino = bytesPdfParaTexto(hexParaBytes(m[2]));
      if (destino) mapa.set(codigo, destino);
    }
    for (const m of fonte.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      const ini = parseInt(m[1], 16);
      const fim = parseInt(m[2], 16);
      const base = parseInt(m[3], 16);
      if (fim - ini >= 0 && fim - ini < 2000) {
        for (let c = ini; c <= fim; c++) mapa.set(c, String.fromCharCode(base + (c - ini)));
      }
    }
    if (mapa.size) mapas.push(mapa);
  }
  return mapas;
}

function aplicarCMap(bytes, mapas) {
  if (!mapas.length) return bytesPdfParaTexto(bytes);
  // Codigo de 2 bytes (fontes CID) ou 1 byte, conforme o mapa casar.
  for (const mapa of mapas) {
    let saida = '';
    let casou = 0;
    for (let i = 0; i < bytes.length;) {
      const dois = i + 1 < bytes.length ? (bytes[i] << 8) | bytes[i + 1] : null;
      if (dois !== null && mapa.has(dois)) { saida += mapa.get(dois); i += 2; casou++; }
      else if (mapa.has(bytes[i])) { saida += mapa.get(bytes[i]); i += 1; casou++; }
      else { saida += bytesPdfParaTexto([bytes[i]]); i += 1; }
    }
    if (casou >= Math.max(1, bytes.length / 4)) return saida;
  }
  return bytesPdfParaTexto(bytes);
}

function textoDoStreamConteudo(conteudo, mapas) {
  if (!/\b(BT|Tj|TJ)\b/.test(conteudo)) return '';
  let saida = '';
  // Tokeniza strings literais/hex e operadores, na ordem.
  const re = /\((?:\\.|[^\\()])*\)|<([0-9A-Fa-f\s]+)>|\b(Tj|TJ|'|"|Td|TD|ET)\b|(T\*)|(-?\d+(?:\.\d+)?)/g;
  let ultimoBytes = null;
  let dentroArray = false;
  let partesArray = [];
  let m;
  const empurrar = (bytes) => {
    if (dentroArray) partesArray.push(bytes);
    else ultimoBytes = bytes;
  };
  // Arrays TJ: [...] TJ com numeros de kerning (negativo grande = espaco).
  const reArray = /\[([\s\S]*?)\]\s*TJ/g;
  const arrays = [];
  let ma;
  while ((ma = reArray.exec(conteudo))) arrays.push({ inicio: ma.index, fim: reArray.lastIndex, corpo: ma[1] });

  let cursor = 0;
  const processarTrecho = (trecho) => {
    re.lastIndex = 0;
    while ((m = re.exec(trecho))) {
      const tok = m[0];
      if (tok.startsWith('(')) empurrar(stringLiteralParaBytes(tok.slice(1, -1)));
      else if (tok.startsWith('<')) empurrar(hexParaBytes(m[1]));
      else if (tok === 'Tj' || tok === "'" || tok === '"') {
        if (ultimoBytes) saida += aplicarCMap(ultimoBytes, mapas);
        if (tok !== 'Tj') saida += '\n';
        ultimoBytes = null;
      } else if (tok === 'Td' || tok === 'TD' || tok === 'T*' || tok === 'ET') {
        saida += '\n';
      }
    }
  };
  for (const arr of arrays) {
    processarTrecho(conteudo.slice(cursor, arr.inicio));
    dentroArray = true;
    partesArray = [];
    // Dentro do array: strings e numeros de ajuste.
    const reItem = /\((?:\\.|[^\\()])*\)|<([0-9A-Fa-f\s]+)>|(-?\d+(?:\.\d+)?)/g;
    let mi;
    while ((mi = reItem.exec(arr.corpo))) {
      const tok = mi[0];
      if (tok.startsWith('(')) partesArray.push({ bytes: stringLiteralParaBytes(tok.slice(1, -1)) });
      else if (tok.startsWith('<')) partesArray.push({ bytes: hexParaBytes(mi[1]) });
      else if (Number(tok) < -120) partesArray.push({ espaco: true });
    }
    dentroArray = false;
    for (const parte of partesArray) {
      saida += parte.espaco ? ' ' : aplicarCMap(parte.bytes, mapas);
    }
    cursor = arr.fim;
  }
  processarTrecho(conteudo.slice(cursor));
  return saida;
}

function extrairTextoPdf(buffer, limite = LIMITE_TEXTO_PDF) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (buf.slice(0, 5).toString('latin1') !== '%PDF-') return '';
  const bruto = buf.toString('latin1');
  const streams = [];
  const reStream = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m;
  while ((m = reStream.exec(bruto))) {
    const dados = Buffer.from(m[1], 'latin1');
    let decodificado = null;
    try { decodificado = zlib.inflateSync(dados); } catch { /* nao e Flate */ }
    if (!decodificado) {
      try { decodificado = zlib.inflateRawSync(dados); } catch { /* segue cru */ }
    }
    streams.push((decodificado || dados).toString('latin1'));
  }
  const mapas = extrairCMaps(bruto, streams);
  const partes = [];
  for (const stream of streams) {
    const texto = textoDoStreamConteudo(stream, mapas);
    if (texto.trim()) partes.push(texto);
  }
  // PDF sem stream comprimido: operadores podem estar no corpo cru.
  if (!partes.length) {
    const texto = textoDoStreamConteudo(bruto, mapas);
    if (texto.trim()) partes.push(texto);
  }
  return partes.join('\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim()
    .slice(0, limite);
}

// Outline (marcadores) do PDF: /Title dos itens de sumario. O /Title
// solto dos metadados nao basta: so vale com 3+ titulos distintos.
function extrairOutlinePdf(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (buf.slice(0, 5).toString('latin1') !== '%PDF-') return [];
  const bruto = buf.toString('latin1');
  const titulos = [];
  const vistos = new Set();
  const re = /\/Title\s*(\((?:\\.|[^\\()])*\)|<([0-9A-Fa-f\s]+)>)/g;
  let m;
  while ((m = re.exec(bruto))) {
    const titulo = (m[2] ? bytesPdfParaTexto(hexParaBytes(m[2])) : bytesPdfParaTexto(stringLiteralParaBytes(m[1].slice(1, -1))))
      .replace(/\s+/g, ' ').trim();
    const chave = titulo.toLowerCase();
    if (titulo.length < 3 || titulo.length > 160 || vistos.has(chave)) continue;
    vistos.add(chave);
    titulos.push(titulo);
    if (titulos.length >= 120) break;
  }
  return titulos.length >= 3 ? titulos : [];
}

// --- Download seguro com redirect revalidado ---

// Pedido como navegador comum. A 2a tentativa e diferente de verdade:
// outro UA, sem compressao e Range cobrindo o limite, pra repositorio
// que segura o pedido "de robo" responder de outro jeito.
function montarHeadersLeitura(tentativa, limiteBytes) {
  if (tentativa >= 2) {
    return {
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0',
      Accept: 'application/pdf,text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
      'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.5',
      'Accept-Encoding': 'identity',
      Range: 'bytes=0-' + Math.max(0, (limiteBytes || LIMITE_BYTES) - 1),
      'Cache-Control': 'no-cache',
      Connection: 'close'
    };
  }
  return {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/pdf,text/plain;q=0.9,*/*;q=0.5',
    'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.5',
    'Accept-Encoding': 'gzip, deflate, br'
  };
}

function baixarUmaVez(urlObj, validacao, timeoutMs, limiteBytes, transporte, contexto = {}) {
  const tentativa = contexto.tentativa || 1;
  const headers = montarHeadersLeitura(tentativa, limiteBytes);
  const timeoutConexaoMs = Math.min(
    contexto.timeoutConexaoMs || TIMEOUT_CONEXAO_MS, timeoutMs);
  const logFase = typeof contexto.logFase === 'function' ? contexto.logFase : () => {};
  if (typeof transporte === 'function') {
    logFase('conectando');
    return Promise.resolve(transporte(urlObj.toString(), validacao, {
      tentativa, headers, timeoutMs, timeoutConexaoMs, logFase
    }));
  }
  return new Promise((resolve) => {
    const cliente = urlObj.protocol === 'http:' ? http : https;
    let resolvido = false;
    let fase = 'conectando';
    let timerConexao = null;
    let timerDownload = null;
    const concluir = (resultado) => {
      if (resolvido) return;
      resolvido = true;
      clearTimeout(timerConexao);
      clearTimeout(timerDownload);
      resolve({ ...resultado, faseFinal: fase });
    };
    logFase(fase);
    const req = cliente.get(urlObj, {
      lookup: criarLookupFixo(validacao.enderecos),
      headers
    }, (res) => {
      fase = 'baixando';
      clearTimeout(timerConexao);
      logFase(fase, { status: res.statusCode || 0 });
      // Download tem ate timeoutMs (2 min) a partir dos headers.
      timerDownload = setTimeout(() => {
        req.destroy();
        concluir({ status: 0, headers: {}, corpo: Buffer.alloc(0), timeout: true });
      }, timeoutMs);
      const codificacao = String((res.headers || {})['content-encoding'] || '').toLowerCase();
      let fluxo = res;
      if (codificacao.includes('gzip')) fluxo = res.pipe(zlib.createGunzip());
      else if (codificacao.includes('deflate')) fluxo = res.pipe(zlib.createInflate());
      else if (codificacao.includes('br')) fluxo = res.pipe(zlib.createBrotliDecompress());
      const pedacos = [];
      let total = 0;
      fluxo.on('data', (chunk) => {
        total += chunk.length;
        if (total > limiteBytes) {
          req.destroy();
          concluir({ status: res.statusCode || 0, headers: res.headers || {}, corpo: Buffer.alloc(0), grandeDemais: true, bytes: total });
          return;
        }
        pedacos.push(chunk);
      });
      fluxo.on('end', () => concluir({
        status: res.statusCode || 0, headers: res.headers || {},
        corpo: Buffer.concat(pedacos), bytes: total
      }));
      fluxo.on('error', () => concluir({ status: 0, headers: {}, corpo: Buffer.alloc(0), erroRede: true, bytes: total }));
      res.on('error', () => concluir({ status: 0, headers: {}, corpo: Buffer.alloc(0), erroRede: true, bytes: total }));
    });
    // Conectar + esperar headers tem teto curto: se o servidor nao
    // responde nada, nao segura os 2 min do download.
    timerConexao = setTimeout(() => {
      req.destroy();
      concluir({ status: 0, headers: {}, corpo: Buffer.alloc(0), timeout: true, bytes: 0 });
    }, timeoutConexaoMs);
    req.on('socket', (socket) => {
      const conectado = () => {
        if (fase === 'conectando') { fase = 'esperando'; logFase(fase); }
      };
      if (socket.connecting) {
        socket.once(urlObj.protocol === 'https:' ? 'secureConnect' : 'connect', conectado);
      } else conectado();
    });
    req.on('error', () => concluir({ status: 0, headers: {}, corpo: Buffer.alloc(0), erroRede: true, bytes: 0 }));
  });
}

const MARCAS_BLOQUEIO = /(paywall|assine para (ler|continuar)|conteudo exclusivo para assinantes|faca login para (ler|continuar|acessar)|sign in to continue|subscribe to continue|enable javascript|verifique que voce nao e um robo|are you a robot|captcha)/i;

function interpretarConteudo(corpo, contentType, urlFinal) {
  const buf = Buffer.isBuffer(corpo) ? corpo : Buffer.from(String(corpo || ''), 'utf8');
  const ct = String(contentType || '').toLowerCase();
  const ehPdf = buf.slice(0, 5).toString('latin1') === '%PDF-' ||
    ct.includes('application/pdf') || /\.pdf(\?|#|$)/i.test(String(urlFinal || ''));
  if (ehPdf) {
    const texto = extrairTextoPdf(buf);
    if (texto.length < 180) return { ok: false, texto: '', tipo: 'pdf', motivo: 'pdf_sem_texto' };
    return { ok: true, texto, tipo: 'pdf', motivo: 'ok', outline: extrairOutlinePdf(buf) };
  }
  if (/^(image|video|audio|application\/(zip|octet-stream|x-))/.test(ct)) {
    return { ok: false, texto: '', tipo: 'binario', motivo: 'tipo_nao_textual' };
  }
  const bruto = buf.toString('utf8');
  const pareceHtml = ct.includes('html') || /<\s*(html|body|article|div|p)[\s>]/i.test(bruto.slice(0, 4000));
  const texto = (pareceHtml ? htmlParaTexto(bruto) : bruto.replace(/\r\n/g, '\n').trim()).slice(0, LIMITE_TEXTO);
  if (texto.length < 180) {
    const bloqueado = MARCAS_BLOQUEIO.test(bruto) || MARCAS_BLOQUEIO.test(texto);
    return { ok: false, texto: '', tipo: pareceHtml ? 'html' : 'texto', motivo: bloqueado ? 'conteudo_bloqueado' : 'conteudo_insuficiente' };
  }
  if (MARCAS_BLOQUEIO.test(texto.slice(0, 3000)) && texto.length < 1200) {
    return { ok: false, texto: '', tipo: 'html', motivo: 'conteudo_bloqueado' };
  }
  return { ok: true, texto, tipo: pareceHtml ? 'html' : 'texto', motivo: 'ok' };
}

// Le um link (HTML, texto puro ou PDF), seguindo redirect/encurtado
// com revalidacao SSRF a cada salto. opcoes: timeoutMs, limiteBytes,
// redirects, resolver (DNS mock), transporte (mock de rede p/ teste).
async function lerLinkUmaVez(link, opcoes = {}) {
  const timeoutMs = opcoes.timeoutMs || TIMEOUT_PADRAO_MS;
  const limiteBytes = opcoes.limiteBytes || LIMITE_BYTES;
  let atual = String(link || '').trim();
  let redirects = opcoes.redirects === undefined ? 5 : opcoes.redirects;
  while (true) {
    const validacao = await validarUrlPublica(atual, { resolver: opcoes.resolver });
    if (!validacao.ok) return { ok: false, texto: '', tipo: '', urlFinal: atual, motivo: validacao.motivo };
    const resposta = await baixarUmaVez(validacao.url, validacao, timeoutMs, limiteBytes, opcoes.transporte, opcoes);
    const status = resposta.status || 0;
    const headers = resposta.headers || {};
    if (status >= 300 && status < 400 && headers.location) {
      if (redirects <= 0) return { ok: false, texto: '', tipo: '', urlFinal: atual, motivo: 'redirects_demais' };
      try {
        atual = new URL(headers.location, validacao.url.toString()).toString();
      } catch {
        return { ok: false, texto: '', tipo: '', urlFinal: atual, motivo: 'redirect_invalido' };
      }
      redirects--;
      continue;
    }
    if (resposta.grandeDemais || (resposta.corpo && resposta.corpo.length > limiteBytes)) return { ok: false, texto: '', tipo: '', urlFinal: atual, motivo: 'arquivo_grande_demais' };
    if (resposta.timeout) return { ok: false, texto: '', tipo: '', urlFinal: atual, motivo: 'timeout', faseFinal: resposta.faseFinal || '', bytes: resposta.bytes || 0 };
    if (resposta.erroRede || !status) return { ok: false, texto: '', tipo: '', urlFinal: atual, motivo: 'erro_rede', faseFinal: resposta.faseFinal || '', bytes: resposta.bytes || 0 };
    if (status === 401 || status === 403) return { ok: false, texto: '', tipo: '', urlFinal: atual, motivo: 'conteudo_bloqueado' };
    if ((status < 200 || status >= 300) && status !== 206) return { ok: false, texto: '', tipo: '', urlFinal: atual, motivo: 'http_' + status };
    const interpretado = interpretarConteudo(resposta.corpo, headers['content-type'], atual);
    return { ...interpretado, urlFinal: atual };
  }
}

// Timeout ganha 1 retry automatico (repositorio lento acorda na 2a).
// Log por tentativa: host, status, tamanho e tempo, sem URL/query.
async function lerLink(link, opcoes = {}) {
  const tentativas = opcoes.tentativas === undefined ? 2 : Math.max(1, opcoes.tentativas);
  let host = '';
  try { host = new URL(String(link || '')).hostname; } catch {}
  let resultado = null;
  for (let tentativa = 1; tentativa <= tentativas; tentativa++) {
    const inicio = Date.now();
    const logFase = (fase, extra = {}) => {
      console.log('[LEITURA] tentativa=' + tentativa + ' fase=' + fase + ' host=' + host +
        (extra.status ? ' status=' + extra.status : ''));
    };
    resultado = await lerLinkUmaVez(link, { ...opcoes, tentativa, logFase });
    try { host = new URL(resultado.urlFinal || link).hostname; } catch {}
    console.log('[LEITURA] tentativa=' + tentativa + ' fase=fim host=' + host +
      ' ok=' + Boolean(resultado.ok) + ' motivo=' + (resultado.motivo || '') +
      ' tipo=' + (resultado.tipo || '') +
      (resultado.faseFinal ? ' parou=' + resultado.faseFinal : '') +
      (resultado.bytes ? ' bytes=' + resultado.bytes : '') +
      ' ms=' + (Date.now() - inicio));
    // 2a tentativa diferente so pra servidor que nao respondeu;
    // erro de conteudo (403, escaneado, grande) nao repete.
    if (resultado.motivo !== 'timeout' && resultado.motivo !== 'erro_rede') break;
  }
  return resultado;
}

// Mensagem honesta por motivo, sem inventar conteudo.
function mensagemFalhaLeitura(motivo) {
  const mensagens = {
    pdf_sem_texto: 'Esse PDF nao tem texto extraivel (parece escaneado, so imagem), entao nao consigo resumir sem inventar. Se tiver o texto, cola aqui. 🙄',
    arquivo_grande_demais: 'Esse arquivo e grande demais pra eu ler de uma vez. Manda um trecho ou um link menor. 🙄',
    conteudo_bloqueado: 'Esse link esta bloqueado pra mim (login, paywall ou protecao do site), entao nao consigo ler sem inventar. Cola o texto aqui que eu resumo. 🙄',
    conteudo_insuficiente: 'Esse link quase nao tem texto legivel, entao nao consigo resumir sem inventar. Cola o trecho aqui. 🙄',
    tipo_nao_textual: 'Esse link nao e texto (parece imagem, video ou arquivo), entao nao tem o que resumir dele. 🙄',
    timeout: 'Esse link demorou demais pra abrir e o servidor nao respondeu. Se for PDF, manda o arquivo aqui como documento que eu resumo. 🙄',
    redirects_demais: 'Esse link fica redirecionando sem parar e eu nao cheguei no conteudo. Manda o link direto. 🙄'
  };
  return mensagens[motivo] ||
    'Nao consegui acessar o texto completo desse link para resumir sem inventar. Se quiser, cole aqui o trecho ou o texto do estudo. 🙄';
}

module.exports = {
  LIMITE_BYTES,
  LIMITE_TEXTO,
  TIMEOUT_PADRAO_MS,
  TIMEOUT_CONEXAO_MS,
  montarHeadersLeitura,
  htmlParaTexto,
  extrairTextoPdf,
  extrairOutlinePdf,
  LIMITE_TEXTO_PDF,
  interpretarConteudo,
  lerLink,
  mensagemFalhaLeitura
};
