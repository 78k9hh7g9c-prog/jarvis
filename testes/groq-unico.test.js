// Cliente Groq unico (item 1 das duplicacoes): conversa, foto e
// letra na mesma fila dinamica por folga/uso, sem sondagem e sem
// espera. Tudo mockado, sem rede e sem chave de verdade.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.GROQ_API_KEY = 'chave-falsa-1';
process.env.GROQ_API_KEY_2 = 'chave-falsa-2';
process.env.GROQ_API_KEY_3 = 'chave-falsa-3';
process.env.GROQ_VISION_TIMEOUT_MS = '40'; // Foto: timeout proprio curto no teste
delete process.env.GROQ_TIMEOUT_MS;

const llm = require('../core/llm');
const foto = require('../servicos/foto');
const letra = require('../servicos/letra');

const NUMERO_POR_VALOR = { 'chave-falsa-1': 1, 'chave-falsa-2': 2, 'chave-falsa-3': 3 };

function resposta(status, dados, cabecalhos = {}) {
  const mapa = {};
  for (const [nome, valor] of Object.entries(cabecalhos)) mapa[nome.toLowerCase()] = String(valor);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (nome) => (nome.toLowerCase() in mapa ? mapa[nome.toLowerCase()] : null) },
    json: async () => dados
  };
}

function chatOk(texto, folga, uso) {
  return resposta(200, {
    choices: [{ message: { content: texto }, finish_reason: 'stop' }],
    usage: { total_tokens: uso || 10 }
  }, folga === undefined ? {} : {
    'x-ratelimit-remaining-tokens': folga,
    'x-ratelimit-limit-tokens': 8000,
    'x-ratelimit-reset-tokens': '60s',
    'x-ratelimit-remaining-requests': 90,
    'x-ratelimit-reset-requests': '2m59.56s'
  });
}

// Instala fetch falso: handler(numeroChave, url, opcoes, nChamada).
function instalarFetch(handler) {
  const chamadas = [];
  const original = global.fetch;
  global.fetch = async (url, opcoes = {}) => {
    const auth = String((opcoes.headers && opcoes.headers.Authorization) || '');
    const numero = NUMERO_POR_VALOR[auth.replace('Bearer ', '')] || 0;
    chamadas.push({ numero, url: String(url), opcoes });
    return handler(numero, String(url), opcoes, chamadas.length);
  };
  return { chamadas, restaurar: () => { global.fetch = original; } };
}

function capturarLog() {
  const linhas = [];
  const original = console.log;
  console.log = (...args) => linhas.push(args.join(' '));
  return { linhas, restaurar: () => { console.log = original; } };
}

function chamadaChat(modelo, estimativaTokens) {
  return llm.chamarGroqChat({
    fluxo: 'teste',
    modelo,
    ordemBase: [3, 2, 1],
    timeoutMs: 5000,
    estimativaTokens: estimativaTokens === undefined ? 100 : estimativaTokens,
    corpo: { model: modelo, messages: [{ role: 'user', content: 'oi' }], max_tokens: 10 },
    mensagens: {
      semChave: 'sem chave',
      chaveFalhou: (status) => 'chave falhou ' + status,
      http: (status) => 'http ' + status,
      timeout: (s) => 'timeout ' + s + 's',
      semResposta: 'sem resposta'
    },
    validar: (dados) => ({ ok: true, valor: dados.choices[0].message.content })
  });
}

test('conversa: ordem inicial 3 -> 2 -> 1 sem folga conhecida', async () => {
  llm._limparEstadoGroq();
  const { chamadas, restaurar } = instalarFetch((numero) =>
    numero === 1 ? chatOk('resposta') : resposta(429, {}, { 'retry-after': '60' }));
  try {
    const texto = await llm.responder('oi', '', { maxTokens: 10 });
    assert.strictEqual(texto, 'resposta');
    assert.deepStrictEqual(chamadas.map((c) => c.numero), [3, 2, 1]);
  } finally { restaurar(); }
});

