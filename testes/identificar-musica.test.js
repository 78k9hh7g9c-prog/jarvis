// Testes de identificar musica do audio ("que musica e essa?"):
// Shazam RapidAPI (PCM cru 44100 mono 16-bit base64) com fallback
// pela letra transcrita. Sem rede: fetch e decoders injetados/mock.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DONA_NUMERO = '5511999990002'; // ficticio
process.env.DONA_NOME = 'Luares';
process.env.JARVES_MEMORIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-identificar-'));
process.env.RAPIDAPI_KEY = 'chave-teste';
delete process.env.RAPIDAPI_HOST_SHAZAM;
delete process.env.RAPIDAPI_URL_SHAZAM;

const identificar = require('../servicos/identificar-musica');

test('gatilho: aponta pra esta musica, conversa comum nao dispara', () => {
  for (const frase of [
    'Jarves, que música é essa?',
    'que musica e essa',
    'qual é essa música?',
    'qual o nome dessa musica',
    'que música tá tocando?',
    'identifica essa música aí',
    'quem canta essa?',
    'de quem é essa música?',
    'faz um shazam nisso'
  ]) {
    assert.strictEqual(identificar.ehPedidoIdentificar(frase), true, frase);
  }
  for (const frase of [
    'que música você recomenda?',
    'que música boa',
    'manda a letra dessa música',
    'baixa essa música',
    'qual música você mais gosta?'
  ]) {
    assert.strictEqual(identificar.ehPedidoIdentificar(frase), false, frase);
  }
});

test('formato pelo conteudo, nao pela extensao', () => {
  assert.strictEqual(identificar.detectarFormato(Buffer.from('OggS....'), '', 'x.mp3'), 'ogg');
  assert.strictEqual(identificar.detectarFormato(Buffer.from('ID3.....'), '', ''), 'mp3');
  assert.strictEqual(identificar.detectarFormato(Buffer.from([0xff, 0xfb, 0x90, 0x00]), '', ''), 'mp3');
  const wav = Buffer.alloc(12);
  wav.write('RIFF', 0); wav.write('WAVE', 8);
  assert.strictEqual(identificar.detectarFormato(wav, '', ''), 'wav');
  assert.strictEqual(identificar.detectarFormato(Buffer.from('....ftypM4A '), '', ''), 'm4a');
  assert.strictEqual(identificar.detectarFormato(Buffer.from('nada'), 'audio/mpeg', ''), 'mp3');
});

function wavMono16(segundos, taxa = 44100, amplitude = 0.5) {
  const amostras = Math.floor(segundos * taxa);
  const dados = Buffer.alloc(amostras * 2);
  for (let i = 0; i < amostras; i++) {
    dados.writeInt16LE(Math.round(Math.sin(i / 10) * amplitude * 32767), i * 2);
  }
  const cab = Buffer.alloc(44);
  cab.write('RIFF', 0); cab.writeUInt32LE(36 + dados.length, 4); cab.write('WAVE', 8);
  cab.write('fmt ', 12); cab.writeUInt32LE(16, 16); cab.writeUInt16LE(1, 20);
  cab.writeUInt16LE(1, 22); cab.writeUInt32LE(taxa, 24); cab.writeUInt32LE(taxa * 2, 28);
  cab.writeUInt16LE(2, 32); cab.writeUInt16LE(16, 34);
  cab.write('data', 36); cab.writeUInt32LE(dados.length, 40);
  return Buffer.concat([cab, dados]);
}

test('wav decodifica e PCM sai 44100 mono 16-bit com 5s', () => {
  const { channelData, sampleRate } = identificar.decodificarWav(wavMono16(6));
  assert.strictEqual(sampleRate, 44100);
  assert.strictEqual(channelData.length, 1);
  const mono = identificar.paraMono(channelData);
  const pcm = Buffer.from(identificar.montarPcmBase64(mono, sampleRate, 0), 'base64');
  assert.strictEqual(pcm.length, 44100 * 5 * 2);
  assert.ok(pcm.length < 500 * 1024, 'abaixo do teto da API');
  // Reamostragem: 48000 -> 44100 mantem duracao e amplitude.
  const mono48 = new Float32Array(48000 * 5).fill(0.25);
  const pcm48 = Buffer.from(identificar.montarPcmBase64(mono48, 48000, 0), 'base64');
  assert.strictEqual(pcm48.length, 44100 * 5 * 2);
  assert.strictEqual(pcm48.readInt16LE(0), Math.round(0.25 * 32767));
});

test('trecho escolhido e o de mais energia, longe do silencio', () => {
  const taxa = 44100;
  const mono = new Float32Array(taxa * 60); // 10s silencio + resto som
  for (let i = taxa * 10; i < mono.length; i++) mono[i] = Math.sin(i / 10) * 0.5;
  const { trechos, rmsMax } = identificar.escolherTrechos(mono, taxa);
  assert.ok(trechos[0] >= 10, 'primeiro trecho fora do silencio: ' + trechos[0]);
  assert.ok(rmsMax > 0.1);
  assert.ok(trechos.length <= 2);
  const silencio = identificar.escolherTrechos(new Float32Array(taxa * 10), taxa);
  assert.ok(silencio.rmsMax < 0.001);
});

