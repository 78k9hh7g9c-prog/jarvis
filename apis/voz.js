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
    const pedacos = [];
    await new Promise((resolve, reject) => {
      audioStream.on('data', (d) => pedacos.push(Buffer.isBuffer(d) ? d : Buffer.from(d)));
      audioStream.on('error', reject);
      audioStream.on('close', resolve);
      audioStream.on('end', resolve);
    });
    const audio = Buffer.concat(pedacos);
    if (!audio.length) throw new Error('voz devolveu audio vazio');
    return audio;
  } finally {
    try { if (cliente.close) cliente.close(); } catch {}
  }
}

module.exports = { sintetizar, vozConfigurada, vozLivro, vozResposta, escaparXml, garantirPastaTemporaria, VOZ_PADRAO, VOZ_LIVRO, VOZ_RESPOSTA };
