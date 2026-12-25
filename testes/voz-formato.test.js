// testes/voz-formato.test.js
// Regressao 2026-12-25 17:38: a voz do Edge gera MP3 e o envio
// rotulava ptt:true (audio/mp4 na resposta, audio/mpeg na
// leitura); o WhatsApp mostrava a nota de voz mas dizia "nao foi
// possivel baixar o audio". PTT de verdade e OGG/Opus: converte
// sem ffmpeg e declara o formato real.

const test = require('node:test');
const assert = require('node:assert');
const voz = require('../apis/voz');

// MP3 de verdade (1s, 24kHz mono, mesmo formato que o Edge devolve).
const MP3_BASE64 =
  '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';
const MP3 = Buffer.from(MP3_BASE64, 'base64');

test('converterMp3ParaOggOpus: MP3 vira OGG/Opus decodificavel', async () => {
  const ogg = await voz.converterMp3ParaOggOpus(MP3);
  assert.strictEqual(ogg.toString('latin1', 0, 4), 'OggS');
  assert.ok(ogg.includes(Buffer.from('OpusHead')));
  assert.ok(ogg.includes(Buffer.from('OpusTags')));
  const { OggOpusDecoder } = require('ogg-opus-decoder');
  const decodificador = new OggOpusDecoder();
  await decodificador.ready;
  const { samplesDecoded } = await decodificador.decode(ogg);
  assert.ok(samplesDecoded > 40000, 'cerca de 1s em 48kHz: ' + samplesDecoded);
});

test('prepararAudioVoz: MP3 sai PTT OGG/Opus, nunca MP3 como PTT', async () => {
  const conteudo = await voz.prepararAudioVoz(MP3);
  assert.strictEqual(conteudo.ptt, true);
  assert.strictEqual(conteudo.mimetype, 'audio/ogg; codecs=opus');
  assert.strictEqual(conteudo.audio.toString('latin1', 0, 4), 'OggS');
});

test('prepararAudioVoz: OGG ja pronto passa direto como PTT', async () => {
  const ogg = await voz.converterMp3ParaOggOpus(MP3);
  const conteudo = await voz.prepararAudioVoz(ogg);
  assert.strictEqual(conteudo.audio, ogg);
  assert.strictEqual(conteudo.ptt, true);
  assert.strictEqual(conteudo.mimetype, 'audio/ogg; codecs=opus');
});

test('prepararAudioVoz: buffer nao conversivel cai em MP3 tocavel sem PTT', async () => {
  const lixo = Buffer.from('isto nao e audio de verdade');
  const conteudo = await voz.prepararAudioVoz(lixo);
  assert.strictEqual(conteudo.audio, lixo);
  assert.strictEqual(conteudo.ptt, false);
  assert.strictEqual(conteudo.mimetype, 'audio/mpeg');
});

test('responder: resposta falada MP3 sai como PTT OGG/Opus', async () => {
  const { responder } = require('../whatsapp/responder');
  const enviados = [];
  const sock = { sendMessage: async (destino, conteudo) => { enviados.push(conteudo); } };
  await responder(sock,
    { chatId: 'pv', ehGrupo: false, texto: 'qual o maior estado', usarAudio: true },
    { texto: 'Amazonas.', audio: MP3 }, null);
  const audio = enviados.find((c) => c.audio);
  assert.ok(audio, 'mandou audio');
  assert.strictEqual(audio.ptt, true);
  assert.strictEqual(audio.mimetype, 'audio/ogg; codecs=opus');
  assert.strictEqual(audio.audio.toString('latin1', 0, 4), 'OggS');
});
