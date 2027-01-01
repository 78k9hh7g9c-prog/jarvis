// servicos/downloads.js
// Logica: baixar midias via apis/midia/ para pasta temporaria, entregar arquivos e apagar depois.
// Regras de link/pedido alinhadas com o fluxo de citacao como explicacao.
// Sem yt-dlp, sem ffmpeg e sem cobalt.

const fs = require('fs'); // Modulo nativo para manipulacao de arquivos e pastas
const path = require('path'); // Modulo nativo para montar caminhos de arquivos
const os = require('os'); // Modulo nativo para acessar o diretorio temporario do sistema
const http = require('http'); // Download amarrado ao IP validado (fetch resolveria de novo)
const https = require('https');
const zlib = require('zlib'); // Descomprime se a CDN mandar gzip/br mesmo pedindo identity
const { buscarMidia } = require('../apis/midia/index'); // Consulta a API de midia
const { registrarErro } = require('./erros'); // Registra erros no console sem salvar em disco
const { validarUrlPublica, criarLookupFixo } = require('./url-segura'); // Bloqueia SSRF (rede interna/localhost)
const { juntarComTeto, conferirContentLength, normalizarLimiteBytes } = require('./download-limitado'); // Teto durante o download
const { normalizarSemCorte } = require('../core/texto');
// Trio de decisao (link/musica/video/tipo) mora em busca-midia.js;
// aqui so importa, com a opcao de gate explicita no extrairLink.
const buscaMidia = require('./busca-midia');
const { ehSoLink, temPedidoBaixar, ehMusica, ehVideo, decidirTipo } = buscaMidia;

const TIMEOUT_MINIMO_ARQUIVO_MS = 120000; // Minimo de 2 min para baixar o arquivo (1080p estourou 30s)

// Tempo efetivo para baixar o arquivo de midia: DOWNLOAD_TIMEOUT_MS ausente,
// invalido ou menor que o minimo usa 120000; maior que o minimo e respeitado.
function obterTimeoutArquivoMs(valorBruto = process.env.DOWNLOAD_TIMEOUT_MS) {
  const valor = Number(valorBruto);
  return Number.isFinite(valor) && valor > TIMEOUT_MINIMO_ARQUIVO_MS ? valor : TIMEOUT_MINIMO_ARQUIVO_MS;
}
const MAX_ALBUM_ITEMS = Number(process.env.MAX_ALBUM_ITEMS || 15); // Limite maximo de itens baixados em album/carrossel
const LIMITE_PADRAO_ARQUIVO_BYTES = 100 * 1024 * 1024; // Teto por item baixado (mesmo teto do livro)

// Teto efetivo por arquivo: DOWNLOAD_MAX_BYTES positivo e respeitado;
// ausente/invalido usa 100 MB. O teto vale durante o download (content-
// length + contador), nao depois de baixar inteiro pra memoria.
function obterLimiteArquivoBytes(valorBruto = process.env.DOWNLOAD_MAX_BYTES) {
  return normalizarLimiteBytes(valorBruto, LIMITE_PADRAO_ARQUIVO_BYTES);
}
const LIMPAR_TEMP = String(process.env.TEMP_CLEANUP_ENABLED || 'true').toLowerCase() !== 'false'; // Controla se arquivos temporarios serao apagados
const BASE_TEMP = path.join(os.tmpdir(), 'jarves-midia'); // Pasta base temporaria usada pelos downloads

// Remove um arquivo temporario especifico caso a limpeza esteja ativa e o arquivo exista
function apagarArquivo(caminho) {
  if (!LIMPAR_TEMP || !caminho) return; // Sai se a limpeza estiver desativada ou sem caminho
  try {
    if (fs.existsSync(caminho)) fs.unlinkSync(caminho); // Apaga o arquivo do disco
  } catch (e) {} // Ignora falhas ao tentar apagar arquivo temporario
}

// Remove recursivamente uma pasta temporaria inteira
function apagarPasta(pasta) {
  if (!LIMPAR_TEMP || !pasta) return; // Sai se a limpeza estiver desativada ou sem pasta
  try {
    if (fs.existsSync(pasta)) fs.rmSync(pasta, { recursive: true, force: true }); // Remove pasta e conteudos
  } catch (e) {} // Ignora falhas ao remover pasta temporaria
}

