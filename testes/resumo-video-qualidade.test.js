// Resumo de video 10min estourou timeout baixando 1080p: resumo
// pede audio MP3/menor qualidade existente, nunca 720p/1080p,
// fallback em qualidade menor crescente. Log sem download_url
// assinada nem telefone.
const test = require('node:test');
const assert = require('node:assert');

const social = require('../apis/midia/social');
const resumoVideo = require('../servicos/resumo-video');
const logChamada = require('../core/log-chamada');
const { registrarErro } = require('../servicos/erros');

test('qualidades do resumo: mp3, 144, 240, 360; nunca 720/1080', () => {
  assert.deepStrictEqual(resumoVideo.QUALIDADES_RESUMO,
    ['mp3', '144p', '240p', '360p']);
  const destino = social.resolverDestinoSocial(
    'https://www.youtube.com/watch?v=abc', 'resumo');
  assert.strictEqual(destino.formatoYouTube, 'resumo');
  const formatos = social.montarTentativasRequisicao(
    destino, 'https://www.youtube.com/watch?v=abc', 'abc')
    .map((t) => t.corpo.format);
  assert.deepStrictEqual(formatos, ['mp3', '144p', '240p', '360p']);
  assert.ok(!formatos.includes('1080p') && !formatos.includes('720p'));
  // Download normal de video segue como era (1080p primeiro).
  const normal = social.resolverDestinoSocial(
    'https://www.youtube.com/watch?v=abc', 'video');
  const formatosNormal = social.montarTentativasRequisicao(
    normal, 'https://www.youtube.com/watch?v=abc', 'abc')
    .map((t) => t.corpo.format);
  assert.strictEqual(formatosNormal[0], '1080p');
});

test('lista de qualidades: resumo pega audio, senao a menor', () => {
  const comAudio = social.extrairItensDeRespostaSocial({
    title: 'x',
    medias: [
      { url: 'https://a/1080', quality: '1080p', type: 'video' },
      { url: 'https://a/360', quality: '360p', type: 'video' },
      { url: 'https://a/audio', quality: 'mp3', type: 'mp3' }
    ]
  }, 'resumo');
  assert.strictEqual(comAudio.itens.length, 1);
  assert.strictEqual(comAudio.itens[0].tipo, 'musica');
  const semAudio = social.extrairItensDeRespostaSocial({
    title: 'x',
    medias: [
      { url: 'https://a/1080', quality: '1080p', type: 'video' },
      { url: 'https://a/720', quality: '720p', type: 'video' },
      { url: 'https://a/240', quality: '240p', type: 'video' }
    ]
  }, 'resumo');
  assert.strictEqual(semAudio.itens.length, 1);
  assert.strictEqual(semAudio.itens[0].url, 'https://a/240');
});

test('log redigido: download_url assinada e telefone fora', () => {
  const bruto = JSON.stringify({
    download_url: 'https://cdn.exemplo/v.mp4?sig=segredo123',
    url: 'https://cdn.exemplo/a.mp3?token=abc',
    tel: '5511999998888'
  });
  const limpo = social.redigirLogMidia(bruto);
  assert.ok(!limpo.includes('segredo123'), limpo);
  assert.ok(!limpo.includes('cdn.exemplo'), limpo);
  assert.ok(!limpo.includes('5511999998888'), limpo);
  assert.match(limpo, /download_url":"\[oculto\]"/);

  // Linha de erro: numero redigido, sem telefone.
  const linhas = [];
  const erroOriginal = console.error;
  console.error = (...args) => linhas.push(args.join(' '));
  try {
    logChamada.comContextoChamada(
      { tipo: 'resumo-video', numero: '5511999998888' },
      () => registrarErro('downloads-processarDownload',
        new Error('timeout baixando https://cdn.exemplo/v?sig=x')));
  } finally {
    console.error = erroOriginal;
  }
  assert.strictEqual(linhas.length, 1);
  assert.ok(!linhas[0].includes('5511999998888'), linhas[0]);
  assert.ok(!linhas[0].includes('cdn.exemplo'), linhas[0]);
  assert.match(linhas[0], /\[numero\]/);
});
