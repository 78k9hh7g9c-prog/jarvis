// Blindagem de URL/host RapidAPI vindos do .env.
// Reproduz o 404 de producao: Endpoint '//@api//json//videos' does not exist.
// Hosts/URLs aqui sao ficticios; fetch e mockado, nada sai pra rede.
const test = require('node:test');
const assert = require('node:assert');

process.env.RAPIDAPI_KEY = 'chave-ficticia-de-teste';

const midia = require('../apis/midia/index');

const VARS = [
  'RAPIDAPI_HOST_SOCIAL', 'RAPIDAPI_URL_SOCIAL',
  'RAPIDAPI_HOST_INSTAGRAM', 'RAPIDAPI_URL_INSTAGRAM',
  'RAPIDAPI_HOST_TIKTOK', 'RAPIDAPI_URL_TIKTOK',
  'RAPIDAPI_HOST_YT_VIDEO', 'RAPIDAPI_URL_YT_VIDEO',
  'RAPIDAPI_HOST_MP3', 'RAPIDAPI_URL_MP3'
];

function limparEnv() {
  for (const v of VARS) delete process.env[v];
}

// Mock de fetch: registra chamadas e devolve midia valida
function mockFetch(resposta) {
  const chamadas = [];
  global.fetch = async (url, opcoes) => {
    chamadas.push({ url: String(url), opcoes });
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify(resposta),
      json: async () => resposta
    };
  };
  return chamadas;
}

const RESP_SOCIAL = { title: 'teste', medias: [{ url: 'https://cdn.exemplo.com/video.mp4', type: 'video' }] };

test('normalizarUrlRapidApi: colapsa //, tira barra final, aspas e preserva query', () => {
  assert.strictEqual(
    midia.normalizarUrlRapidApi('https://api.exemplo.com//@api//json//videos/', 'padrao'),
    'https://api.exemplo.com/@api/json/videos'
  );
  assert.strictEqual(
    midia.normalizarUrlRapidApi('  "https://api.exemplo.com/dl/?x=1"  ', 'padrao'),
    'https://api.exemplo.com/dl?x=1'
  );
  assert.strictEqual(
    midia.normalizarUrlRapidApi('api.exemplo.com/json', 'padrao'),
    'https://api.exemplo.com/json'
  );
  assert.strictEqual(
    midia.normalizarUrlRapidApi('https://api.exemplo.com/dl/{id}', 'padrao'),
    'https://api.exemplo.com/dl/{id}'
  );
});

test('normalizarUrlRapidApi: invalida ou vazia cai pro padrao', () => {
  assert.strictEqual(midia.normalizarUrlRapidApi('', 'https://padrao.exemplo.com/dl'), 'https://padrao.exemplo.com/dl');
  assert.strictEqual(midia.normalizarUrlRapidApi('nao-e-url', 'https://padrao.exemplo.com/dl'), 'https://padrao.exemplo.com/dl');
  assert.strictEqual(midia.normalizarUrlRapidApi('https://', 'https://padrao.exemplo.com/dl'), 'https://padrao.exemplo.com/dl');
  assert.strictEqual(midia.normalizarUrlRapidApi('ftp://api.exemplo.com/dl', 'https://padrao.exemplo.com/dl'), 'https://padrao.exemplo.com/dl');
});

test('normalizarHostRapidApi: URL inteira colada vira so hostname', () => {
  assert.strictEqual(
    midia.normalizarHostRapidApi('https://api.exemplo.com/algum/caminho?x=1', 'padrao'),
    'api.exemplo.com'
  );
  assert.strictEqual(midia.normalizarHostRapidApi(' "API.Exemplo.com/" ', 'padrao'), 'api.exemplo.com');
  assert.strictEqual(midia.normalizarHostRapidApi('', 'padrao.exemplo.com'), 'padrao.exemplo.com');
  assert.strictEqual(midia.normalizarHostRapidApi('sem-ponto', 'padrao.exemplo.com'), 'padrao.exemplo.com');
});

