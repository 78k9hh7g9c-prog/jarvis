// TikTok pela API ja assinada (instagram-tiktok-youtube-downloader).
// Reproduz producao 2026-12-24: env com /Tik/json e depois o padrao
// antigo /json, os dois 404 "Endpoint does not exist". O padrao agora
// e GET /fetch?url= dessa API. Fetch mockado, nada sai pra rede.
const test = require('node:test');
const assert = require('node:assert');

process.env.RAPIDAPI_KEY = 'chave-ficticia-de-teste';

const midia = require('../apis/midia/index');

const VARS = [
  'RAPIDAPI_HOST_SOCIAL', 'RAPIDAPI_URL_SOCIAL',
  'RAPIDAPI_HOST_TIKTOK', 'RAPIDAPI_URL_TIKTOK'
];
const HOST_PADRAO = 'instagram-tiktok-youtube-downloader.p.rapidapi.com';
const LINK = 'https://vt.tiktok.com/ABC123/';

function preparar() {
  for (const v of VARS) delete process.env[v];
  midia.limparMemoriaFormatos();
}

// Mock de fetch: handler(url, opcoes, n) devolve { status, corpo }
function mockFetch(handler) {
  const chamadas = [];
  global.fetch = async (url, opcoes) => {
    chamadas.push({ url: String(url), metodo: opcoes.method, host: opcoes.headers['x-rapidapi-host'] });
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

const RESP_VIDEO = {
  ok: true,
  type: 'video',
  caption: 'video do tiktok',
  download_url: 'https://cdn.exemplo.com/video.mp4',
  music_url: 'https://cdn.exemplo.com/som.mp3'
};

test('padrao: chama /fetch uma vez, GET, host da API assinada', async () => {
  preparar();
  const chamadas = mockFetch(() => ({ status: 200, corpo: RESP_VIDEO }));
  const r = await midia.consultarMidiaSocial(LINK, 'video');
  assert.strictEqual(chamadas.length, 1);
  assert.strictEqual(chamadas[0].metodo, 'GET');
  assert.strictEqual(chamadas[0].host, HOST_PADRAO);
  assert.strictEqual(
    chamadas[0].url,
    'https://' + HOST_PADRAO + '/fetch?url=' + encodeURIComponent(LINK)
  );
  assert.strictEqual(r.tipo, 'video');
  assert.strictEqual(r.itens.length, 1);
  assert.strictEqual(r.itens[0].url, 'https://cdn.exemplo.com/video.mp4');
});

test('env quebrado 404 does-not-exist: cai pro padrao /fetch', async () => {
  preparar();
  process.env.RAPIDAPI_HOST_TIKTOK = 'tiktok.exemplo.com';
  process.env.RAPIDAPI_URL_TIKTOK = 'https://tiktok.exemplo.com/Tik/json';
  const chamadas = mockFetch((url) => (
    url.includes('/fetch')
      ? { status: 200, corpo: RESP_VIDEO }
      : { status: 404, corpo: { message: "Endpoint '/Tik/json' does not exist" } }
  ));
  const r = await midia.consultarMidiaSocial(LINK, 'video');
  assert.strictEqual(r.itens[0].url, 'https://cdn.exemplo.com/video.mp4');
  const ultima = chamadas[chamadas.length - 1];
  assert.strictEqual(ultima.metodo, 'GET');
  assert.strictEqual(ultima.host, HOST_PADRAO);
  assert.ok(ultima.url.startsWith('https://' + HOST_PADRAO + '/fetch?url='));
});

test('par do env desencontrado: nem chama o env, vai direto pro padrao', async () => {
  preparar();
  process.env.RAPIDAPI_HOST_TIKTOK = 'uma-api.exemplo.com';
  process.env.RAPIDAPI_URL_TIKTOK = 'https://outra-api.exemplo.com/Tik/json';
  const chamadas = mockFetch(() => ({ status: 200, corpo: RESP_VIDEO }));
  const r = await midia.consultarMidiaSocial(LINK, 'video');
  assert.strictEqual(r.itens.length, 1);
  assert.strictEqual(chamadas.length, 1);
  assert.strictEqual(chamadas[0].host, HOST_PADRAO);
  assert.ok(chamadas[0].url.includes('/fetch?url='));
});

test('preferencia musica: devolve o som, nao o video', async () => {
  preparar();
  let chamadas = mockFetch(() => ({ status: 200, corpo: RESP_VIDEO }));
  let r = await midia.consultarMidiaSocial(LINK, 'musica');
  assert.strictEqual(r.tipo, 'musica');
  assert.strictEqual(r.itens.length, 1);
  assert.strictEqual(r.itens[0].url, 'https://cdn.exemplo.com/som.mp3');

  // Variante com music.download_url aninhado
  preparar();
  chamadas = mockFetch(() => ({
    status: 200,
    corpo: {
      ok: true,
      type: 'video',
      caption: 'outro',
      download_url: 'https://cdn.exemplo.com/video2.mp4',
      music: { download_url: 'https://cdn.exemplo.com/som2.mp3' }
    }
  }));
  r = await midia.consultarMidiaSocial(LINK, 'musica');
  assert.strictEqual(r.itens[0].tipo, 'musica');
  assert.strictEqual(r.itens[0].url, 'https://cdn.exemplo.com/som2.mp3');
  assert.strictEqual(chamadas.length, 1);
});

test('ok:false com detail: erro honesto com o detalhe, 1 chamada', async () => {
  preparar();
  const chamadas = mockFetch(() => ({
    status: 200,
    corpo: { ok: false, detail: 'video privado ou removido' }
  }));
  await assert.rejects(
    () => midia.consultarMidiaSocial(LINK, 'video'),
    /video privado ou removido/
  );
  assert.strictEqual(chamadas.length, 1);
});

test('album de fotos: items[] vira album com todos os itens', async () => {
  preparar();
  const chamadas = mockFetch(() => ({
    status: 200,
    corpo: {
      ok: true,
      type: 'album',
      caption: 'post de fotos',
      items: [
        { type: 'image', download_url: 'https://cdn.exemplo.com/foto1.jpg' },
        { type: 'image', download_url: 'https://cdn.exemplo.com/foto2.jpg' },
        { type: 'video', download_url: 'https://cdn.exemplo.com/clip.mp4' }
      ]
    }
  }));
  const r = await midia.consultarMidiaSocial(LINK, 'video');
  assert.strictEqual(chamadas.length, 1);
  assert.strictEqual(r.tipo, 'album');
  assert.strictEqual(r.itens.length, 3);
  assert.deepStrictEqual(
    r.itens.map((i) => i.tipo),
    ['image', 'image', 'video']
  );
});
