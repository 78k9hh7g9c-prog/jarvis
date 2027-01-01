// Print Lu 2027-01-01: reel do Instagram (link com query), ela
// escolheu "Musica" e ele respondeu que nao conseguiu baixar.
// Causa: o "/reel/" dentro da URL contava como sinal de video no
// texto "baixa musica <link>", junto com "musica" virava ambiguo,
// processarDownload devolvia precisaEscolha (sem erro) e o fluxo
// caia no "Confere o link" generico. URL nao e intencao.
const test = require('node:test');
const assert = require('node:assert');

process.env.RAPIDAPI_KEY = 'chave-ficticia-de-teste';
for (const v of ['RAPIDAPI_HOST_INSTAGRAM', 'RAPIDAPI_URL_INSTAGRAM',
  'RAPIDAPI_HOST_SOCIAL', 'RAPIDAPI_URL_SOCIAL']) delete process.env[v];

const busca = require('../servicos/busca-midia');
const midia = require('../apis/midia/index');

const REEL = 'https://www.instagram.com/reel/ABC123/?jplx=xyz==';

test('reel com query + musica escolhida: tipo musica, nao ambiguo', () => {
  assert.strictEqual(busca.decidirTipo('baixa musica ' + REEL, REEL), 'musica');
  assert.strictEqual(busca.decidirTipo('baixa video ' + REEL, REEL), 'video');
  assert.strictEqual(busca.decidirTipo('baixa isso ' + REEL, REEL), 'video');
  // Palavra dentro da URL nunca e sinal: nem reel, nem musica/mp3.
  assert.strictEqual(busca.ehVideo('baixa isso ' + REEL), false);
  assert.strictEqual(busca.ehMusica('baixa https://exemplo.com/musica/abc'), false);
  // Sinal fora da URL continua valendo, inclusive ambiguo de verdade.
  assert.strictEqual(busca.decidirTipo('baixa a musica e o video ' + REEL, REEL), 'ambiguo');
});

test('Instagram: API principal falhando cai pra tudo-em-um /fetch', async () => {
  midia.limparMemoriaFormatos();
  const chamadas = [];
  global.fetch = async (url, opcoes) => {
    chamadas.push({ url: String(url), metodo: opcoes.method });
    const ehFetch = String(url).includes('instagram-tiktok-youtube-downloader');
    const corpo = ehFetch
      ? { title: 'reel', music_url: 'https://cdn.exemplo.com/som.mp3',
          medias: [{ url: 'https://cdn.exemplo.com/video.mp4', type: 'video' }] }
      : { message: 'falhou' };
    return { ok: ehFetch, status: ehFetch ? 200 : 500,
      text: async () => JSON.stringify(corpo) };
  };
  const r = await midia.consultarMidiaSocial(REEL, 'musica');
  assert.strictEqual(r.itens.length, 1);
  assert.strictEqual(r.itens[0].tipo, 'musica');
  const ultima = chamadas[chamadas.length - 1];
  assert.ok(ultima.url.includes('/fetch?url='));
  // Query de rastreamento nao vai pra API: link canonico sem jplx.
  assert.ok(!decodeURIComponent(ultima.url).includes('jplx'));
  assert.ok(decodeURIComponent(ultima.url).includes('/reel/ABC123/'));
});

test('erro honesto por causa, sem culpar o link', () => {
  const downloads = require('../servicos/downloads');
  const e429 = new Error('API social retornou HTTP 429'); e429.statusHttp = 429;
  assert.strictEqual(downloads.erroHonestoDownload(e429).motivo, 'cota');
  assert.ok(!/confere o link/i.test(downloads.erroHonestoDownload(e429).erro));
  assert.strictEqual(downloads.erroHonestoDownload(
    new Error('Nenhuma midia encontrada na resposta da API social.')).motivo, 'sem-midia');
  assert.strictEqual(downloads.erroHonestoDownload(
    new Error('API social retornou HTTP 503')).motivo, 'api');
});