test('YouTube: env com // chama caminho simples e host so hostname', async () => {
  limparEnv();
  process.env.RAPIDAPI_HOST_YT_VIDEO = 'https://downloader.exemplo.com/qualquer/coisa';
  process.env.RAPIDAPI_URL_YT_VIDEO = 'https://downloader.exemplo.com//@api//json//videos/';
  const chamadas = mockFetch(RESP_SOCIAL);
  const r = await midia.consultarMidiaSocial('https://youtube.com/shorts/ABCDEFGHIJK', 'video');
  assert.strictEqual(r.itens.length, 1);
  assert.strictEqual(chamadas[0].url, 'https://downloader.exemplo.com/@api/json/videos');
  assert.strictEqual(chamadas[0].opcoes.headers['x-rapidapi-host'], 'downloader.exemplo.com');
});

test('YouTube: URL invalida no env cai pro padrao intacto', async () => {
  limparEnv();
  process.env.RAPIDAPI_URL_YT_VIDEO = 'lixo-sem-host';
  const chamadas = mockFetch(RESP_SOCIAL);
  await midia.consultarMidiaSocial('https://www.youtube.com/watch?v=ABCDEFGHIJK', 'video');
  assert.strictEqual(
    chamadas[0].url,
    'https://instagram-tiktok-youtube-downloader.p.rapidapi.com/youtube/download'
  );
  assert.strictEqual(
    chamadas[0].opcoes.headers['x-rapidapi-host'],
    'instagram-tiktok-youtube-downloader.p.rapidapi.com'
  );
});

test('MP3: URL invalida nao quebra em new URL, usa padrao com id', async () => {
  limparEnv();
  process.env.RAPIDAPI_HOST_MP3 = 'https://mp3.exemplo.com/dl';
  process.env.RAPIDAPI_URL_MP3 = '::invalida::';
  const chamadas = mockFetch({ link: 'https://cdn.exemplo.com/audio.mp3', title: 'musica' });
  const r = await midia.consultarMp3YouTube('ABCDEFGHIJK');
  assert.strictEqual(r.tipo, 'musica');
  assert.strictEqual(chamadas[0].url, 'https://youtube-mp36.p.rapidapi.com/dl?id=ABCDEFGHIJK');
  assert.strictEqual(chamadas[0].opcoes.headers['x-rapidapi-host'], 'mp3.exemplo.com');
});

test('TikTok e Instagram: normaliza env e mantem padrao sem env', async () => {
  limparEnv();
  process.env.RAPIDAPI_HOST_TIKTOK = 'tiktok.exemplo.com';
  process.env.RAPIDAPI_URL_TIKTOK = 'https://tiktok.exemplo.com//json/';
  let chamadas = mockFetch(RESP_SOCIAL);
  await midia.consultarMidiaSocial('https://www.tiktok.com/@alguem/video/123', 'video');
  assert.ok(chamadas[0].url.startsWith('https://tiktok.exemplo.com/json?url='));

  limparEnv();
  midia.limparMemoriaFormatos();
  chamadas = mockFetch(RESP_SOCIAL);
  await midia.consultarMidiaSocial('https://www.instagram.com/reel/ABC123/', 'video');
  // /get-post so aceita GET ?url=: primeira chamada ja e GET, sem os 404 de POST
  assert.strictEqual(chamadas.length, 1);
  assert.strictEqual(chamadas[0].opcoes.method, 'GET');
  assert.ok(chamadas[0].url.startsWith(
    'https://instagram-downloader-v2-scraper-reels-igtv-posts-stories.p.rapidapi.com/get-post?url='
  ));
});

test('generico SOCIAL invalido nao derruba o padrao da plataforma', () => {
  limparEnv();
  process.env.RAPIDAPI_HOST_SOCIAL = 'invalido';
  process.env.RAPIDAPI_URL_SOCIAL = 'tambem invalido';
  const destino = midia.resolverDestinoSocial('https://www.tiktok.com/@alguem/video/123', 'video');
  assert.strictEqual(destino.host, 'instagram-tiktok-youtube-downloader.p.rapidapi.com');
  assert.strictEqual(destino.url, 'https://instagram-tiktok-youtube-downloader.p.rapidapi.com/fetch');
  limparEnv();
});