// Link do download: gate explicito — so-link vale, senao exige
// "baixa" no texto atual; citado so apoia. Sem gate e o
// extrairLink puro de busca-midia (resumo/verificar/fluxo ja gated).
function extrairLink(texto, textoCitado) {
  return buscaMidia.extrairLink(texto, { textoCitado, exigirPedidoBaixar: true });
}

// Indica se a mensagem deve ser tratada como solicitacao de download
function ehPedidoDownload(texto, textoCitado) {
  const limpo = String(texto || '').trim(); // Normaliza espacos do texto principal
  if (!limpo && !textoCitado) return false; // Sem conteudo util, nao e pedido de download
  if (ehSoLink(limpo)) return true; // Mensagem contendo apenas link e aceita como pedido
  if (temPedidoBaixar(limpo)) {
    if (buscaMidia.extrairLink(limpo) || buscaMidia.extrairLink(textoCitado)) return true; // Link no texto ou citacao
  }
  if (ehPedidoMusicaPorNome(limpo)) return true; // Musica por nome, sem link
  return false; // Caso contrario, nao e pedido de download
}

// Pedido de musica por nome, sem link: "baixa a musica X",
// "manda o mp3 de X", "baixa X em mp3/audio". Conversa comum
// ("que musica boa") nao dispara: exige verbo de baixar/mandar.
function ehPedidoMusicaPorNome(texto) {
  const bruto = String(texto || '');
  if (buscaMidia.extrairLink(bruto)) return false; // Com link, fluxo de link de sempre
  const t = normalizarSemCorte(bruto);
  if (/\b(baixa|baixar|baixe|baixem)\b/.test(t) && /\b(musica|mp3|audio|som)\b/.test(t)) return true;
  if (/\b(manda|mandar|pega|pegar)\b/.test(t) && /\b(mp3|audio)\b/.test(t)) return true;
  if (/\b(manda|mandar|pega|pegar)\s+(essa|dessa|isso)\s+musica\b/.test(t)) return true; // print: "manda essa musica"
  return false;
}

// Detecta extensao do arquivo pela URL ou define padrao conforme o tipo de midia
function detectarExtensao(tipo, url = '') {
  const semQuery = String(url || '').split('?')[0]; // Remove parametros da query string da URL
  const match = semQuery.match(/\.([a-zA-Z0-9]{2,5})$/); // Tenta capturar extensao no final do caminho
  if (match && match[1]) return match[1].toLowerCase(); // Retorna extensao encontrada em minusculas

  const padrao = {
    musica: 'mp3', // Extensao padrao para musica
    video: 'mp4', // Extensao padrao para video
    image: 'jpg', // Extensao padrao para imagem
    gif: 'gif' // Extensao padrao para GIF
  };
  return padrao[tipo] || 'bin'; // Fallback generico caso nao haja correspondencia
}

