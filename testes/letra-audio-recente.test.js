// Print 20:28: musica encaminhada (2:47) no PV e depois "Transcreve
// a letra dessa musica" sem citar. Antes: pedia o nome E respondia de
// novo ao audio perguntando formato. Agora: audio de musica sozinho
// entra na janela em silencio, o pedido usa esse audio (Shazam ->
// busca de letra; sem identificar, transcreve ouvida avisando),
// nome explicito vence e grupo so chamando.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DONA_NUMERO = '5511999990002';
process.env.DONA_NOME = 'Luares';
process.env.JARVES_MEMORIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-letra-audio-'));
process.env.RAPIDAPI_KEY = 'chave-teste';
process.env.RAPIDAPI_HOST_MP3 = 'mp3-teste.p.rapidapi.com';
process.env.RAPIDAPI_URL_MP3 = 'https://mp3-teste.p.rapidapi.com/dl';
process.env.GROQ_API_KEY = 'chave-teste-groq';
delete process.env.RAPIDAPI_HOST_SEARCH;
delete process.env.RAPIDAPI_URL_SEARCH;
delete process.env.RAPIDAPI_HOST_SHAZAM;
delete process.env.RAPIDAPI_URL_SHAZAM;

require('../servicos/letra'); // captura cliente Groq real antes do stub do llm

function stub(caminho, exports) {
  const resolvido = require.resolve(caminho);
  require.cache[resolvido] = { id: resolvido, filename: resolvido, loaded: true, exports };
}
stub('../core/llm', { responder: async () => 'Resposta normal.' });
stub('../memoria/curta', {
  buscarJanela: () => [], buscar: () => [], adicionarTroca: () => ({ ok: true }),
  limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
});
stub('../memoria/fatos', {
  buscarDisputaAtiva: () => null, buscarFatos: () => [], salvarFato: () => ({ ok: false }),
  limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
});
stub('../memoria/temas', {
  buscarResumo: () => '', buscarTemas: () => ({}), registrarFatoAprovado: () => ({ ok: true }),
  sincronizarComFatos: () => ({ ok: true }), limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
});
delete require.cache[require.resolve('../core/orquestrador')];
const orquestrador = require('../core/orquestrador');
const { lerMensagem, definirInicio } = require('../whatsapp/leitor');
definirInicio(Date.now() - 60000);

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

let shazamIdentifica = true;
const chamadas = [];
const fetchOriginal = global.fetch;
const restaurarMidiaHttp = require('./mock-midia-http').instalarMockMidiaHttp();
global.fetch = async (url, opcoes = {}) => {
  const u = new URL(String(url));
  chamadas.push({ host: u.hostname, caminho: u.pathname, query: u.searchParams.get('query') || '' });
  if (u.hostname === 'shazam.p.rapidapi.com') {
    return { ok: true, status: 200, json: async () => (shazamIdentifica
      ? { matches: [{}], track: { title: 'Evidências', subtitle: 'Chitãozinho & Xororó' } }
      : { matches: [] }) };
  }
  if (u.pathname === '/youtube/search') {
    const q = u.searchParams.get('query') || '';
    const resultados = q.includes('evidencias')
      ? [{ videoId: 'aaaaaaaaaaa', title: 'Evidências', channelTitle: 'Chitãozinho & Xororó - Topic', duration: '4:45', viewCount: 50000000 }]
      : q.includes('imagine')
        ? [{ videoId: 'bbbbbbbbbbb', title: 'Imagine', channelTitle: 'John Lennon - Topic', duration: '3:07', viewCount: 400000000 }]
        : [];
    return { ok: true, status: 200, json: async () => ({ results: resultados }) };
  }
  if (u.hostname === 'mp3-teste.p.rapidapi.com' && u.pathname === '/dl') {
    return { ok: true, status: 200, json: async () => ({ link: 'http://93.184.216.34/audio.mp3', title: 'Musica Teste' }) };
  }
  if (u.hostname === 'api.groq.com' && u.pathname === '/openai/v1/audio/transcriptions') {
    return { ok: true, status: 200, json: async () => ({
      language: 'portuguese',
      text: 'E nessa loucura de dizer que nao te quero',
      segments: [{ text: 'E nessa loucura' }, { text: 'de dizer que nao te quero' }]
    }) };
  }
  throw new Error('fetch nao mockado: ' + u.hostname + u.pathname);
};
test.after(() => { global.fetch = fetchOriginal; restaurarMidiaHttp(); });

const PN = '5511999990001@s.whatsapp.net';
function sockFalso(enviadas) {
  return {
    user: { id: '5511999990099@s.whatsapp.net', lid: '999999999999999@lid' },
    signalRepository: { lidMapping: { getPNForLID: async () => null } },
    groupMetadata: async () => ({ participants: [] }),
    downloadMediaMessage: async () => wavMono16(8),
    sendMessage: async (destino, conteudo) => { enviadas.push({ destino, conteudo }); return {}; }
  };
}
const textos = (e) => e.map((x) => x.conteudo.text || '').filter(Boolean);

async function enviarMsg(chatId, message, id, ehGrupo) {
  const enviadas = [];
  const sock = sockFalso(enviadas);
  const msg = {
    key: { remoteJid: chatId, id, fromMe: false, ...(ehGrupo ? { participant: PN, participantAlt: PN } : {}) },
    pushName: 'Pessoa',
    messageTimestamp: Math.floor(Date.now() / 1000),
    message
  };
  const dados = lerMensagem(sock, msg, { paraJanela: true });
  assert.ok(dados, 'leitor devolveu dados');
  // Igual index.js: audio de musica entra na janela antes da porta do grupo.
  orquestrador.registrarAudioRecente(dados, msg);
  await orquestrador.orquestrar(sock, dados, msg);
  return { enviadas, dados, msg };
}
const msgTexto = (texto) => ({ extendedTextMessage: { text: texto, contextInfo: { mentionedJid: [] } } });
const msgMusica = () => ({ audioMessage: {
  mimetype: 'audio/mpeg', seconds: 167, ptt: false,
  contextInfo: { isForwarded: true, forwardingScore: 1 }
} });