test('shazam: POST base64 texto puro, host padrao, parse titulo/artista', async () => {
  let chamada = null;
  const fetchMock = async (url, opcoes) => {
    chamada = { url, opcoes };
    return {
      ok: true, status: 200,
      json: async () => ({ matches: [{}], track: { title: 'Evidências', subtitle: 'Chitãozinho & Xororó' } })
    };
  };
  const r = await identificar.consultarShazam('QUJD', { fetch: fetchMock });
  assert.deepStrictEqual(r, { ok: true, titulo: 'Evidências', artista: 'Chitãozinho & Xororó', via: 'shazam' });
  assert.strictEqual(chamada.url, 'https://shazam.p.rapidapi.com/songs/v2/detect');
  assert.strictEqual(chamada.opcoes.method, 'POST');
  assert.strictEqual(chamada.opcoes.headers['content-type'], 'text/plain');
  assert.strictEqual(chamada.opcoes.headers['x-rapidapi-host'], 'shazam.p.rapidapi.com');
  assert.strictEqual(chamada.opcoes.headers['x-rapidapi-key'], 'chave-teste');
  assert.strictEqual(chamada.opcoes.body, 'QUJD');

  const semMatch = await identificar.consultarShazam('QUJD', {
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ matches: [] }) })
  });
  assert.strictEqual(semMatch.motivo, 'sem-match');
  const semAssinatura = await identificar.consultarShazam('QUJD', {
    fetch: async () => ({ ok: false, status: 403, json: async () => ({}) })
  });
  assert.strictEqual(semAssinatura.motivo, 'sem-assinatura');
});

test('env desencontrado cai pro padrao; par certo e respeitado', () => {
  process.env.RAPIDAPI_HOST_SHAZAM = 'shazam.p.rapidapi.com';
  process.env.RAPIDAPI_URL_SHAZAM = 'https://outra-api.p.rapidapi.com/detect';
  assert.deepStrictEqual(identificar.resolverDestinoShazam(), {
    host: 'shazam.p.rapidapi.com',
    url: 'https://shazam.p.rapidapi.com/songs/v2/detect'
  });
  process.env.RAPIDAPI_URL_SHAZAM = 'https://shazam.p.rapidapi.com//songs/v3/detect/';
  assert.deepStrictEqual(identificar.resolverDestinoShazam(), {
    host: 'shazam.p.rapidapi.com',
    url: 'https://shazam.p.rapidapi.com/songs/v3/detect'
  });
  delete process.env.RAPIDAPI_HOST_SHAZAM;
  delete process.env.RAPIDAPI_URL_SHAZAM;
});

test('identificarPorAudio: wav ponta a ponta e formato nao suportado', async () => {
  const fetchMock = async () => ({
    ok: true, status: 200,
    json: async () => ({ track: { title: 'Imagine', subtitle: 'John Lennon' } })
  });
  const r = await identificar.identificarPorAudio(wavMono16(8), { nomeArquivo: 'x.wav' }, { fetch: fetchMock });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.titulo, 'Imagine');
  const m4a = await identificar.identificarPorAudio(
    Buffer.from('....ftypM4A dados'), { nomeArquivo: 'x.m4a' }, { fetch: fetchMock });
  assert.strictEqual(m4a.motivo, 'formato');
  const silencio = await identificar.identificarPorAudio(
    wavMono16(8, 44100, 0), { nomeArquivo: 'x.wav' }, { fetch: fetchMock });
  assert.strictEqual(silencio.motivo, 'sem-som');
});

test('trecho da letra: linha distintiva pra busca do fallback', () => {
  const trecho = identificar.extrairTrechoLetra(
    'oi\nquando eu digo que deixei de te amar\né porque eu te amo');
  assert.ok(trecho.includes('quando eu digo que deixei de te amar'));
  assert.strictEqual(identificar.extrairTrechoLetra(''), '');
});

