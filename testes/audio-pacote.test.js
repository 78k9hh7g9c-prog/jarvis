// Testes do pacote de audio: transcrever/resumir/traduzir audio
// citado, continuacao da musica identificada e comando/pergunta por
// voz entrando no mesmo fluxo de texto. Sem rede: fetch mockado.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DONA_NUMERO = '5511999990002'; // ficticio
process.env.DONA_NOME = 'Luares';
process.env.JARVES_MEMORIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-audio-'));
process.env.GROQ_API_KEY = 'chave-teste';
delete process.env.GROQ_API_KEY_2;
delete process.env.GROQ_API_KEY_3;

const audio = require('../servicos/audio');
const orquestrador = require('../core/orquestrador');
const { lerMensagem } = require('../whatsapp/leitor');

test('pedido de audio: transcrever/resumir/traduzir, sem roubar letra/resumo', () => {
  assert.deepStrictEqual(audio.analisarPedidoAudio('transcreve esse áudio', true), { acao: 'transcrever' });
  assert.deepStrictEqual(audio.analisarPedidoAudio('Jarves, resume esse audio pra mim', true), { acao: 'resumir' });
  assert.deepStrictEqual(audio.analisarPedidoAudio('traduz esse áudio pra português', true), { acao: 'traduzir' });
  assert.deepStrictEqual(audio.analisarPedidoAudio('transcreve aí', true), { acao: 'transcrever' });
  assert.strictEqual(audio.analisarPedidoAudio('manda a letra de Evidências', false), null);
  assert.strictEqual(audio.analisarPedidoAudio('resume isso aí', false), null);
  assert.strictEqual(audio.analisarPedidoAudio('que áudio bonito', true), null);
});

test('continuacao da identificada: letra/baixar/traduzir referencial', () => {
  assert.strictEqual(audio.analisarContinuacaoMusica('manda a letra').acao, 'letra');
  assert.strictEqual(audio.analisarContinuacaoMusica('transcreve essa música pra mim').acao, 'letra');
  assert.strictEqual(audio.analisarContinuacaoMusica('baixa ela').acao, 'baixar');
  assert.strictEqual(audio.analisarContinuacaoMusica('manda o mp3 dela').acao, 'baixar');
  assert.strictEqual(audio.analisarContinuacaoMusica('traduz ela pra português').acao, 'traduzir');
  assert.strictEqual(audio.analisarContinuacaoMusica('bom dia pessoal'), null);
});

test('comando de voz: so comecando chamando ele', () => {
  assert.strictEqual(audio.extrairComandoVoz('Jarves, quanto é 2+2?'), 'quanto é 2+2?');
  assert.strictEqual(audio.extrairComandoVoz('ei Jarves baixa a música Evidências'), 'baixa a música Evidências');
  assert.strictEqual(audio.extrairComandoVoz('falei pro Jarves ontem sobre isso'), '');
  assert.strictEqual(audio.extrairComandoVoz('alguém viu a Luares?'), '');
  assert.strictEqual(audio.chamaJarves('Jarvis, resume esse link'), true);
});

test('limites honestos de tamanho e duracao', () => {
  assert.strictEqual(audio.conferirLimitesAudio({ bytes: 26 * 1024 * 1024 }).ok, false);
  assert.strictEqual(audio.conferirLimitesAudio({ segundos: 901 }).ok, false);
  assert.strictEqual(audio.conferirLimitesAudio({ segundos: 61, limiteSegundos: 60 }).ok, false);
  assert.strictEqual(audio.conferirLimitesAudio({ bytes: 1000, segundos: 30 }).ok, true);
});

function dadosBase(extra = {}) {
  return {
    chatId: '5511999990001@s.whatsapp.net',
    remetente: '5511999990001@s.whatsapp.net',
    nomeRemetente: 'Pessoa',
    pessoas: [],
    mencionados: [],
    texto: '',
    textoCitado: '',
    ehGrupo: false,
    foiChamado: true,
    messageId: 'm' + Math.random(),
    ...extra
  };
}

function msgAudio(segundos = 10, ptt = true) {
  return {
    key: { remoteJid: '5511999990001@s.whatsapp.net', id: 'a1', fromMe: false },
    message: { audioMessage: { mimetype: 'audio/ogg; codecs=opus', seconds: segundos, ptt } }
  };
}

function sockFake(enviadas) {
  return {
    user: { id: '5511999990000@s.whatsapp.net' },
    downloadMediaMessage: async () => Buffer.from('audio-fake'),
    sendMessage: async (jid, conteudo) => { enviadas.push(conteudo); return {}; },
    groupMetadata: async () => ({ participants: [] })
  };
}

