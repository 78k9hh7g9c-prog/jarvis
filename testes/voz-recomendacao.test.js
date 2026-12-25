// Regressao 2026-12-25: voz no PV "Qual e as melhores praias do
// Brasil" transcreveu mas recusou por fonte. Recomendacao/ranking
// aberto pesquisa e responde com base (escrita ou falada igual);
// sem base vira conversa leve por criterios, nunca recusa seca;
// factual duro sem base continua recusando; transcricao vazia pede
// pra repetir; grupo voz sem chamar continua silencio.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DONA_NUMERO = '5511999990002'; // ficticio
process.env.DONA_NOME = 'Luares';
process.env.JARVES_MEMORIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-vozrec-'));
process.env.GROQ_API_KEY = 'chave-fake-teste';
delete process.env.GROQ_API_KEY_2;
delete process.env.GROQ_API_KEY_3;

const contrato = require('../core/contrato');

test('contrato: recomendacao/ranking e factual marcado, fato duro nao', () => {
  for (const q of [
    'Qual é as melhores praias do Brasil',
    'Quais são as melhores praias do Brasil?',
    'me indica um restaurante bom em Recife',
    'vale a pena visitar Fernando de Noronha?',
    'qual é a melhor praia do Brasil'
  ]) {
    const c = contrato.classificarContrato(q, {});
    assert.strictEqual(c.tipo, 'factual', q);
    assert.strictEqual(c.recomendacao, true, q);
    assert.strictEqual(c.exigeFonte, true, q);
  }
  const duro = contrato.classificarContrato('Quem foi Marie Curie?', {});
  assert.strictEqual(duro.tipo, 'factual');
  assert.strictEqual(duro.recomendacao, false);
  const compra = contrato.classificarContrato('devo comprar PETR4?', {});
  assert.notStrictEqual(compra.recomendacao, true, 'compra/venda nao e recomendacao aberta');
});

// --- E2E com stubs: llm, busca factual e memorias ---
function stub(caminho, exports) {
  const resolvido = require.resolve(caminho);
  require.cache[resolvido] = { id: resolvido, filename: resolvido, loaded: true, exports };
}
const prompts = [];
const consultasBusca = [];
let basePraias = true;
stub('../core/llm', {
  responder: async () => 'Resposta normal.',
  chamarGroqTranscricao: async (opcoes) => {
    const resp = await global.fetch('https://api.groq.com/openai/v1/audio/transcriptions', {});
    const dados = await resp.json();
    const veredito = opcoes.validar(dados);
    if (veredito && veredito.ok) return veredito.valor;
    throw (veredito && veredito.erro) || new Error('transcricao falhou');
  },
  responderMeta: async (prompt) => {
    prompts.push(prompt);
    if (prompt.includes('Recomendacao sem base')) {
      return { texto: 'Não confirmei um ranking nas fontes agora. Pra indicar direito: tu prefere praia agitada ou tranquila, e em qual região?', finishReason: 'stop' };
    }
    if (prompt.includes('praias')) {
      return { texto: 'Pelas listas das fontes, Fernando de Noronha e Jericoacoara aparecem entre as praias mais bem avaliadas do Brasil.', finishReason: 'stop' };
    }
    return { texto: 'Resposta leve normal, sem fato novo.', finishReason: 'stop' };
  }
});
stub('../assuntos/busca-factual', {
  extrairLink: () => '',
  buscarFatos: async (consulta) => {
    consultasBusca.push(consulta);
    if (basePraias && /praias/i.test(consulta)) {
      return [{ titulo: 'Praias bem avaliadas', trecho: 'Fernando de Noronha e Jericoacoara estao entre as praias mais bem avaliadas do Brasil segundo listas de viagem.', link: 'https://exemplo.test/praias' }];
    }
    return [];
  }
});
let janelaAtual = [{ remetente: 'x', nome: 'Alguém', texto: 'baixa essa musica rainbow israel' }];
let trocasAtual = [{ quem: 'bot', texto: 'Achei a musica rainbow' }];
stub('../memoria/curta', {
  buscarJanela: () => janelaAtual,
  buscar: () => trocasAtual,
  adicionarTroca: () => ({ ok: true }),
  limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
});
stub('../memoria/fatos', {
  buscarDisputaAtiva: () => null,
  buscarFatos: () => [],
  salvarFato: () => ({ ok: false }),
  limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
});
stub('../memoria/temas', {
  buscarResumo: () => '',
  buscarTemas: () => ({}),
  registrarFatoAprovado: () => ({ ok: true }),
  sincronizarComFatos: () => ({ ok: true }),
  limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
});
delete require.cache[require.resolve('../core/orquestrador')];
const { orquestrar } = require('../core/orquestrador');