test('print PV: musica encaminhada + letra dessa musica, uma resposta so', async () => {
  shazamIdentifica = true;
  const chat = '5511999990011@s.whatsapp.net';
  const eAudio = await enviarMsg(chat, msgMusica(), 'pa1');
  assert.strictEqual(textos(eAudio.enviadas).length, 0,
    'musica sozinha: silencio, sem pergunta de formato: ' + textos(eAudio.enviadas).join('|'));
  const e = await enviarMsg(chat, msgTexto('Transcreve a letra dessa música'), 'pa2');
  const t = textos(e.enviadas);
  assert.ok(t.some((x) => x.includes('Evidências')), t.join('|'));
  assert.ok(t.some((x) => x.includes('E nessa loucura')), t.join('|'));
  assert.ok(!t.some((x) => x.includes('Manda o nome da música')), t.join('|'));
  assert.ok(!t.some((x) => x.includes('continue em áudio')), t.join('|'));
});

test('citado sem identificar: transcreve como letra ouvida avisando', async () => {
  shazamIdentifica = false;
  const chat = '5511999990012@s.whatsapp.net';
  const e = await enviarMsg(chat, { extendedTextMessage: {
    text: 'Jarves, transcreve a letra dessa música',
    contextInfo: { mentionedJid: [], quotedMessage: { audioMessage: { mimetype: 'audio/mpeg', seconds: 167, ptt: false } } }
  } }, 'pb1');
  const t = textos(e.enviadas);
  assert.ok(t.some((x) => x.includes('não identifiquei a música') && x.includes('E nessa loucura')), t.join('|'));
  assert.ok(!t.some((x) => x.includes('Manda o nome da música')), t.join('|'));
});

test('nome explicito vence o audio recente', async () => {
  shazamIdentifica = true;
  const chat = '5511999990013@s.whatsapp.net';
  await enviarMsg(chat, msgMusica(), 'pc1');
  const shazamAntes = chamadas.filter((c) => c.host === 'shazam.p.rapidapi.com').length;
  const e = await enviarMsg(chat, msgTexto('manda a letra dessa música Imagine John Lennon'), 'pc2');
  const t = textos(e.enviadas);
  assert.ok(t.some((x) => x.includes('Imagine')), t.join('|'));
  assert.strictEqual(chamadas.filter((c) => c.host === 'shazam.p.rapidapi.com').length, shazamAntes,
    'nome explicito nao passa pelo Shazam do audio recente');
});

test('grupo: sem chamar silencio, chamando usa o audio da janela', async () => {
  shazamIdentifica = true;
  const grupo = '120363000000000001@g.us';
  const eAudio = await enviarMsg(grupo, msgMusica(), 'pd1', true);
  assert.strictEqual(textos(eAudio.enviadas).length, 0);
  const eSem = await enviarMsg(grupo, msgTexto('transcreve a letra dessa música'), 'pd2', true);
  assert.strictEqual(textos(eSem.enviadas).length, 0, 'sem chamar nao responde');
  const e = await enviarMsg(grupo, msgTexto('Jarves, transcreve a letra dessa música'), 'pd3', true);
  const t = textos(e.enviadas);
  assert.ok(t.some((x) => x.includes('E nessa loucura')), t.join('|'));
});

test('nota de voz nao e musica sem pedido', () => {
  const dados = { chatId: PN, texto: '', temAudio: true, audioPtt: true, duracaoAudio: 16 };
  const msg = { key: { remoteJid: PN, id: 'pe1' }, message: { audioMessage: { mimetype: 'audio/ogg', seconds: 16, ptt: true } } };
  assert.strictEqual(orquestrador.ehAudioMusicaSemPedido(dados, msg), false);
  assert.strictEqual(orquestrador.temPossivelComandoVozPara(dados), true);
  const musica = { chatId: PN, texto: '', temAudio: true, audioPtt: false, duracaoAudio: 167, encaminhada: true };
  assert.strictEqual(orquestrador.temPossivelComandoVozPara(musica), false);
});

test('print PV: musica recente + Traduz solto traduz a letra sem perguntar texto', async () => {
  shazamIdentifica = false;
  const chat = '5511999990014@s.whatsapp.net';
  await enviarMsg(chat, msgMusica(), 'pf1');
  const e = await enviarMsg(chat, msgTexto('Traduz'), 'pf2');
  const t = textos(e.enviadas);
  assert.ok(t.some((x) => x.includes('E nessa loucura')), t.join('|'));
  assert.ok(!t.some((x) => x.includes('Qual texto')), t.join('|'));
  assert.ok(!t.some((x) => x.includes('nenhuma faixa conhecida')), t.join('|'));
});

test('print PV: Esse citando o audio traduz a letra dele', async () => {
  shazamIdentifica = false;
  const chat = '5511999990015@s.whatsapp.net';
  const e = await enviarMsg(chat, { extendedTextMessage: {
    text: 'Esse',
    contextInfo: { mentionedJid: [], quotedMessage: { audioMessage: { mimetype: 'audio/mpeg', seconds: 263, ptt: false } } }
  } }, 'pg1');
  const t = textos(e.enviadas);
  assert.ok(t.some((x) => x.includes('E nessa loucura')), t.join('|'));
  assert.ok(!t.some((x) => x.includes('nenhuma faixa conhecida')), t.join('|'));
});
