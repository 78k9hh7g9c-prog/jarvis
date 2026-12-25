// testes/busca-parametro.test.js
// Parametro da busca /youtube/search: o log ao vivo (2026-12-24 04:08)
// provou que a API exige query+page juntos (sem page = 422). Ele tenta
// query+page primeiro, variantes so como reserva em 400/422, lembra a
// que funcionou e loga o trecho do erro. Fetch mockado, zero credito.
const test = require('node:test');
const assert = require('node:assert');

process.env.RAPIDAPI_KEY = 'chave-teste';
delete process.env.RAPIDAPI_HOST_SEARCH;
delete process.env.RAPIDAPI_URL_SEARCH;

const { buscarYoutubePorNome, limparMemoriaBusca } = require('../apis/midia/index');

function resp(status, corpo) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => corpo,
    text: async () => (typeof corpo === 'string' ? corpo : JSON.stringify(corpo))
  };
}

const RESULTADO = {
  results: [{ videoId: 'aaaaaaaaaaa', title: 'Evidências', channelTitle: 'Chitãozinho & Xororó - Topic', duration: '4:45', viewCount: 1000 }]
};

test('422 nas primeiras variantes, sucesso numa seguinte, e lembra o parametro', async () => {
  limparMemoriaBusca();
  const chamadas = [];
  const original = global.fetch;
  global.fetch = async (url) => {
    const u = new URL(String(url));
    chamadas.push([...u.searchParams.keys()].join('+'));
    if (u.searchParams.has('search')) return resp(200, RESULTADO);
    return resp(422, { detail: 'search parameter is required' });
  };
  try {
    const { resultados } = await buscarYoutubePorNome('evidencias chitaozinho');
    assert.strictEqual(resultados.length, 1);
    assert.strictEqual(resultados[0].id, 'aaaaaaaaaaa');
    assert.deepStrictEqual(chamadas, ['query+page', 'query', 'q', 'search']);
    // Segunda busca comeca pelo parametro lembrado: uma chamada so.
    chamadas.length = 0;
    await buscarYoutubePorNome('outra musica');
    assert.deepStrictEqual(chamadas, ['search']);
  } finally {
    global.fetch = original;
  }
});

test('todas as variantes 422: erro honesto, tentativas limitadas e log com o trecho', async () => {
  limparMemoriaBusca();
  const chamadas = [];
  const logs = [];
  const logOriginal = console.log;
  const original = global.fetch;
  console.log = (...args) => logs.push(args.join(' '));
  global.fetch = async (url) => {
    const u = new URL(String(url));
    chamadas.push([...u.searchParams.keys()].join('+'));
    return resp(422, { detail: 'missing required parameter: keyword' });
  };
  try {
    await assert.rejects(() => buscarYoutubePorNome('amor'), /HTTP 422/);
    assert.strictEqual(chamadas.length, 12); // query+page + 10 variantes + search+page
    assert.strictEqual(chamadas[0], 'query+page'); // o certo vai primeiro
    assert.ok(logs.some((l) => l.includes('parametro=query+page ') && l.includes('missing required parameter')));
    assert.ok(!logs.some((l) => l.includes('chave-teste')));
  } finally {
    global.fetch = original;
    console.log = logOriginal;
  }
});

test('erro que nao e de parametro (403) para na primeira tentativa', async () => {
  limparMemoriaBusca();
  let chamadas = 0;
  const original = global.fetch;
  global.fetch = async () => { chamadas++; return resp(403, { message: 'not subscribed' }); };
  try {
    await assert.rejects(() => buscarYoutubePorNome('amor'), /HTTP 403/);
    assert.strictEqual(chamadas, 1);
  } finally {
    global.fetch = original;
  }
});

test('primeira tentativa ja e query+page e resolve em 1 chamada, sem MP3', async () => {
  limparMemoriaBusca();
  const caminhos = [];
  const chamadas = [];
  const original = global.fetch;
  global.fetch = async (url) => {
    const u = new URL(String(url));
    caminhos.push(u.pathname);
    chamadas.push([...u.searchParams.keys()].join('+') + '=' + u.searchParams.get('page'));
    // Igual a API real: sem page da 422, com query+page da 200.
    if (!(u.searchParams.has('query') && u.searchParams.has('page'))) {
      return resp(422, [{ type: 'missing', loc: ['query', 'page'], msg: 'Field required' }]);
    }
    return resp(200, RESULTADO);
  };
  try {
    const { resultados } = await buscarYoutubePorNome('evidencias');
    assert.strictEqual(resultados.length, 1);
    assert.deepStrictEqual(chamadas, ['query+page=1']); // 1 chamada so
    assert.deepStrictEqual(caminhos, ['/youtube/search']); // nenhum /dl aqui
  } finally {
    global.fetch = original;
  }
});
