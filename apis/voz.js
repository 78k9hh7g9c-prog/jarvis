// apis/voz.js
// Cliente cru da voz do Microsoft Edge (Read Aloud), via pacote
// msedge-tts (MIT, mantido): sem chave, sem cota de caracteres e sem
// token de conversa. Caminho nao-oficial: se a Microsoft fechar a
// porta, sintetizar() rejeita e quem chama cai em texto honesto.
// Modelo da Lu: livro = Francisca (feminina), resposta falada =
// Antonio (masculina). JARVES_VOZ_LIVRO/JARVES_VOZ_RESPOSTA no .env
// trocam sem codigo; JARVES_VOZ vale como apelido da de resposta.

const fs = require('fs');
const os = require('os');
const { erroArquivoGrandeDemais, normalizarLimiteBytes } = require('../servicos/download-limitado'); // Teto durante a sintese

const LIMITE_BYTES_VOZ = 25 * 1024 * 1024; // Parte de livro de 10 min a 48 kbps da ~3,6 MB

const VOZ_LIVRO = 'pt-BR-FranciscaNeural';
const VOZ_RESPOSTA = 'pt-BR-AntonioNeural';
const VOZ_PADRAO = VOZ_RESPOSTA;

function vozDoEnv(nome, padrao) {
  const doEnv = String(process.env[nome] || '').trim();
  // So nome de voz plausivel entra; valor torto cai no padrao.
  return /^[A-Za-z]{2,3}-[A-Za-z]{2,4}-[A-Za-z]+Neural$/.test(doEnv) ? doEnv : padrao;
}
function vozLivro() { return vozDoEnv('JARVES_VOZ_LIVRO', VOZ_LIVRO); }
function vozResposta() {
  return vozDoEnv('JARVES_VOZ_RESPOSTA', vozDoEnv('JARVES_VOZ', VOZ_RESPOSTA));
}
function vozConfigurada() { return vozResposta(); }

// A hospedagem aponta TMPDIR pra pasta que nao existe
// (/app/.hyze/tmp): o Baileys grava temporario nela ao montar o
// PTT (waveform/duracao) e estoura ENOENT. Criar recursivo antes
// de sintetizar/enviar audio, igual a foto ja fazia.
function garantirPastaTemporaria() {
  const pasta = os.tmpdir();
  fs.mkdirSync(pasta, { recursive: true });
  return pasta;
}

// SSML: texto do usuario/livro nunca vira markup.
function escaparXml(texto) {
  return String(texto || '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

// Texto -> Buffer MP3. opcoes: { voz, timeoutMs, criarCliente }
// (criarCliente e gancho de teste; producao usa msedge-tts).
async function sintetizar(texto, opcoes = {}) {
  const falavel = String(texto || '').trim();
  if (!falavel) throw new Error('voz sem texto');
  garantirPastaTemporaria();
  const criar = opcoes.criarCliente || (() => {
    const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');
    return { cliente: new MsEdgeTTS({
      connectionTimeoutMs: 10000,
      synthesisTimeoutMs: opcoes.timeoutMs || 60000
    }), formato: OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3 };
  });
  const { cliente, formato } = criar();
  try {
    await cliente.setMetadata(opcoes.voz || vozConfigurada(), formato);
    const { audioStream } = cliente.toStream(escaparXml(falavel));
    const limiteBytes = normalizarLimiteBytes(opcoes.limiteBytes, LIMITE_BYTES_VOZ);
    const pedacos = [];
    let total = 0;
    await new Promise((resolve, reject) => {
      audioStream.on('data', (d) => {
        const parte = Buffer.isBuffer(d) ? d : Buffer.from(d);
        total += parte.length;
        if (total > limiteBytes) {
          // Estourou: rejeita e corta a fonte, sem guardar o resto.
          reject(erroArquivoGrandeDemais(limiteBytes, total));
          if (typeof audioStream.destroy === 'function') audioStream.destroy();
          return;
        }
        pedacos.push(parte);
      });
      audioStream.on('error', reject);
      audioStream.on('close', resolve);
      audioStream.on('end', resolve);
    });
    const audio = Buffer.concat(pedacos, total);
    if (!audio.length) throw new Error('voz devolveu audio vazio');
    return audio;
  } finally {
    try { if (cliente.close) cliente.close(); } catch {}
  }
}

// --- Formato da nota de voz ---
// O Edge devolve MP3, mas nota de voz (PTT) do WhatsApp e OGG/Opus:
// MP3 rotulado ptt:true (audio/mp4 ou audio/mpeg) chega e o
// WhatsApp diz "nao foi possivel baixar o audio" (teste ao vivo
// 2026-12-25 17:38). Conversao sem ffmpeg: decodifica o MP3 com
// mpg123-decoder (ja era dependencia), codifica Opus com
// opusscript (libopus em JS, sem binario nativo) e monta o
// contenedor OGG aqui. Formato declarado = formato real, sempre.
const MIMETYPE_VOZ = 'audio/ogg; codecs=opus';

const TABELA_CRC_OGG = (() => {
  const tabela = [];
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) r = (r & 0x80000000) ? ((r << 1) ^ 0x04c11db7) : (r << 1);
    tabela[i] = r >>> 0;
  }
  return tabela;
})();

function crcOgg(buf) {
  let crc = 0;
  for (const byte of buf) crc = ((crc << 8) ^ TABELA_CRC_OGG[((crc >>> 24) ^ byte) & 0xff]) >>> 0;
  return crc >>> 0;
}

