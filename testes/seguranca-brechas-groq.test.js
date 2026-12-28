// Brecha item 7: Groq so troca de chave em erro da conta/chave
// (429 cota, 401 chave invalida, 403 conta sem permissao). Timeout,
// rede, erro comum (400/413), 5xx, JSON quebrado e resposta vazia
// param na primeira tentativa: repetir nas 3 chaves so amplifica.
// 429 em todas = recusa rapida honesta, sem espera e sem nova
// rodada; com todas em cooldown conhecido, nem chama. Tudo
// mockado, sem rede e sem chave de verdade.
const test = require('node:test');
const assert = require('node:assert');

process.env.GROQ_API_KEY = 'chave-falsa-1';
process.env.GROQ_API_KEY_2 = 'chave-falsa-2';
process.env.GROQ_API_KEY_3 = 'chave-falsa-3';
delete process.env.GROQ_TIMEOUT_MS;

const llm = require('../core/llm');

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

function chatOk(texto, folga) {
  return resposta(200, {
    choices: [{ message: { content: texto }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 }
  }, folga === undefined ? {} : {
    'x-ratelimit-remaining-tokens': folga,
    'x-ratelimit-limit-tokens': 8000,
    'x-ratelimit-reset-tokens': '60s'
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

function chamadaChat(modelo, validar) {
  return llm.chamarGroqChat({
    fluxo: 'teste-brecha',
    modelo,
    ordemBase: [3, 2, 1],
    timeoutMs: 5000,
    estimativaTokens: 100,
    corpo: { model: modelo, messages: [{ role: 'user', content: 'oi' }], max_tokens: 10 },
    mensagens: {
      semChave: 'sem chave',
      chaveFalhou: (status, posicao) => 'chave falhou na posicao ' + posicao + ': ' + status,
      http: (status, posicao) => 'http na posicao ' + posicao + ': ' + status,
      timeout: (s) => 'timeout ' + s + 's',
      semResposta: 'sem resposta'
    },
    validar: validar || ((dados) => ({ ok: true, valor: dados.choices[0].message.content }))
  });
}

test('429 troca de chave e a proxima responde', async () => {
  llm._limparEstadoGroq();
  const { chamadas, restaurar } = instalarFetch((numero) =>
    numero === 3 ? resposta(429, {}, { 'retry-after': '60' }) : chatOk('resposta'));
  try {
    assert.strictEqual(await chamadaChat('modelo-429-troca'), 'resposta');
    assert.deepStrictEqual(chamadas.map((c) => c.numero), [3, 2]);
  } finally { restaurar(); }
});

test('429 nas tres: recusa rapida honesta, 1 vez cada, sem espera nem nova rodada', async () => {
  llm._limparEstadoGroq();
  const { chamadas, restaurar } = instalarFetch(() =>
    resposta(429, {}, { 'retry-after': '60' }));
  try {
    const inicio = Date.now();
    await assert.rejects(chamadaChat('modelo-429-todas'), (e) => {
      assert.match(e.message, /429/); // Conversa/foto leem isso como "acabou o token"
      assert.strictEqual(e.status, 429);
      assert.strictEqual(e.codigo, 'groq-cota');
      assert.ok(!e.message.includes('chave-falsa'));
      return true;
    });
    assert.ok(Date.now() - inicio < 1000, 'nao pode esperar o retry-after');
    assert.deepStrictEqual(chamadas.map((c) => c.numero), [3, 2, 1]);

    // Todas em cooldown conhecido: a proxima recusa sem chamar de novo.
    await assert.rejects(chamadaChat('modelo-429-todas'), /429/);
    assert.strictEqual(chamadas.length, 3, 'cooldown de todas nao amplifica');
  } finally { restaurar(); }
});

test('401 e 403 sao da conta/chave: trocam de chave (decisao documentada)', async () => {
  for (const status of [401, 403]) {
    llm._limparEstadoGroq();
    const { chamadas, restaurar } = instalarFetch((numero) =>
      numero === 3 ? resposta(status, {}) : chatOk('resposta'));
    try {
      assert.strictEqual(await chamadaChat('modelo-troca-' + status), 'resposta');
      assert.deepStrictEqual(chamadas.map((c) => c.numero), [3, 2]);
    } finally { restaurar(); }
  }
});

test('401 nas tres: para depois de 1 vez cada, sem rodada extra', async () => {
  llm._limparEstadoGroq();
  const { chamadas, restaurar } = instalarFetch(() => resposta(401, {}));
  try {
    await assert.rejects(chamadaChat('modelo-401-todas'), (e) => e.status === 401);
    assert.deepStrictEqual(chamadas.map((c) => c.numero), [3, 2, 1]);
  } finally { restaurar(); }
});

test('erro comum e 5xx nao tentam as 3 chaves', async () => {
  for (const status of [400, 404, 413, 422, 500, 502, 503]) {
    llm._limparEstadoGroq();
    const { chamadas, restaurar } = instalarFetch(() => resposta(status, {}));
    try {
      await assert.rejects(chamadaChat('modelo-http-' + status), (e) => {
        assert.match(e.message, new RegExp('http na posicao 1: ' + status));
        assert.strictEqual(e.status, status);
        return true;
      });
      assert.strictEqual(chamadas.length, 1, 'status ' + status + ' chamou ' + chamadas.length + ' vezes');
    } finally { restaurar(); }
  }
});

test('429 depois 500: para no 500, nao tenta a terceira', async () => {
  llm._limparEstadoGroq();
  const { chamadas, restaurar } = instalarFetch((numero) =>
    numero === 3 ? resposta(429, {}, { 'retry-after': '60' }) : resposta(500, {}));
  try {
    await assert.rejects(chamadaChat('modelo-429-500'), /http na posicao 2: 500/);
    assert.deepStrictEqual(chamadas.map((c) => c.numero), [3, 2]);
  } finally { restaurar(); }
});

test('timeout nao tenta as 3 chaves', async () => {
  llm._limparEstadoGroq();
  const { chamadas, restaurar } = instalarFetch((numero, url, opcoes) =>
    new Promise((resolve, reject) => {
      opcoes.signal.addEventListener('abort', () => {
        const e = new Error('abortado'); e.name = 'TimeoutError'; reject(e);
      });
    }));
  try {
    const promessa = llm.chamarGroqChat({
      fluxo: 'teste-brecha', modelo: 'modelo-timeout', ordemBase: [3, 2, 1], timeoutMs: 30,
      estimativaTokens: 1, corpo: { model: 'modelo-timeout', messages: [] },
      mensagens: {
        semChave: 'sem chave', chaveFalhou: () => 'falhou', http: () => 'http',
        timeout: (s) => 'timeout ' + s + 's', semResposta: 'sem resposta'
      },
      validar: () => ({ ok: true, valor: 'nunca' })
    });
    await assert.rejects(promessa, /timeout 0s/);
    assert.strictEqual(chamadas.length, 1);
  } finally { restaurar(); }
});

test('erro de rede nao tenta as 3 chaves', async () => {
  llm._limparEstadoGroq();
  const { chamadas, restaurar } = instalarFetch(() => {
    throw new TypeError('fetch failed');
  });
  try {
    await assert.rejects(chamadaChat('modelo-rede'), /fetch failed/);
    assert.strictEqual(chamadas.length, 1);
  } finally { restaurar(); }
});

test('JSON quebrado e resposta vazia/invalida nao trocam de chave', async () => {
  llm._limparEstadoGroq();
  let fetchAtual = instalarFetch(() => ({
    ok: true, status: 200,
    headers: { get: () => null },
    json: async () => { throw new SyntaxError('json quebrado'); }
  }));
  try {
    await assert.rejects(chamadaChat('modelo-json'), /json quebrado/);
    assert.strictEqual(fetchAtual.chamadas.length, 1);
  } finally { fetchAtual.restaurar(); }

  llm._limparEstadoGroq();
  fetchAtual = instalarFetch(() => chatOk(''));
  try {
    // Validador sem veredito (conversa com resposta vazia).
    await assert.rejects(
      chamadaChat('modelo-vazia', () => null), /sem resposta/);
    assert.strictEqual(fetchAtual.chamadas.length, 1);
  } finally { fetchAtual.restaurar(); }

  llm._limparEstadoGroq();
  fetchAtual = instalarFetch(() => chatOk('x'));
  try {
    // Validador com erro proprio (letra: traducao/transcricao vazia).
    await assert.rejects(
      chamadaChat('modelo-invalida', () => ({ erro: new Error('traducao vazia') })),
      /traducao vazia/);
    assert.strictEqual(fetchAtual.chamadas.length, 1);
  } finally { fetchAtual.restaurar(); }
});

test('ordem dinamica por folga e log usoReal preservados na troca por 429', async () => {
  llm._limparEstadoGroq();
  const folgas = { 3: 1000, 2: 7000, 1: 3000 };
  let fase = 'semear';
  const { chamadas, restaurar } = instalarFetch((numero) => {
    if (fase === 'troca' && numero === 2) return resposta(429, {}, { 'retry-after': '60' });
    return chatOk('ok', folgas[numero]);
  });
  const linhas = [];
  const logOriginal = console.log;
  console.log = (...args) => linhas.push(args.join(' '));
  try {
    await chamadaChat('modelo-folga-troca'); // base: 3, aprende 1000
    await chamadaChat('modelo-folga-troca'); // explora: 2, aprende 7000
    await chamadaChat('modelo-folga-troca'); // explora: 1, aprende 3000
    fase = 'troca';
    // Maior folga (2) toma 429; cai pra segunda maior folga (1), nao pra base.
    assert.strictEqual(await chamadaChat('modelo-folga-troca'), 'ok');
    assert.deepStrictEqual(chamadas.map((c) => c.numero), [3, 2, 1, 2, 1]);
    assert.match(linhas.join('\n'), /usoReal fluxo=teste-brecha entrada=11 saida=7 total=18/);
    assert.ok(!linhas.join('\n').includes('chave-falsa'));
  } finally { console.log = logOriginal; restaurar(); }
});