let seqChat = 0;
function dadosBase(extra = {}) {
  seqChat++;
  return {
    chatId: '55119999900' + String(10 + seqChat) + '@s.whatsapp.net',
    remetente: '55119999900' + String(10 + seqChat) + '@s.whatsapp.net',
    nomeRemetente: 'Pessoa',
    pessoas: [], mencionados: [],
    texto: '', textoCitado: '',
    ehGrupo: false, foiChamado: true,
    messageId: 'm' + Math.random(),
    ...extra
  };
}
function sockFake(enviadas) {
  return {
    user: { id: '5511999990000@s.whatsapp.net' },
    downloadMediaMessage: async () => Buffer.from('audio-fake'),
    sendMessage: async (jid, conteudo) => { enviadas.push(conteudo); return {}; },
    sendPresenceUpdate: async () => {},
    groupMetadata: async () => ({ participants: [] })
  };
}
function mockWhisper(texto) {
  const original = global.fetch;
  global.fetch = async (url) => {
    if (String(url).includes('/audio/transcriptions')) {
      return { ok: true, status: 200, json: async () => ({ text: texto, language: 'portuguese', segments: [{ text: texto }] }) };
    }
    return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
  };
  return () => { global.fetch = original; };
}
const msgAudio = {
  key: { remoteJid: '5511999990001@s.whatsapp.net', id: 'a1', fromMe: false },
  message: { audioMessage: { mimetype: 'audio/ogg; codecs=opus', seconds: 9, ptt: true } }
};

test('voz PV melhores praias: responde com base, sem recusa, consulta limpa', async () => {
  basePraias = true;
  const restaurar = mockWhisper('Qual é as melhores praias do Brasil');
  try {
    const enviadas = [];
    consultasBusca.length = 0;
    await orquestrar(sockFake(enviadas), dadosBase({ temAudio: true, audioPtt: true, duracaoAudio: 9 }), msgAudio);
    const textos = enviadas.map((e) => e.text || '').join('\n');
    assert.match(textos, /Fernando de Noronha/);
    assert.doesNotMatch(textos, /Não confirmei isso na fonte/);
    assert.ok(consultasBusca.some((c) => /praias/i.test(c)), consultasBusca.join(' | '));
    assert.ok(!consultasBusca.some((c) => /rainbow|musica/i.test(c)),
      'consulta sem lixo do contexto: ' + consultasBusca.join(' | '));
  } finally { restaurar(); }
});

test('escrita identica a voz: mesma resposta com base', async () => {
  basePraias = true;
  const enviadas = [];
  await orquestrar(sockFake(enviadas),
    dadosBase({ texto: 'Quais são as melhores praias do Brasil?' }),
    { key: { remoteJid: '5511999990001@s.whatsapp.net', id: 't1', fromMe: false }, message: { conversation: 'Quais são as melhores praias do Brasil?' } });
  const textos = enviadas.map((e) => e.text || '').join('\n');
  assert.match(textos, /Fernando de Noronha/);
  assert.doesNotMatch(textos, /Não confirmei isso na fonte/);
});

test('recomendacao sem base: conversa leve por criterios, sem recusa seca', async () => {
  basePraias = false;
  const enviadas = [];
  await orquestrar(sockFake(enviadas),
    dadosBase({ texto: 'Quais são as melhores praias do Brasil?' }),
    { key: { remoteJid: '5511999990001@s.whatsapp.net', id: 't2', fromMe: false }, message: { conversation: 'Quais são as melhores praias do Brasil?' } });
  const textos = enviadas.map((e) => e.text || '').join('\n');
  assert.match(textos, /agitada ou tranquila/);
  assert.doesNotMatch(textos, /Não confirmei isso na fonte agora, então não vou inventar/);
});

