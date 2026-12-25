// Ordem das tentativas RapidAPI e memoria do formato que funcionou.
// Reproduz producao no Instagram: POST {url} 404, POST {link} 404,
// GET ?url= 200 em /get-post. Fetch mockado, nada sai pra rede.
const test = require('node:test');
const assert = require('node:assert');

process.env.RAPIDAPI_KEY = 'chave-ficticia-de-teste';

const midia = require('../apis/midia/index');

const VARS = [
  'RAPIDAPI_HOST_SOCIAL', 'RAPIDAPI_URL_SOCIAL',
  'RAPIDAPI_HOST_INSTAGRAM', 'RAPIDAPI_URL_INSTAGRAM',
  'RAPIDAPI_HOST_TIKTOK', 'RAPIDAPI_URL_TIKTOK',
  'RAPIDAPI_HOST_YT_VIDEO', 'RAPIDAPI_URL_YT_VIDEO'
];

function preparar() {
  for (const v of VARS) delete process.env[v];
  midia.limparMemoriaFormatos();
}

const RESP_OK = { title: 'teste', medias: [{ url: 'https://cdn.exemplo.com/video.mp4', type: 'video' }] };

// Mock de fetch com comportamento por chamada: handler(url, opcoes, n)
// devolve { status, corpo }.
function mockFetch(handler) {
  const chamadas = [];
  global.fetch = async (url, opcoes) => {
    chamadas.push({ url: String(url), metodo: opcoes.method, corpo: opcoes.body || null });
    const { status, corpo } = handler(String(url), opcoes, chamadas.length);
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => JSON.stringify(corpo),
      json: async () => corpo
    };
  };
  return chamadas;
}

test('Instagram: primeira chamada ja e GET e resolve em 1 tentativa', async () => {
  preparar();
  const chamadas = mockFetch(() => ({ status: 200, corpo: RESP_OK }));
  const r = await midia.consultarMidiaSocial('https://www.instagram.com/reel/ABC123/', 'video');
  assert.strictEqual(r.itens.length, 1);
  assert.strictEqual(chamadas.length, 1);
  assert.strictEqual(chamadas[0].metodo, 'GET');
  assert.ok(chamadas[0].url.includes('/get-post?url='));
});

test('Instagram: GET falhando cai pros POSTs (fallback completo)', async () => {
  preparar();
  const chamadas = mockFetch((url, opcoes) => (
    opcoes.method === 'GET'
      ? { status: 404, corpo: { message: "Endpoint '/get-post' does not exist" } }
      : { status: 200, corpo: RESP_OK }
  ));
  const r = await midia.consultarMidiaSocial('https://www.instagram.com/reel/ABC123/', 'video');
  assert.strictEqual(r.itens.length, 1);
  assert.deepStrictEqual(chamadas.map((c) => c.metodo), ['GET', 'POST']);
  assert.deepStrictEqual(JSON.parse(chamadas[1].corpo), { url: 'https://www.instagram.com/reel/ABC123/' });
});

test('memoria: segunda chamada comeca pelo formato que funcionou', async () => {
  preparar();
  // GET falha, POST {url} funciona: formato lembrado vira post-url
  let chamadas = mockFetch((url, opcoes) => (
    opcoes.method === 'GET'
      ? { status: 404, corpo: { message: 'nao existe' } }
      : { status: 200, corpo: RESP_OK }
  ));
  await midia.consultarMidiaSocial('https://www.instagram.com/reel/ABC123/', 'video');
  assert.deepStrictEqual(chamadas.map((c) => c.metodo), ['GET', 'POST']);

  // Segunda chamada: comeca direto no POST lembrado, 1 tentativa so
  chamadas = mockFetch(() => ({ status: 200, corpo: RESP_OK }));
  await midia.consultarMidiaSocial('https://www.instagram.com/reel/XYZ789/', 'video');
  assert.strictEqual(chamadas.length, 1);
  assert.strictEqual(chamadas[0].metodo, 'POST');
});

test('memoria: formato lembrado falhando volta ao fallback completo', async () => {
  preparar();
  let chamadas = mockFetch((url, opcoes) => (
    opcoes.method === 'GET'
      ? { status: 404, corpo: { message: 'nao existe' } }
      : { status: 200, corpo: RESP_OK }
  ));
  await midia.consultarMidiaSocial('https://www.instagram.com/reel/ABC123/', 'video');

  // Agora POST falha e GET funciona: tenta lembrado, depois os outros
  chamadas = mockFetch((url, opcoes) => (
    opcoes.method === 'POST'
      ? { status: 404, corpo: { message: 'nao existe' } }
      : { status: 200, corpo: RESP_OK }
  ));
  const r = await midia.consultarMidiaSocial('https://www.instagram.com/reel/XYZ789/', 'video');
  assert.strictEqual(r.itens.length, 1);
  // Lembrado (POST) primeiro; falhando, segue a ordem original: GET, POST link
  assert.deepStrictEqual(chamadas.map((c) => c.metodo), ['POST', 'GET']);
});

test('plataforma POST (generica): continua POST primeiro', async () => {
  preparar();
  const chamadas = mockFetch(() => ({ status: 200, corpo: RESP_OK }));
  await midia.consultarMidiaSocial('https://exemplo.com/video/123', 'video');
  assert.strictEqual(chamadas.length, 1);
  assert.strictEqual(chamadas[0].metodo, 'POST');
  assert.deepStrictEqual(JSON.parse(chamadas[0].corpo), { url: 'https://exemplo.com/video/123' });
});

test('memoria isolada por host+caminho: outro host nao herda o formato', async () => {
  preparar();
  // Host A: GET falha, POST funciona -> lembra post-url so pra ele
  process.env.RAPIDAPI_HOST_INSTAGRAM = 'insta-a.exemplo.com';
  process.env.RAPIDAPI_URL_INSTAGRAM = 'https://insta-a.exemplo.com/get-post';
  let chamadas = mockFetch((url, opcoes) => (
    opcoes.method === 'GET'
      ? { status: 404, corpo: { message: 'nao existe' } }
      : { status: 200, corpo: RESP_OK }
  ));
  await midia.consultarMidiaSocial('https://www.instagram.com/reel/ABC123/', 'video');
  assert.deepStrictEqual(chamadas.map((c) => c.metodo), ['GET', 'POST']);

  // Host B, mesmo caminho: continua comecando pelo GET do Instagram
  process.env.RAPIDAPI_HOST_INSTAGRAM = 'insta-b.exemplo.com';
  process.env.RAPIDAPI_URL_INSTAGRAM = 'https://insta-b.exemplo.com/get-post';
  chamadas = mockFetch(() => ({ status: 200, corpo: RESP_OK }));
  await midia.consultarMidiaSocial('https://www.instagram.com/reel/XYZ789/', 'video');
  assert.strictEqual(chamadas.length, 1);
  assert.strictEqual(chamadas[0].metodo, 'GET');
  assert.ok(chamadas[0].url.startsWith('https://insta-b.exemplo.com/get-post?url='));
});