// Identifica o tipo real do arquivo baixado: magic bytes mandam, depois
// Content-Type, extensao e por fim o tipo que a API declarou. Isso evita
// mandar foto como video (video de 0 segundos) quando a API erra o tipo.
function detectarTipoArquivo(buffer, dicas = {}) {
  const b = Buffer.isBuffer(buffer) ? buffer : Buffer.alloc(0);
  const comecaCom = (...bytes) => bytes.every((byte, i) => b[i] === byte);
  const textoEm = (inicio, fim) => b.slice(inicio, fim).toString('latin1');
  const ct = String(dicas.contentType || '').toLowerCase().split(';')[0].trim();
  const ext = String(dicas.extensao || '').toLowerCase().replace(/^\./, '');
  const tipoApi = String(dicas.tipo || '').toLowerCase();

  let detectado = null;
  if (comecaCom(0xff, 0xd8, 0xff)) detectado = { tipo: 'image', extensao: 'jpg', mimetype: 'image/jpeg' };
  else if (comecaCom(0x89, 0x50, 0x4e, 0x47)) detectado = { tipo: 'image', extensao: 'png', mimetype: 'image/png' };
  else if (textoEm(0, 6) === 'GIF87a' || textoEm(0, 6) === 'GIF89a') detectado = { tipo: 'gif', extensao: 'gif', mimetype: 'image/gif' };
  else if (textoEm(0, 4) === 'RIFF' && textoEm(8, 12) === 'WEBP') detectado = { tipo: 'image', extensao: 'webp', mimetype: 'image/webp' };
  else if (textoEm(0, 4) === 'RIFF' && textoEm(8, 12) === 'WAVE') detectado = { tipo: 'musica', extensao: 'wav', mimetype: 'audio/wav' };
  else if (textoEm(0, 3) === 'ID3' || comecaCom(0xff, 0xfb) || comecaCom(0xff, 0xf3) || comecaCom(0xff, 0xf2)) {
    detectado = { tipo: 'musica', extensao: 'mp3', mimetype: 'audio/mpeg' };
  } else if (textoEm(0, 4) === 'OggS') detectado = { tipo: 'musica', extensao: 'ogg', mimetype: 'audio/ogg' };
  else if (comecaCom(0x1a, 0x45, 0xdf, 0xa3)) detectado = { tipo: 'video', extensao: 'webm', mimetype: 'video/webm' };
  else if (textoEm(4, 8) === 'ftyp') {
    const marca = textoEm(8, 12); // Brand do container MP4/MOV/M4A
    if (/^M4[ABP]/.test(marca)) detectado = { tipo: 'musica', extensao: 'm4a', mimetype: 'audio/mp4' };
    else if (marca.startsWith('qt')) detectado = { tipo: 'video', extensao: 'mov', mimetype: 'video/quicktime' };
    else detectado = { tipo: 'video', extensao: 'mp4', mimetype: 'video/mp4' };
  }

  if (!detectado && ct && ct !== 'application/octet-stream') {
    const porCt = {
      'image/jpeg': ['image', 'jpg'], 'image/png': ['image', 'png'],
      'image/webp': ['image', 'webp'], 'image/gif': ['gif', 'gif'],
      'video/mp4': ['video', 'mp4'], 'video/webm': ['video', 'webm'],
      'video/quicktime': ['video', 'mov'], 'audio/mpeg': ['musica', 'mp3'],
      'audio/mp4': ['musica', 'm4a'], 'audio/ogg': ['musica', 'ogg'],
      'audio/wav': ['musica', 'wav'], 'audio/x-wav': ['musica', 'wav']
    }[ct];
    if (porCt) detectado = { tipo: porCt[0], extensao: porCt[1], mimetype: ct };
    else if (ct.startsWith('image/')) detectado = { tipo: 'image', extensao: ext || 'jpg', mimetype: ct };
    else if (ct.startsWith('video/')) detectado = { tipo: 'video', extensao: ext || 'mp4', mimetype: ct };
    else if (ct.startsWith('audio/')) detectado = { tipo: 'musica', extensao: ext || 'mp3', mimetype: ct };
  }

  if (!detectado) {
    const porExt = {
      jpg: ['image', 'image/jpeg'], jpeg: ['image', 'image/jpeg'], png: ['image', 'image/png'],
      webp: ['image', 'image/webp'], gif: ['gif', 'image/gif'],
      mp4: ['video', 'video/mp4'], webm: ['video', 'video/webm'], mov: ['video', 'video/quicktime'],
      mp3: ['musica', 'audio/mpeg'], m4a: ['musica', 'audio/mp4'],
      ogg: ['musica', 'audio/ogg'], wav: ['musica', 'audio/wav']
    }[ext];
    if (porExt) detectado = { tipo: porExt[0], extensao: ext, mimetype: porExt[1] };
  }

  if (!detectado) {
    if (tipoApi === 'image' || tipoApi === 'gif' || tipoApi === 'video' || tipoApi === 'musica') {
      const padrao = {
        image: ['jpg', 'image/jpeg'], gif: ['gif', 'image/gif'],
        video: ['mp4', 'video/mp4'], musica: ['mp3', 'audio/mpeg']
      }[tipoApi];
      detectado = { tipo: tipoApi, extensao: ext || padrao[0], mimetype: padrao[1] };
    } else {
      detectado = { tipo: 'document', extensao: ext || 'bin', mimetype: ct || 'application/octet-stream' };
    }
  }

  // GIF de verdade (bytes GIF) vai como documento; MP4 marcado como gif pela
  // API toca como GIF no WhatsApp via gifPlayback no envio.
  detectado.gif = detectado.tipo === 'gif' || tipoApi === 'gif' || ext === 'gif';
  return detectado;
}