function paginaOgg(pacotes, sequencia, granule, tipo, serial) {
  const segmentos = [];
  for (const pacote of pacotes) {
    let resto = pacote.length;
    while (resto >= 255) { segmentos.push(255); resto -= 255; }
    segmentos.push(resto);
  }
  const cabecalho = Buffer.alloc(27 + segmentos.length);
  cabecalho.write('OggS', 0, 'latin1');
  cabecalho[5] = tipo; // 2 = inicio, 4 = fim, 0 = meio
  cabecalho.writeBigUInt64LE(BigInt(granule), 6);
  cabecalho.writeUInt32LE(serial, 14);
  cabecalho.writeUInt32LE(sequencia, 18);
  cabecalho[26] = segmentos.length;
  segmentos.forEach((s, i) => { cabecalho[27 + i] = s; });
  const pagina = Buffer.concat([cabecalho, ...pacotes]);
  pagina.writeUInt32LE(crcOgg(pagina), 22);
  return pagina;
}

// Buffer MP3 -> Buffer OGG/Opus mono (nota de voz de verdade).
async function converterMp3ParaOggOpus(mp3) {
  const { MPEGDecoder } = require('mpg123-decoder');
  const OpusScript = require('opusscript');
  const decodificador = new MPEGDecoder();
  let pcm;
  try {
    await decodificador.ready;
    pcm = decodificador.decode(mp3);
  } finally {
    try { decodificador.free(); } catch {}
  }
  const taxa = pcm.sampleRate;
  const canais = pcm.channelData;
  if (!canais || !canais.length || !canais[0].length) throw new Error('mp3 sem amostras');
  if (![8000, 12000, 16000, 24000, 48000].includes(taxa)) throw new Error('taxa nao suportada pelo opus: ' + taxa);
  const total = canais[0].length;
  const quadro = Math.round(taxa * 0.02); // 20ms por pacote Opus
  const codificador = new OpusScript(taxa, 1, OpusScript.Application.VOIP);
  const pacotes = [];
  try {
    codificador.setBitrate(32000);
    for (let inicio = 0; inicio < total; inicio += quadro) {
      const amostras = Buffer.alloc(quadro * 2);
      for (let j = 0; j < quadro; j++) {
        let soma = 0;
        for (const canal of canais) soma += canal[inicio + j] || 0;
        const valor = Math.max(-1, Math.min(1, soma / canais.length));
        amostras.writeInt16LE(Math.round(valor * 32767), j * 2);
      }
      pacotes.push(codificador.encode(amostras, quadro));
      // Parte de livro pode ter 10 min: nao travar o bot inteiro.
      if (pacotes.length % 500 === 0) await new Promise((r) => setImmediate(r));
    }
  } finally {
    try { codificador.delete(); } catch {}
  }
  const serial = 0x4a617276;
  const cabecalhoOpus = Buffer.alloc(19);
  cabecalhoOpus.write('OpusHead', 0, 'latin1');
  cabecalhoOpus[8] = 1; // versao
  cabecalhoOpus[9] = 1; // mono
  cabecalhoOpus.writeUInt16LE(312, 10); // pre-skip (unidades de 48kHz)
  cabecalhoOpus.writeUInt32LE(taxa, 12);
  const fornecedor = Buffer.from('Jarves', 'utf8');
  const etiquetas = Buffer.alloc(8 + 4 + fornecedor.length + 4);
  etiquetas.write('OpusTags', 0, 'latin1');
  etiquetas.writeUInt32LE(fornecedor.length, 8);
  fornecedor.copy(etiquetas, 12);
  const paginas = [
    paginaOgg([cabecalhoOpus], 0, 0, 2, serial),
    paginaOgg([etiquetas], 1, 0, 0, serial)
  ];
  let sequencia = 2;
  let granule = 0;
  const escala = 48000 / taxa; // granule do OGG/Opus conta em 48kHz
  for (let i = 0; i < pacotes.length; i += 50) { // ~1s por pagina
    const lote = pacotes.slice(i, i + 50);
    granule += lote.length * quadro * escala;
    const ultima = i + 50 >= pacotes.length;
    paginas.push(paginaOgg(lote, sequencia++, Math.round(granule), ultima ? 4 : 0, serial));
  }
  return Buffer.concat(paginas);
}

function ehOgg(buffer) {
  return Buffer.isBuffer(buffer) && buffer.length >= 4 &&
    buffer.toString('latin1', 0, 4) === 'OggS';
}

// Buffer de voz -> conteudo pronto pro Baileys, com o formato real
// declarado. OGG ja pronto sai como PTT; MP3 converte pra OGG/Opus
// PTT; se a conversao falhar, MP3 comum tocavel (ptt:false) vale
// mais que nota de voz quebrada.
async function prepararAudioVoz(buffer) {
  if (ehOgg(buffer)) return { audio: buffer, mimetype: MIMETYPE_VOZ, ptt: true };
  try {
    const ogg = await converterMp3ParaOggOpus(buffer);
    return { audio: ogg, mimetype: MIMETYPE_VOZ, ptt: true };
  } catch {
    return { audio: buffer, mimetype: 'audio/mpeg', ptt: false };
  }
}

module.exports = { sintetizar, vozConfigurada, vozLivro, vozResposta, escaparXml, garantirPastaTemporaria, converterMp3ParaOggOpus, prepararAudioVoz, LIMITE_BYTES_VOZ, MIMETYPE_VOZ, VOZ_PADRAO, VOZ_LIVRO, VOZ_RESPOSTA };