test('factual duro sem base continua recusando honesto', async () => {
  basePraias = false;
  const enviadas = [];
  await orquestrar(sockFake(enviadas),
    dadosBase({ texto: 'Quem foi Marie Curie?' }),
    { key: { remoteJid: '5511999990001@s.whatsapp.net', id: 't3', fromMe: false }, message: { conversation: 'Quem foi Marie Curie?' } });
  const textos = enviadas.map((e) => e.text || '').join('\n');
  assert.match(textos, /Não confirmei isso na fonte agora, então não vou inventar/);
});

test('transcricao vazia no PV pede pra repetir, nao recusa de fonte', async () => {
  const restaurar = mockWhisper('...');
  try {
    const enviadas = [];
    await orquestrar(sockFake(enviadas), dadosBase({ temAudio: true, audioPtt: true, duracaoAudio: 9 }), msgAudio);
    const textos = enviadas.map((e) => e.text || '').join('\n');
    assert.match(textos, /Repete pra mim/);
    assert.doesNotMatch(textos, /Não confirmei isso na fonte/);
  } finally { restaurar(); }
});

test('grupo voz sem chamar continua silencio total', async () => {
  const restaurar = mockWhisper('quais são as melhores praias do Brasil');
  try {
    const enviadas = [];
    await orquestrar(sockFake(enviadas),
      dadosBase({ ehGrupo: true, foiChamado: false, chatId: 'grupo@g.us', temAudio: true, audioPtt: true, duracaoAudio: 9 }),
      { key: { remoteJid: 'grupo@g.us', id: 'g1', fromMe: false }, message: { audioMessage: { mimetype: 'audio/ogg', seconds: 9, ptt: true } } });
    assert.strictEqual(enviadas.filter((e) => e.text).length, 0, JSON.stringify(enviadas));
  } finally { restaurar(); }
});

test('contrato: resposta curta ao estilo herda o fio de recomendacao', () => {
  const janela = [
    { quem: 'pessoa', texto: 'Quais são as melhores praias do Brasil?' },
    { quem: 'bot', texto: 'Não confirmei um ranking nas fontes agora. Pra indicar direito: tu prefere praia agitada ou tranquila, e em qual região?' }
  ];
  const c = contrato.classificarContrato('praia calma, sem muita onda', { janela });
  assert.strictEqual(c.tipo, 'factual');
  assert.strictEqual(c.recomendacao, true);
  assert.strictEqual(c.continuacao, true);
  // Sem fio, frase solta nao vira recomendacao; fato duro segue duro.
  const semFio = contrato.classificarContrato('praia calma, sem muita onda', { janela: [] });
  assert.notStrictEqual(semFio.recomendacao, true);
  const duro = contrato.classificarContrato('Quem foi Marie Curie?', { janela });
  assert.strictEqual(duro.recomendacao, false);
});

test('continuacao do estilo por voz: sem recusa, consulta com o fio', async () => {
  basePraias = true;
  janelaAtual = [
    { quem: 'pessoa', nome: 'Pessoa', texto: 'Quais são as melhores praias do Brasil?' },
    { quem: 'bot', nome: 'Jarves', texto: 'Não confirmei um ranking nas fontes agora. Pra indicar direito: tu prefere praia agitada ou tranquila, e em qual região?' }
  ];
  trocasAtual = [
    { quem: 'pessoa', texto: 'Quais são as melhores praias do Brasil?' },
    { quem: 'bot', texto: 'Tu prefere praia agitada ou tranquila, e em qual região?' }
  ];
  const restaurar = mockWhisper('praia calma, sem muita onda');
  try {
    const enviadas = [];
    consultasBusca.length = 0;
    await orquestrar(sockFake(enviadas), dadosBase({ temAudio: true, audioPtt: true, duracaoAudio: 4 }), msgAudio);
    const textos = enviadas.map((e) => e.text || '').join('\n');
    assert.doesNotMatch(textos, /Não confirmei isso na fonte agora, então não vou inventar/, textos);
    assert.match(textos, /Fernando de Noronha/, textos);
    assert.ok(consultasBusca.some((c) => /praias/i.test(c) && /calma/i.test(c)),
      'consulta com assunto do fio + estilo: ' + consultasBusca.join(' | '));
    assert.ok(!textos.includes('💰'), 'emoji nao e financeiro: ' + textos.slice(0, 60));
  } finally {
    restaurar();
    janelaAtual = [{ remetente: 'x', nome: 'Alguém', texto: 'baixa essa musica rainbow israel' }];
    trocasAtual = [{ quem: 'bot', texto: 'Achei a musica rainbow' }];
  }
});