// Uma requisicao de midia amarrada aos IPs ja validados: o lookup fixo
// conecta somente neles, sem resolver o nome de novo entre validar e
// baixar (sem brecha de DNS rebinding). O nome original continua
// valendo para Host/SNI/certificado, igual leitura-link.js. Corpo so e
// lido em 2xx, em fluxo e com teto: content-length maior que o limite
// nem comeca, e o contador aborta ao passar. Redirect/erro nao baixa
// corpo nenhum. Devolve { status, headers, buffer }.
async function requisitarMidiaUmaVez(urlObj, validacao, { timeoutMs, limiteBytes }) {
  const cliente = urlObj.protocol === 'http:' ? http : https;
  let req;
  const resposta = new Promise((resolve, reject) => {
    req = cliente.get(urlObj, {
      // Sem enderecos (IP literal publico) o lookup fica o padrao;
      // com nome, so os IPs validados entram.
      lookup: criarLookupFixo(validacao && validacao.enderecos),
      agent: false, // Socket novo por salto: nada de reusar conexao antiga
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
        Accept: '*/*',
        'Accept-Encoding': 'identity'
      }
    }, resolve);
    req.on('error', reject);
  });
  // Prazo unico do salto (conectar + headers + corpo), como o fetch de
  // antes com AbortSignal.timeout(timeoutMs).
  const timer = setTimeout(() => {
    const erro = new Error('download de midia nao respondeu em ' + timeoutMs + 'ms (timeout)');
    erro.name = 'TimeoutError';
    erro.code = 'timeout';
    req.destroy(erro);
  }, timeoutMs);
  try {
    const res = await resposta;
    const status = res.statusCode || 0;
    const headers = res.headers || {};
    if (status < 200 || status >= 300) {
      res.destroy(); // Redirect/erro: corpo nao interessa, nao baixa
      return { status, headers, buffer: Buffer.alloc(0) };
    }
    const codificacao = String(headers['content-encoding'] || '').toLowerCase();
    const comprimido = codificacao && codificacao !== 'identity';
    // Declarado maior que o teto (sem compressao): nem le o corpo.
    if (!comprimido) conferirContentLength(headers, limiteBytes);
    let fluxo = res;
    if (codificacao.includes('gzip')) fluxo = res.pipe(zlib.createGunzip());
    else if (codificacao.includes('deflate')) fluxo = res.pipe(zlib.createInflate());
    else if (codificacao.includes('br')) fluxo = res.pipe(zlib.createBrotliDecompress());
    // Contador sobre o corpo ja descomprimido; estourou, aborta aqui
    // e o catch destroi a requisicao (nao baixa o resto).
    const buffer = await juntarComTeto(fluxo, limiteBytes);
    return { status, headers, buffer: buffer || Buffer.alloc(0) };
  } catch (e) {
    req.destroy(); // Aborta a conexao: teto/timeout/erro nao segue baixando
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// Baixa uma URL de midia validando o destino (anti-SSRF) e revalidando
// cada redirecionamento (max. 5), sempre conectando nos IPs validados
// daquele salto, sem quebrar CDN assinada publica. opcoes: limiteBytes,
// resolver (DNS de teste) e transporte (mock de rede de teste, recebe
// urlObj/validacao e devolve { status, headers, buffer }).
async function baixarUrlMidia(urlInicial, opcoes = {}) {
  const timeoutMs = opcoes.timeoutMs || obterTimeoutArquivoMs(); // Tempo efetivo desta etapa (minimo 120s)
  const limiteBytes = normalizarLimiteBytes(opcoes.limiteBytes, obterLimiteArquivoBytes());
  console.log('[DOWNLOAD] baixando arquivo timeoutMs=' + timeoutMs + ' limiteBytes=' + limiteBytes); // Log sem URL assinada
  let atual = String(urlInicial || '');
  for (let salto = 0; salto <= 5; salto++) {
    const validacao = await validarUrlPublica(atual, { resolver: opcoes.resolver }); // Confere esquema, host e IPs resolvidos
    if (!validacao.ok) throw new Error('URL de midia bloqueada (' + validacao.motivo + ')');
    const resp = typeof opcoes.transporte === 'function'
      ? await opcoes.transporte(validacao.url, validacao, { timeoutMs, limiteBytes })
      : await requisitarMidiaUmaVez(validacao.url, validacao, { timeoutMs, limiteBytes });
    const headers = resp.headers || {};
    const location = typeof headers.get === 'function' ? headers.get('location') : headers.location;
    if (resp.status >= 300 && resp.status < 400 && location) {
      if (salto === 5) throw new Error('Redirecionamentos demais ao baixar midia');
      atual = new URL(location, validacao.url).toString(); // Resolve destino relativo ou absoluto; proximo salto revalida
      continue;
    }
    const buffer = resp.buffer || Buffer.alloc(0);
    return {
      ok: resp.status >= 200 && resp.status < 300,
      status: resp.status,
      buffer,
      urlFinal: validacao.url.toString(),
      headers: {
        get: (nome) => {
          const chave = String(nome || '').toLowerCase();
          return typeof headers.get === 'function' ? headers.get(chave) : (headers[chave] ?? null);
        }
      },
      arrayBuffer: async () => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
    };
  }
  throw new Error('Redirecionamentos demais ao baixar midia');
}

// Gera identificador unico para a subpasta temporaria do download
function criarIdPasta() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`; // Combina timestamp e sufixo aleatorio
}

// Erro de download dito pela causa conhecida, sem culpar o link
// quando quem falhou foi a API. Sem detalhe interno nem URL.
function erroHonestoDownload(e) {
  const msg = String((e && e.message) || e || '');
  const status = (e && e.statusHttp) || Number((msg.match(/HTTP (\d{3})/) || [])[1] || 0);
  if (status === 429) return { erro: 'Nao consegui baixar agora: a API de download bateu o limite. Tenta de novo daqui a pouco. 🙄', motivo: 'cota' };
  if (status === 401 || status === 403) return { erro: 'Nao consegui baixar: a API de download recusou o acesso. Pede para minha dona checar a assinatura dela. 🙄', motivo: 'acesso' };
  if (/nenhuma midia|nao conseguiu baixar essa midia/i.test(msg)) return { erro: 'Nao consegui baixar: a API nao achou midia nesse link. Pode ser privado ou removido. 🙄', motivo: 'sem-midia' };
  if (/timeout|nao respondeu/i.test(msg)) return { erro: 'Nao consegui baixar: a API demorou demais e nao respondeu. Tenta de novo. 🙄', motivo: 'timeout' };
  if (status >= 500) return { erro: 'Nao consegui baixar: a API de download falhou agora. Tenta de novo daqui a pouco. 🙄', motivo: 'api' };
  return { erro: 'Nao consegui baixar. Pede para minha dona checar o que houve.', motivo: 'desconhecido' };
}

// Fluxo principal: valida pedido, consulta midia, baixa arquivos na pasta temporaria e retorna caminhos
async function processarDownload(texto, textoCitado, opcoes = {}) {
  if (!ehPedidoDownload(texto, textoCitado)) {
    return { erro: 'Sem pedido de baixar.' }; // Bloqueia se nao houver pedido valido de download
  }

  const link = extrairLink(texto, textoCitado); // Obtem a URL alvo
  if (!link) {
    return { erro: 'Sem link para baixar.' }; // Retorna erro se faltar link
  }

  // Resumo de video: audio/menor qualidade (nunca 1080p). Tipo ja
  // escolhido pela pessoa (musica/video) manda direto, sem redecidir
  // pelo texto montado com o link dentro.
  const tipoPreferido = opcoes.paraResumo ? 'resumo'
    : (opcoes.tipoPreferido === 'musica' || opcoes.tipoPreferido === 'video')
      ? opcoes.tipoPreferido : decidirTipo(texto, link);
  if (tipoPreferido === 'ambiguo') {
    return { precisaEscolha: true, link }; // Sinaliza ao chamador que precisa perguntar o formato
  }

  const pasta = path.join(BASE_TEMP, criarIdPasta()); // Cria caminho isolado para este download

  try {
    const resultado = await buscarMidia(link, tipoPreferido); // Busca metadados e URLs de midia via API
    const itensLimitados = (resultado.itens || []).slice(0, MAX_ALBUM_ITEMS); // Limita quantidade de itens

    if (!itensLimitados.length) {
      return { erro: 'Nao consegui baixar: a API nao achou midia nesse link. Pode ser privado ou removido. 🙄', motivo: 'sem-midia' }; // Sem itens retornados
    }

    fs.mkdirSync(pasta, { recursive: true }); // Garante a criacao da pasta temporaria
    const arquivos = []; // Lista dos arquivos salvos localmente

    for (let i = 0; i < itensLimitados.length; i++) {
      const item = itensLimitados[i]; // Item atual da midia
      const resp = await baixarUrlMidia(item.url); // Baixa validando destino e redirecionamentos

      if (!resp.ok) {
        throw new Error(`Falha ao baixar item ${i + 1} (HTTP ${resp.status})`); // Falha HTTP no download
      }

      const buffer = resp.buffer; // Ja baixado em fluxo, com teto, amarrado ao IP validado
      const extDeclarada = item.extensao || detectarExtensao(item.tipo, item.url); // Extensao sugerida pela API/URL
      const real = detectarTipoArquivo(buffer, {
        tipo: item.tipo,
        extensao: extDeclarada,
        contentType: resp.headers.get('content-type')
      }); // Tipo real pelos bytes (foto nao vira video)
      const caminho = path.join(pasta, `item-${i + 1}.${real.extensao}`); // Caminho completo do arquivo temporario
      fs.writeFileSync(caminho, buffer); // Grava o arquivo na pasta temporaria

      arquivos.push({
        tipo: real.tipo,
        titulo: item.titulo || resultado.titulo || `midia-${i + 1}`,
        caminho,
        extensao: real.extensao,
        mimetype: real.mimetype,
        gif: real.gif
      }); // Armazena metadados do arquivo salvo
    }

    const primeiro = arquivos[0]; // Referencia principal para envio imediato

    return {
      caminho: primeiro.caminho, // Caminho do primeiro arquivo baixado
      pasta, // Pasta temporaria para limpeza posterior
      tipo: arquivos.length > 1 ? 'album' : primeiro.tipo, // Album ou tipo real do item unico
      titulo: resultado.titulo || primeiro.titulo, // Titulo da midia
      arquivos, // Todos os arquivos baixados
      totalOriginal: (resultado.itens || []).length, // Quantidade total encontrada antes do corte
      link // Link original processado
    };
  } catch (e) {
    registrarErro('downloads-processarDownload', e, { link, tipo: tipoPreferido }); // Registra erro no console
    apagarPasta(pasta); // Limpa pasta temporaria em caso de falha
    return erroHonestoDownload(e); // Causa dita sem inventar: cota, acesso, sem midia, timeout
  }
}

module.exports = {
  extrairLink,
  ehPedidoDownload,
  ehPedidoMusicaPorNome,
  temPedidoBaixar,
  ehMusica,
  ehVideo,
  decidirTipo,
  detectarExtensao,
  detectarTipoArquivo,
  obterTimeoutArquivoMs,
  obterLimiteArquivoBytes,
  LIMITE_PADRAO_ARQUIVO_BYTES,
  requisitarMidiaUmaVez,
  baixarUrlMidia,
  processarDownload,
  erroHonestoDownload,
  apagarArquivo,
  apagarPasta
}; // Exporta funcoes publicas do servico de downloads
