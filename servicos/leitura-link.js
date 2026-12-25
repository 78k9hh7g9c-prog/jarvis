// servicos/leitura-link.js
// Leitura de link em todos os modos textuais: HTML/artigo, texto puro
// e PDF (extracao propria, sem dependencia). Redirect/encurtado segue
// revalidando cada salto contra SSRF (url-segura). Falha, login e
// paywall voltam como motivo honesto, nunca texto inventado.

const http = require('http');
const https = require('https');
const zlib = require('zlib');
const { validarUrlPublica, criarLookupFixo } = require('./url-segura');
const { LIMITE_TEXTO_PDF, extrairTextoPdf, extrairPdfDetalhado, pontuarLegibilidade, extrairOutlinePdf } = require('./pdf-texto');
const { extrairEpub } = require('./epub-texto');

const LIMITE_BYTES = 20 * 1024 * 1024; // Teto do download (PDF de TCC cabe; gigante nao trava)
const LIMITE_TEXTO = 60000;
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


// --- Download seguro com redirect revalidado ---

// Pedido como navegador comum. A 2a tentativa e diferente de verdade:
// outro UA, sem compressao e Range cobrindo o limite, pra repositorio
// que segura o pedido "de robo" responder de outro jeito.
function montarHeadersLeitura(tentativa, limiteBytes) {
  if (tentativa >= 2) {
    return {
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0',
      Accept: 'application/pdf,application/epub+zip,text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
      'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.5',
      'Accept-Encoding': 'identity',
      Range: 'bytes=0-' + Math.max(0, (limiteBytes || LIMITE_BYTES) - 1),
      'Cache-Control': 'no-cache',
      Connection: 'close'
    };
  }
  return {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/pdf,application/epub+zip,text/plain;q=0.9,*/*;q=0.5',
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
    const detalhe = extrairPdfDetalhado(buf);
    const outline = extrairOutlinePdf(buf);
    const metricas = {
      paginas: detalhe.paginas, charsLegiveis: detalhe.charsLegiveis,
      charsIlegiveis: detalhe.charsIlegiveis, modo: detalhe.modo
    };
    console.log('[RESUMO] origem=extracao-pdf modo=' + detalhe.modo +
      ' paginas=' + detalhe.paginas + ' titulos=' + outline.length +
      ' charsLegiveis=' + detalhe.charsLegiveis +
      ' charsIlegiveis=' + detalhe.charsIlegiveis);
    if (detalhe.texto.length < 180) {
      // Tinha operador de texto, mas saiu simbolo: fonte codificada
      // sem mapa legivel. Diferente de escaneado (sem texto nenhum).
      const motivo = detalhe.charsIlegiveis > 180 ? 'pdf_fonte_codificada' : 'pdf_sem_texto';
      return { ok: false, texto: '', tipo: 'pdf', motivo, metricas };
    }
    return { ok: true, texto: detalhe.texto, tipo: 'pdf', motivo: 'ok', outline, metricas, paginasTexto: detalhe.paginasTexto, paginasReais: detalhe.paginasReais };
  }
  // EPUB: mimetype/nome/link .epub, ou ZIP com cara de EPUB
  // (container.xml no diretorio) mesmo vindo como octet-stream.
  const ehEpub = ct.includes('epub') || /\.epub(\?|#|$)/i.test(String(urlFinal || '')) ||
    (buf.slice(0, 2).toString('latin1') === 'PK' &&
      buf.includes(Buffer.from('META-INF/container.xml')));
  if (ehEpub) {
    const epub = extrairEpub(buf);
    console.log('[RESUMO] origem=extracao-epub ok=' + epub.ok +
      ' capitulos=' + (epub.metricas ? epub.metricas.capitulos : 0) +
      ' chars=' + (epub.texto ? epub.texto.length : 0));
    if (!epub.ok) return { ok: false, texto: '', tipo: 'epub', motivo: epub.motivo };
    return {
      ok: true, texto: epub.texto, tipo: 'epub', motivo: 'ok',
      outline: epub.outline, capitulos: epub.capitulos,
      titulo: epub.titulo, autor: epub.autor, metricas: epub.metricas
    };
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
    pdf_fonte_codificada: 'Esse PDF veio com a fonte codificada e o texto saiu ilegivel pra mim, entao nao consigo resumir sem inventar. Se tiver outra versao dele (ou o texto), manda aqui. 🙄',
    pdf_sem_texto: 'Esse PDF nao tem texto extraivel (parece escaneado, so imagem), entao nao consigo resumir sem inventar. Se tiver o texto, cola aqui. 🙄',
    arquivo_grande_demais: 'Esse arquivo e grande demais pra eu ler de uma vez. Manda um trecho ou um link menor. 🙄',
    conteudo_bloqueado: 'Esse link esta bloqueado pra mim (login, paywall ou protecao do site), entao nao consigo ler sem inventar. Cola o texto aqui que eu resumo. 🙄',
    conteudo_insuficiente: 'Esse link quase nao tem texto legivel, entao nao consigo resumir sem inventar. Cola o trecho aqui. 🙄',
    epub_drm: 'Esse EPUB esta protegido com DRM, entao nao consigo abrir o texto dele. Se tiver a versao sem protecao (ou em PDF), manda aqui. 🙄',
    epub_invalido: 'Esse arquivo nao abriu como EPUB pra mim (pode estar corrompido ou nao ser EPUB de verdade). Manda de novo ou em PDF. 🙄',
    epub_sem_texto: 'Esse EPUB nao tem texto legivel dentro (so imagem?), entao nao consigo ler sem inventar. 🙄',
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
  extrairPdfDetalhado,
  pontuarLegibilidade,
  extrairOutlinePdf,
  LIMITE_TEXTO_PDF,
  interpretarConteudo,
  lerLink,
  mensagemFalhaLeitura
};