test('foto: ordem inicial 2 -> 1 -> 3 e enxerga a chave 3', async () => {
  llm._limparEstadoGroq();
  const caminho = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-groq-')), 'foto.jpg');
  fs.writeFileSync(caminho, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  const { chamadas, restaurar } = instalarFetch((numero) =>
    numero === 3 ? chatOk('descricao da foto') : resposta(429, {}, { 'retry-after': '60' }));
  try {
    const descricao = await foto.descreverFoto(caminho, 'o que e isso?');
    assert.strictEqual(descricao, 'descricao da foto');
    assert.deepStrictEqual(chamadas.map((c) => c.numero), [2, 1, 3]);
    const corpo = JSON.parse(chamadas[0].opcoes.body);
    assert.strictEqual(corpo.max_tokens, 500); // Parametro da foto preservado
  } finally { restaurar(); fs.rmSync(path.dirname(caminho), { recursive: true, force: true }); }
});

test('ordem dinamica: depois de aprender a folga, maior folga primeiro', async () => {
  llm._limparEstadoGroq();
  const folgas = { 3: 1000, 2: 7000, 1: 3000 };
  const { chamadas, restaurar } = instalarFetch((numero) => chatOk('ok', folgas[numero], 10));
  try {
    await chamadaChat('modelo-folga'); // Desconhecido: base, chave 3, aprende 1000
    await chamadaChat('modelo-folga'); // Explora desconhecida: chave 2, aprende 7000
    await chamadaChat('modelo-folga'); // Explora desconhecida: chave 1, aprende 3000
    await chamadaChat('modelo-folga'); // Todas conhecidas: maior folga e a 2
    assert.deepStrictEqual(chamadas.map((c) => c.numero), [3, 2, 1, 2]);
    assert.strictEqual(llm._estadoGroq(2, 'modelo-folga').restantesPedidos, 90);
  } finally { restaurar(); }
});

test('empate de folga: menos tokens usados hoje primeiro', async () => {
  llm._limparEstadoGroq();
  const usos = { 3: 900, 2: 100, 1: 500 };
  const { chamadas, restaurar } = instalarFetch((numero) => chatOk('ok', 5000, usos[numero]));
  try {
    await chamadaChat('modelo-empate');
    await chamadaChat('modelo-empate');
    await chamadaChat('modelo-empate');
    await chamadaChat('modelo-empate'); // Folga igual: chave 2 usou menos hoje
    assert.deepStrictEqual(chamadas.map((c) => c.numero), [3, 2, 1, 2]);
    assert.strictEqual(llm._estadoGroq(3, 'modelo-empate').usadosHoje, 900);
  } finally { restaurar(); }
});

test('chave sem folga pro pedido e chave em cooldown sao puladas', async () => {
  llm._limparEstadoGroq();
  let fase = 'semear';
  const folgas = { 3: 10, 2: 9000, 1: 8000 };
  const { chamadas, restaurar } = instalarFetch((numero) => {
    if (fase === 'cooldown' && numero === 2) return resposta(429, {}, { 'retry-after': '120', 'x-ratelimit-remaining-tokens': 9000 });
    return chatOk('ok', folgas[numero], 10);
  });
  try {
    await chamadaChat('modelo-pulo', 1);
    await chamadaChat('modelo-pulo', 1);
    await chamadaChat('modelo-pulo', 1); // Semeou 3=10, 2=9000, 1=8000
    fase = 'pedido-grande';
    const antes = chamadas.length;
    await chamadaChat('modelo-pulo', 1000); // Chave 3 sem folga: vai pra 2
    assert.deepStrictEqual(chamadas.slice(antes).map((c) => c.numero), [2]);

    fase = 'cooldown';
    await chamadaChat('modelo-pulo', 100); // 2 toma 429 e cai pra 1
    fase = 'depois';
    const antes2 = chamadas.length;
    await chamadaChat('modelo-pulo', 100); // 2 em descanso: pulada mesmo com folga
    assert.ok(!chamadas.slice(antes2).some((c) => c.numero === 2));
  } finally { restaurar(); }
});

test('todas sem folga: tenta na hora, sem esperar reset', async () => {
  llm._limparEstadoGroq();
  const folgas = { 3: 10, 2: 20, 1: 30 };
  const { chamadas, restaurar } = instalarFetch((numero) => chatOk('ok', folgas[numero], 10));
  try {
    await chamadaChat('modelo-sem-folga', 1);
    await chamadaChat('modelo-sem-folga', 1);
    await chamadaChat('modelo-sem-folga', 1);
    const inicio = Date.now();
    const texto = await chamadaChat('modelo-sem-folga', 1000);
    assert.strictEqual(texto, 'ok');
    assert.ok(Date.now() - inicio < 1000, 'nao pode esperar o reset');
    assert.strictEqual(chamadas[chamadas.length - 1].numero, 1); // Maior folga das tres
  } finally { restaurar(); }
});

test('letra: traducao e transcricao no cliente unico, base 3 -> 2 -> 1', async () => {
  llm._limparEstadoGroq();
  const { chamadas, restaurar } = instalarFetch((numero, url) => {
    if (url.includes('/audio/transcriptions')) {
      return resposta(200, { text: 'verso um', language: 'portuguese', segments: [{ text: 'verso um' }] });
    }
    return numero === 3
      ? resposta(429, {}, { 'retry-after': '60' })
      : chatOk('TITULO: Artista - Titulo\n\nverso traduzido');
  });
  try {
    const traducao = await letra.traduzirParaPortugues('verso original', 'Artista - Title');
    assert.strictEqual(traducao.texto, 'verso traduzido');
    assert.deepStrictEqual(chamadas.map((c) => c.numero), [3, 2]);
    const corpo = JSON.parse(chamadas[1].opcoes.body);
    assert.strictEqual(corpo.temperature, 0.2); // Parametros da letra preservados
    assert.strictEqual(corpo.max_tokens, 3000);

    const transcricao = await letra.transcreverAudio(Buffer.from('audio-falso'), 'musica.mp3');
    assert.strictEqual(transcricao.texto, 'verso um');
    const ultima = chamadas[chamadas.length - 1];
    assert.ok(ultima.url.endsWith('/audio/transcriptions'));
    assert.strictEqual(ultima.numero, 3); // Estado e por modelo: cooldown do chat nao bloqueia o Whisper
  } finally { restaurar(); }
});

test('timeout por chamador: parametro manda, foto curto e letra minimo 120s', async () => {
  llm._limparEstadoGroq();
  const esperarAbort = (numero, url, opcoes) => new Promise((resolve, reject) => {
    opcoes.signal.addEventListener('abort', () => {
      const e = new Error('abortado'); e.name = 'TimeoutError'; reject(e);
    });
  });
  let fetchAtual = instalarFetch(esperarAbort);
  try {
    await assert.rejects(
      llm.chamarGroqChat({
        fluxo: 'teste', modelo: 'modelo-timeout', ordemBase: [3, 2, 1], timeoutMs: 30,
        estimativaTokens: 1, corpo: { model: 'modelo-timeout', messages: [] },
        mensagens: {
          semChave: 'sem chave', chaveFalhou: () => 'falhou', http: () => 'http',
          timeout: (s) => 'timeout ' + s + 's', semResposta: 'sem resposta'
        },
        validar: () => ({ ok: true, valor: 'nunca' })
      }),
      /timeout 0s/);
    assert.strictEqual(fetchAtual.chamadas.length, 1); // Timeout nao troca de chave (brecha item 7)
  } finally { fetchAtual.restaurar(); }

  // Foto: GROQ_VISION_TIMEOUT_MS=40 no ambiente do teste.
  llm._limparEstadoGroq();
  const caminho = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-groq-')), 'foto.jpg');
  fs.writeFileSync(caminho, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  fetchAtual = instalarFetch(esperarAbort);
  try {
    await assert.rejects(foto.descreverFoto(caminho, 'o que e isso?'), /timeout/);
  } finally { fetchAtual.restaurar(); fs.rmSync(path.dirname(caminho), { recursive: true, force: true }); }

  // Letra: mesmo com GROQ_TIMEOUT_MS=50, o piso de 120s segura.
  llm._limparEstadoGroq();
  process.env.GROQ_TIMEOUT_MS = '50';
  let liberar;
  fetchAtual = instalarFetch((numero, url, opcoes) => new Promise((resolve) => {
    liberar = () => resolve(chatOk('TITULO: A - T\n\nverso'));
    opcoes.signal.addEventListener('abort', () => resolve(resposta(500, {})));
  }));
  try {
    const promessa = letra.traduzirParaPortugues('verso', 'A - T');
    await new Promise((r) => setTimeout(r, 150));
    assert.strictEqual(fetchAtual.chamadas[0].opcoes.signal.aborted, false);
    liberar();
    const traducao = await promessa;
    assert.strictEqual(traducao.texto, 'verso');
  } finally { fetchAtual.restaurar(); delete process.env.GROQ_TIMEOUT_MS; }
});

test('log e erro mostram numero/folga, nunca o valor da chave', async () => {
  llm._limparEstadoGroq();
  const log = capturarLog();
  const { restaurar } = instalarFetch(() => resposta(429, {}, { 'retry-after': '60' }));
  try {
    await assert.rejects(llm.responder('oi', '', { maxTokens: 10 }), (e) => {
      assert.ok(!e.message.includes('chave-falsa'));
      return true;
    });
    const tudo = log.linhas.join('\n');
    assert.match(tudo, /chave=3/);
    assert.match(tudo, /folgaTokens=/);
    assert.ok(!tudo.includes('chave-falsa'), 'valor de chave nao pode ir pro log');
  } finally { restaurar(); log.restaurar(); }
});

test('log tokens: estimativa/teto separados do uso real da API (print 21:19)', async () => {
  llm._limparEstadoGroq();
  const { restaurar } = instalarFetch(() => resposta(200, {
    choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 1234, completion_tokens: 56, total_tokens: 1290 }
  }));
  const log = capturarLog();
  try {
    await llm.responder('Explica a foto', '', { maxTokens: 550 });
  } finally { log.restaurar(); restaurar(); }
  const texto = log.linhas.join('\n');
  assert.match(texto, /tokensEntradaEst=\d+ tetoSaida=550 totalComTetoEst=\d+/);
  assert.match(texto, /usoReal fluxo=conversa entrada=1234 saida=56 total=1290/);
  // Foto explicada nao cai no teto padrao 3000: contrato manda.
  const conversa = fs.readFileSync(path.join(__dirname, '..', 'core', 'fluxos', 'conversa.js'), 'utf8');
  assert.match(conversa, /montarContextoMemoria\(dados, contratoAtual\)/);
  assert.match(conversa, /maxTokens: \(contratoAtual\.orcamento/);
});
