// servicos/identificar-musica.js
// "Que musica e essa?" citando audio/MP3: reconhece pela melodia na
// Shazam da RapidAPI (apidojo, plano gratis, mesma RAPIDAPI_KEY).
// A API so aceita PCM cru 44100 Hz mono 16-bit em base64 (<500 KB,
// 3-5s bastam), entao o audio e decodificado aqui sem ffmpeg:
// MP3 via mpg123-decoder e OGG/Opus (audio do WhatsApp) via
// ogg-opus-decoder, os dois WASM puro; WAV e lido na mao.
// Se o Shazam nao achar, quem chama cai pra letra (Whisper + busca).

const midia = require('../apis/midia/index'); // Blindagem de host/URL da RapidAPI
const { registrarErro } = require('./erros');
const { normalizarTexto, semNomeBot, NOME_BOT_COM_DIGITOS } = require('../core/texto'); // Nome do bot mora em core/texto.js

const HOST_SHAZAM_PADRAO = 'shazam.p.rapidapi.com';
const URL_SHAZAM_PADRAO = 'https://' + HOST_SHAZAM_PADRAO + '/songs/v2/detect';
const TAXA_SHAZAM = 44100;
const DURACAO_TRECHO_SEG = 5; // 5s mono 16-bit = 441 KB, abaixo do teto de 500 KB
const TAMANHO_MAX_AUDIO = 20 * 1024 * 1024;
// Teto do PCM retido: 15 min a 16 kHz mono 16-bit ~= 29 MB. Audio
// de bitrate baixo nao expande inteiro na RAM: decodifica em
// pedacos e para de reter ao bater o teto (cortado=true).
const MAX_AMOSTRAS = 15 * 60 * 16000;

// Pedido de identificar a musica do audio citado/legenda. Conversa
// comum ("que musica voce recomenda?") nao dispara: precisa apontar
// pra ESTA musica (essa/esta/dessa/tocando) ou pedir identificacao.
function ehPedidoIdentificar(texto) {
  const t = semNomeBot(normalizarTexto(texto), ' ').replace(/\s+/g, ' ').trim();
  if (!t) return false;
  if (/\bletra\b/.test(t) && !/\bque musica\b/.test(t)) return false; // Letra e outro fluxo
  const padroes = [
    /\bque musica (e|eh) (essa|esta|aquela)\b/,
    /\bqual musica (e|eh) (essa|esta)\b/,
    /\bqual (e|eh) (o nome d)?(essa|esta) musica\b/,
    /\bnome dessa musica\b/,
    /\bque musica (ta|esta|tava|estava) tocando\b/,
    /\b(identifica|identificar|reconhece|reconhecer) (essa|esta|a|o) (musica|audio|som)\b/,
    /\bquem canta (essa|esta)\b/,
    /\bde quem (e|eh) (essa|esta) musica\b/,
    /\bque som (e|eh) esse\b/,
    /\bshazam\b/
  ];
  return padroes.some((re) => re.test(t));
}