function mockFetchWhisper(texto, idioma = 'portuguese') {
  const original = global.fetch;
  global.fetch = async (url) => {
    if (String(url).includes('/audio/transcriptions')) {
      return { ok: true, status: 200, json: async () => ({ text: texto, language: idioma, segments: [{ text: texto }] }) };
    }
    return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
  };
  return () => { global.fetch = original; };
}

test('transcrever audio citado manda so o texto ouvido', async () => {
  const restaurar = mockFetchWhisper('reunião amanhã às dez');
  try {
    const enviadas = [];
    const dados = dadosBase({ texto: 'transcreve esse áudio', temAudioCitado: true });
    const msg = {
      key: { remoteJid: dados.chatId, id: 'm1', fromMe: false },
      message: {
        extendedTextMessage: {
          text: 'transcreve esse áudio',
          contextInfo: { quotedMessage: { audioMessage: { mimetype: 'audio/ogg', seconds: 8, ptt: true } } }
        }
      }
    };
    await orquestrador.orquestrar(sockFake(enviadas), dados, msg);
    const textos = enviadas.map((e) => e.text || '').join('\n');
    assert.match(textos, /reunião amanhã às dez/);
    assert.match(textos, /transcrição do áudio/);
  } finally { restaurar(); }
});

test('pergunta por voz no PV entra no fluxo de texto', async () => {
  const restaurar = mockFetchWhisper('Jarves, que música é essa?');
  try {
    const enviadas = [];
    const dados = dadosBase({ temAudio: true, audioPtt: true, duracaoAudio: 4 });
    await orquestrador.orquestrar(sockFake(enviadas), dados, msgAudio(4));
    const textos = enviadas.map((e) => e.text || '').join('\n');
    // Roteou como texto: caiu no fluxo de identificar pedindo o audio.
    assert.match(textos, /identificar essa/);
  } finally { restaurar(); }
});

test('voz em grupo sem chamar ele: silencio total', async () => {
  const restaurar = mockFetchWhisper('gente, alguém traz o bolo amanhã');
  try {
    const enviadas = [];
    const dados = dadosBase({
      chatId: '120363000000000000@g.us', ehGrupo: true, foiChamado: false,
      temAudio: true, audioPtt: true, duracaoAudio: 5
    });
    await orquestrador.orquestrar(sockFake(enviadas), dados, msgAudio(5));
    assert.strictEqual(enviadas.length, 0);
  } finally { restaurar(); }
});

test('contexto da identificada guarda por chat+remetente e expira isolado', () => {
  const dados = dadosBase();
  orquestrador.registrarMusicaIdentificada(dados, { titulo: 'Amor Traumatizado', artista: 'Carol Biazin' });
  assert.strictEqual(orquestrador.pegarMusicaIdentificada(dados).titulo, 'Amor Traumatizado');
  const outro = dadosBase({ remetente: '5511999990003@s.whatsapp.net' });
  assert.strictEqual(orquestrador.pegarMusicaIdentificada(outro), null);
  assert.strictEqual(orquestrador.classificarTipoChamada(
    dadosBase({ texto: 'transcreve essa música pra mim' })).tipo, 'letra');
  assert.strictEqual(orquestrador.classificarTipoChamada(
    dadosBase({ texto: 'resume esse áudio', temAudioCitado: true })).tipo, 'resumo de audio');
  assert.strictEqual(orquestrador.classificarTipoChamada(
    dadosBase({ temAudio: true, audioPtt: true, duracaoAudio: 5 })).tipo, 'comando voz');
});

test('leitor: voz curta em grupo passa, musica longa sem marcacao nao', () => {
  const sock = { user: { id: '5511999990000@s.whatsapp.net' } };
  const base = {
    key: { remoteJid: '120363000000000000@g.us', id: 'g1', fromMe: false, participant: '5511999990001@s.whatsapp.net' },
    pushName: 'Pessoa',
    messageTimestamp: Math.floor(Date.now() / 1000)
  };
  const voz = lerMensagem(sock, { ...base, message: { audioMessage: { mimetype: 'audio/ogg', seconds: 6, ptt: true } } }, { paraJanela: true });
  assert.ok(voz && voz.temAudio && voz.audioPtt);
  assert.strictEqual(orquestrador.temPossivelComandoVozPara(voz), true);
  const musica = lerMensagem(sock, { ...base, message: { audioMessage: { mimetype: 'audio/mpeg', seconds: 204, ptt: false } } }, { paraJanela: true });
  assert.ok(musica && musica.foiChamado === false && musica.soReagir === false,
    'musica longa sem chamar so entra na janela, silencio total');
  const musicaSemJanela = lerMensagem(sock, { ...base, message: { audioMessage: { mimetype: 'audio/mpeg', seconds: 204, ptt: false } } });
  assert.strictEqual(musicaSemJanela, null);
});