// --- Orquestrador: alvo citado/legenda, tipo no log, ponta a ponta ---
function stub(caminho, exports) {
  const resolvido = require.resolve(caminho);
  require.cache[resolvido] = { id: resolvido, filename: resolvido, loaded: true, exports };
}
stub('../core/llm', { responder: async () => 'Resposta normal.' });
let buscaMusicaResultado = { opcoes: [] };
(function (s) { stub('../servicos/busca-midia', s); stub('../assuntos/busca-factual', s); })({
  extrairLink: () => '',
  buscarFatos: async () => ({ trechos: [] }),
  buscarMusica: async () => buscaMusicaResultado,
  limparNome: (t) => String(t || '').trim()
});
stub('../servicos/letra', {
  analisarPedidoLetra: () => null,
  transcreverAudio: async () => ({
    texto: 'quando eu digo que deixei de te amar\né porque eu te amo',
    idioma: 'portuguese'
  })
});
stub('../memoria/curta', {
  buscarJanela: () => [], buscar: () => [],
  adicionarTroca: () => ({ ok: true }),
  limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
});
stub('../memoria/fatos', {
  buscarDisputaAtiva: () => null, eContinuacaoDaDisputa: () => null,
  buscarFatos: () => [], salvarFato: () => ({ ok: false }),
  limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
});
stub('../memoria/temas', {
  buscarResumo: () => '', buscarTemas: () => ({}),
  registrarFatoAprovado: () => ({ ok: true }),
  sincronizarComFatos: () => ({ ok: true }),
  limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
});
delete require.cache[require.resolve('../core/orquestrador')];
const orq = require('../core/orquestrador');

test('alvo: audio citado, documento MP3 com legenda, PDF nao e alvo', () => {
  const citado = orq.pegarMsgAudioAlvo({
    key: { id: '1' },
    message: {
      extendedTextMessage: {
        text: 'que musica e essa?',
        contextInfo: { quotedMessage: { audioMessage: { mimetype: 'audio/ogg; codecs=opus' } } }
      }
    }
  });
  assert.ok(citado && citado.msg.message.audioMessage);
  const legenda = orq.pegarMsgAudioAlvo({
    key: { id: '2' },
    message: { documentMessage: { mimetype: 'audio/mpeg', fileName: 'musica.mp3', caption: 'que musica e essa?' } }
  });
  assert.strictEqual(legenda.nomeArquivo, 'musica.mp3');
  const pdf = orq.pegarMsgAudioAlvo({
    key: { id: '3' },
    message: { documentMessage: { mimetype: 'application/pdf', fileName: 'tcc.pdf', caption: 'que musica e essa?' } }
  });
  assert.strictEqual(pdf, null);
});

function dadosBase(extras = {}) {
  return {
    chatId: '5511999990001@s.whatsapp.net', messageId: 'm-id',
    remetente: '5511999990001@s.whatsapp.net', remetenteAlt: '',
    participant: '', participantAlt: '', ehGrupo: false, foiChamado: true,
    texto: '', textoCitado: '', nomeRemetente: 'Fulana', pessoas: [],
    mencionados: [], temFoto: false, temFotoCitada: false, temAudio: false,
    temDocumento: false, temDocumentoCitado: false, soReagir: false,
    nivelChamada: 'chamado', ...extras
  };
}

test('log classifica identificar musica', () => {
  assert.strictEqual(
    orq.classificarTipoChamada(dadosBase({ texto: 'Jarves, que música é essa?' })).tipo,
    'identificar musica');
});

test('ponta a ponta: shazam acha; sem match cai pra letra', async () => {
  const enviadas = [];
  const sock = {
    user: { id: '5511999990099@s.whatsapp.net' },
    signalRepository: { lidMapping: { getPNForLID: async () => null } },
    groupMetadata: async () => ({ participants: [] }),
    downloadMediaMessage: async () => wavMono16(8),
    sendMessage: async (chatId, conteudo) => { enviadas.push(conteudo); return {}; }
  };
  const msgOriginal = {
    key: { id: 'm1', remoteJid: '5511999990001@s.whatsapp.net' },
    message: {
      extendedTextMessage: {
        text: 'que música é essa?',
        contextInfo: { quotedMessage: { audioMessage: { mimetype: 'audio/ogg; codecs=opus' } } }
      }
    }
  };
  const fetchOriginal = global.fetch;
  try {
    global.fetch = async () => ({
      ok: true, status: 200,
      json: async () => ({ track: { title: 'Evidências', subtitle: 'Chitãozinho & Xororó' } })
    });
    await orq.orquestrar(sock, dadosBase({ texto: 'que música é essa?' }), msgOriginal);
    const textos = enviadas.map((c) => c.text || '').join('\n');
    assert.ok(textos.includes('Evidências') && textos.includes('Chitãozinho'), textos);
    assert.ok(textos.includes('🤨'), textos);

    // Sem match no Shazam: fallback transcreve e busca o trecho.
    enviadas.length = 0;
    buscaMusicaResultado = {
      opcoes: [{ titulo: 'Evidências - Chitãozinho e Xororó', canal: 'Chitãozinho & Xororó - Topic', pontos: 40 }]
    };
    global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ matches: [] }) });
    await orq.orquestrar(sock, dadosBase({ texto: 'que música é essa?' }), msgOriginal);
    const textos2 = enviadas.map((c) => c.text || '').join('\n');
    assert.ok(textos2.includes('pela letra'), textos2);
    assert.ok(textos2.includes('Evidências'), textos2);
  } finally {
    global.fetch = fetchOriginal;
  }
});