// Formato pelo conteudo primeiro (extensao/mimetype de documento
// mentem), depois mimetype/nome.
function detectarFormato(buffer, mimetype, nomeArquivo) {
  const b = Buffer.isBuffer(buffer) ? buffer : Buffer.alloc(0);
  if (b.length >= 4 && b.toString('ascii', 0, 4) === 'OggS') return 'ogg';
  if (b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WAVE') return 'wav';
  if (b.length >= 3 && b.toString('ascii', 0, 3) === 'ID3') return 'mp3';
  if (b.length >= 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return 'mp3'; // Sync de frame MPEG
  if (b.length >= 8 && b.toString('ascii', 4, 8) === 'ftyp') return 'm4a';
  const dica = normalizarTexto((mimetype || '') + ' ' + (nomeArquivo || ''));
  if (/ogg|opus/.test(dica)) return 'ogg';
  if (/wav/.test(dica)) return 'wav';
  if (/mp3|mpeg/.test(dica)) return 'mp3';
  if (/m4a|aac|mp4/.test(dica)) return 'm4a';
  return '';
}

// WAV na mao: PCM inteiro (8/16/24/32) ou float32, qualquer canal.
function decodificarWav(buffer) {
  let canais = 1;
  let taxa = 44100;
  let bits = 16;
  let formatoAudio = 1;
  let dados = null;
  let pos = 12;
  while (pos + 8 <= buffer.length) {
    const id = buffer.toString('ascii', pos, pos + 4);
    const tamanho = buffer.readUInt32LE(pos + 4);
    const inicio = pos + 8;
    if (id === 'fmt ' && tamanho >= 16) {
      formatoAudio = buffer.readUInt16LE(inicio);
      canais = Math.max(1, buffer.readUInt16LE(inicio + 2));
      taxa = buffer.readUInt32LE(inicio + 4) || 44100;
      bits = buffer.readUInt16LE(inicio + 14) || 16;
    } else if (id === 'data') {
      dados = buffer.subarray(inicio, Math.min(buffer.length, inicio + tamanho));
      break;
    }
    pos = inicio + tamanho + (tamanho % 2);
  }
  if (!dados || !dados.length) throw new Error('wav sem dados de audio');
  const bytesPorAmostra = Math.max(1, Math.floor(bits / 8));
  const totalQuadrosBruto = Math.floor(dados.length / (bytesPorAmostra * canais));
  const totalQuadros = Math.min(totalQuadrosBruto, MAX_AMOSTRAS);
  const channelData = [];
  for (let c = 0; c < canais; c++) channelData.push(new Float32Array(totalQuadros));
  for (let i = 0; i < totalQuadros; i++) {
    for (let c = 0; c < canais; c++) {
      const off = (i * canais + c) * bytesPorAmostra;
      let valor = 0;
      if (formatoAudio === 3 && bits === 32) valor = dados.readFloatLE(off);
      else if (bits === 8) valor = (dados[off] - 128) / 128;
      else if (bits === 16) valor = dados.readInt16LE(off) / 32768;
      else if (bits === 24) valor = dados.readIntLE(off, 3) / 8388608;
      else if (bits === 32) valor = dados.readInt32LE(off) / 2147483648;
      channelData[c][i] = Math.max(-1, Math.min(1, valor));
    }
  }
  return { channelData, sampleRate: taxa, cortado: totalQuadrosBruto > MAX_AMOSTRAS };
}

let promessaMp3 = null;
let promessaOgg = null;

async function decodificarMp3(buffer) {
  if (!promessaMp3) promessaMp3 = import('mpg123-decoder');
  const { MPEGDecoder } = await promessaMp3;
  const decoder = new MPEGDecoder();
  try {
    await decoder.ready;
    const pedacos = [];
    let total = 0; let taxa = 44100; let cortado = false;
    for (let i = 0; i < buffer.length; i += 256 * 1024) {
      const r = decoder.decode(new Uint8Array(buffer.subarray(i, i + 256 * 1024)));
      if (!r || !r.samplesDecoded) continue;
      taxa = r.sampleRate || taxa;
      const canal = r.channelData && r.channelData[0];
      if (!canal) continue;
      const cabe = Math.min(canal.length, MAX_AMOSTRAS - total);
      if (cabe > 0) { pedacos.push(canal.subarray(0, cabe)); total += cabe; }
      if (total >= MAX_AMOSTRAS) { cortado = true; break; }
    }
    if (!total) throw new Error('mp3 sem amostras decodificadas');
    const mono = new Float32Array(total);
    let pos = 0;
    for (const pedaco of pedacos) { mono.set(pedaco, pos); pos += pedaco.length; }
    return { channelData: [mono], sampleRate: taxa, cortado };
  } finally {
    try { decoder.free(); } catch {}
  }
}

async function decodificarOgg(buffer) {
  if (!promessaOgg) promessaOgg = import('ogg-opus-decoder');
  const { OggOpusDecoder } = await promessaOgg;
  const decoder = new OggOpusDecoder();
  try {
    await decoder.ready;
    if (typeof decoder.decode === 'function') {
      const pedacos = [];
      let total = 0; let taxa = 48000; let cortado = false;
      for (let i = 0; i < buffer.length; i += 256 * 1024) {
        const r = await decoder.decode(new Uint8Array(buffer.subarray(i, i + 256 * 1024)));
        if (!r || !r.samplesDecoded) continue;
        taxa = r.sampleRate || taxa;
        const canal = r.channelData && r.channelData[0];
        if (!canal) continue;
        const cabe = Math.min(canal.length, MAX_AMOSTRAS - total);
        if (cabe > 0) { pedacos.push(canal.subarray(0, cabe)); total += cabe; }
        if (total >= MAX_AMOSTRAS) { cortado = true; break; }
      }
      if (!total) throw new Error('ogg sem amostras decodificadas');
      const mono = new Float32Array(total);
      let pos = 0;
      for (const pedaco of pedacos) { mono.set(pedaco, pos); pos += pedaco.length; }
      return { channelData: [mono], sampleRate: taxa, cortado };
    }
    const r = await decoder.decodeFile(new Uint8Array(buffer));
    if (!r || !r.samplesDecoded) throw new Error('ogg sem amostras decodificadas');
    const canal = r.channelData[0].subarray(0, MAX_AMOSTRAS);
    return { channelData: [canal], sampleRate: r.sampleRate, cortado: r.channelData[0].length > MAX_AMOSTRAS };
  } finally {
    try { decoder.free(); } catch {}
  }
}

async function decodificarAudio(buffer, formato) {
  if (formato === 'wav') return decodificarWav(buffer);
  if (formato === 'mp3') return decodificarMp3(buffer);
  if (formato === 'ogg') return decodificarOgg(buffer);
  throw new Error('formato de audio nao suportado: ' + (formato || 'desconhecido'));
}

// Mono a partir dos canais (media), sem copiar o audio inteiro a toa
// quando ja e mono.
function paraMono(channelData) {
  if (!channelData || !channelData.length) return new Float32Array(0);
  if (channelData.length === 1) return channelData[0];
  const total = channelData[0].length;
  const mono = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    let soma = 0;
    for (const canal of channelData) soma += canal[i] || 0;
    mono[i] = soma / channelData.length;
  }
  return mono;
}

// Trechos candidatos: janela de 5s com mais energia (evita silencio
// de intro) e, se a musica for longa, outra longe da primeira.
// Retorna inicios em segundos, no maximo 2 (cota do plano gratis).
function escolherTrechos(mono, sampleRate) {
  const duracao = mono.length / sampleRate;
  if (duracao <= DURACAO_TRECHO_SEG + 1) return { trechos: [0], duracao, rmsMax: rms(mono, 0, mono.length) };
  const porSegundo = [];
  for (let s = 0; s + 1 <= duracao; s++) {
    porSegundo.push(rms(mono, Math.floor(s * sampleRate), Math.floor((s + 1) * sampleRate)));
  }
  const janelas = [];
  for (let s = 0; s + DURACAO_TRECHO_SEG <= duracao; s++) {
    let soma = 0;
    for (let k = 0; k < DURACAO_TRECHO_SEG; k++) soma += porSegundo[s + k] || 0;
    janelas.push({ inicio: s, energia: soma / DURACAO_TRECHO_SEG });
  }
  janelas.sort((a, b) => b.energia - a.energia);
  const primeira = janelas[0];
  const trechos = [primeira.inicio];
  const distanciaMinima = Math.max(10, duracao / 3);
  const segunda = janelas.find((j) => Math.abs(j.inicio - primeira.inicio) >= distanciaMinima);
  if (segunda) trechos.push(segunda.inicio);
  return { trechos, duracao, rmsMax: primeira.energia };
}

function rms(mono, inicio, fim) {
  const de = Math.max(0, inicio);
  const ate = Math.min(mono.length, fim);
  if (ate <= de) return 0;
  let soma = 0;
  const passo = Math.max(1, Math.floor((ate - de) / 4096)); // Amostra, nao precisa de tudo
  let n = 0;
  for (let i = de; i < ate; i += passo) {
    soma += mono[i] * mono[i];
    n++;
  }
  return n ? Math.sqrt(soma / n) : 0;
}

// PCM cru que o Shazam exige: 44100 Hz, mono, 16-bit LE, em base64.
function montarPcmBase64(mono, sampleRate, inicioSeg, duracaoSeg = DURACAO_TRECHO_SEG) {
  const totalSaida = Math.floor(TAXA_SHAZAM * duracaoSeg);
  const pcm = Buffer.alloc(totalSaida * 2);
  const inicioAmostra = Math.floor(inicioSeg * sampleRate);
  const razao = sampleRate / TAXA_SHAZAM;
  for (let i = 0; i < totalSaida; i++) {
    const pos = inicioAmostra + i * razao;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = idx < mono.length ? mono[idx] : 0;
    const b = idx + 1 < mono.length ? mono[idx + 1] : a;
    const valor = Math.max(-1, Math.min(1, a + (b - a) * frac));
    pcm.writeInt16LE(Math.round(valor * 32767), i * 2);
  }
  return pcm.toString('base64');
}

// Host/URL do env com a mesma blindagem dos outros servicos: par
// desencontrado (host de uma API, URL de outra) cai pro padrao.
function resolverDestinoShazam() {
  const host = midia.normalizarHostRapidApi(
    process.env.RAPIDAPI_HOST_SHAZAM, HOST_SHAZAM_PADRAO, 'RAPIDAPI_HOST_SHAZAM');
  const url = midia.normalizarUrlRapidApi(
    process.env.RAPIDAPI_URL_SHAZAM, URL_SHAZAM_PADRAO, 'RAPIDAPI_URL_SHAZAM');
  let parsed = null;
  try { parsed = new URL(url); } catch { parsed = null; }
  if (!parsed || parsed.hostname.toLowerCase() !== host) {
    console.log('[SHAZAM] par do .env desencontrado, usando padrao host=' +
      HOST_SHAZAM_PADRAO + ' caminho=/songs/v2/detect');
    return { host: HOST_SHAZAM_PADRAO, url: URL_SHAZAM_PADRAO };
  }
  return { host, url };
}

async function consultarShazam(pcmBase64, deps = {}) {
  const apiKey = String(process.env.RAPIDAPI_KEY || '').trim();
  if (!apiKey) return { ok: false, motivo: 'sem-chave' };
  const { host, url } = resolverDestinoShazam();
  const buscar = deps.fetch || fetch;
  let resp;
  try {
    resp = await buscar(url, {
      method: 'POST',
      headers: {
        'content-type': 'text/plain',
        'x-rapidapi-key': apiKey,
        'x-rapidapi-host': host
      },
      body: pcmBase64,
      signal: AbortSignal.timeout(30000)
    });
  } catch (e) {
    console.log('[SHAZAM] detect host=' + host + ' erro=' + String((e && e.name) || 'rede'));
    return { ok: false, motivo: 'rede' };
  }
  let caminho = '';
  try { caminho = new URL(url).pathname; } catch {}
  console.log('[SHAZAM] detect host=' + host + ' caminho=' + caminho + ' status=' + resp.status);
  if (resp.status === 401 || resp.status === 403) return { ok: false, motivo: 'sem-assinatura', status: resp.status };
  if (resp.status === 429) return { ok: false, motivo: 'limite', status: resp.status };
  if (!resp.ok) return { ok: false, motivo: 'http', status: resp.status };
  let dados = null;
  try { dados = await resp.json(); } catch { dados = null; }
  const track = dados && dados.track;
  const titulo = track && String(track.title || '').trim();
  if (!titulo) return { ok: false, motivo: 'sem-match' };
  return {
    ok: true,
    titulo,
    artista: String(track.subtitle || '').trim(),
    via: 'shazam'
  };
}

// Identifica o audio: decodifica, tenta ate 2 trechos no Shazam.
// Nao achou -> { ok:false, motivo } pra quem chama cair pra letra.
async function identificarPorAudio(buffer, meta = {}, deps = {}) {
  if (!buffer || !buffer.length) return { ok: false, motivo: 'vazio' };
  if (buffer.length > TAMANHO_MAX_AUDIO) return { ok: false, motivo: 'grande-demais' };
  const formato = detectarFormato(buffer, meta.mimetype, meta.nomeArquivo);
  if (!formato || formato === 'm4a') return { ok: false, motivo: 'formato', formato };
  let decodificado;
  try {
    decodificado = deps.decodificar
      ? await deps.decodificar(buffer, formato)
      : await decodificarAudio(buffer, formato);
  } catch (e) {
    registrarErro('identificar-decodificar', e, {});
    return { ok: false, motivo: 'formato', formato };
  }
  const mono = paraMono(decodificado.channelData);
  const sampleRate = decodificado.sampleRate || TAXA_SHAZAM;
  if (!mono.length) return { ok: false, motivo: 'vazio' };
  const { trechos, rmsMax } = escolherTrechos(mono, sampleRate);
  if (rmsMax < 0.001) return { ok: false, motivo: 'sem-som' };
  let ultimo = { ok: false, motivo: 'sem-match' };
  for (const inicio of trechos) {
    const pcm = montarPcmBase64(mono, sampleRate, inicio);
    const resultado = await consultarShazam(pcm, deps);
    if (resultado.ok) return resultado;
    ultimo = resultado;
    // Sem chave/assinatura/limite: outro trecho nao muda nada.
    if (['sem-chave', 'sem-assinatura', 'limite'].includes(resultado.motivo)) break;
  }
  return ultimo;
}

// Trecho mais distintivo da letra transcrita, pra buscar quando o
// Shazam nao acha: linha longa com palavras de verdade, sem repetir.
function extrairTrechoLetra(textoTranscrito) {
  const linhas = String(textoTranscrito || '')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.split(/\s+/).filter(Boolean).length >= 4 && l.length >= 15);
  if (!linhas.length) return '';
  const ordenadas = [...linhas].sort((a, b) => b.length - a.length);
  let trecho = ordenadas[0];
  if (trecho.length < 40 && ordenadas[1]) trecho = trecho + ' ' + ordenadas[1];
  return trecho.slice(0, 120).trim();
}

module.exports = {
  MAX_AMOSTRAS,
  extrairTrechoLetra,
  ehPedidoIdentificar,
  detectarFormato,
  decodificarWav,
  paraMono,
  escolherTrechos,
  montarPcmBase64,
  resolverDestinoShazam,
  consultarShazam,
  identificarPorAudio,
  HOST_SHAZAM_PADRAO,
  URL_SHAZAM_PADRAO
};
