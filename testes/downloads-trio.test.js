// Item 4 das duplicacoes: trio de decisao de download (extrairLink,
// ehMusica/ehVideo, decidirTipo) num lugar so, em
// servicos/busca-midia.js; downloads.js importa com gate explicito.
// Matriz de caracterizacao dos dois lados: comportamento preservado,
// divergencias acidentais unificadas pelo lado certo (marcadas).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const busca = require('../servicos/busca-midia');
const downloads = require('../servicos/downloads');

const YT = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const SHORTS = 'https://www.youtube.com/shorts/dQw4w9WgXcQ';

test('trio mora em busca-midia: downloads reexporta a mesma funcao', () => {
  assert.strictEqual(downloads.ehMusica, busca.ehMusica);
  assert.strictEqual(downloads.ehVideo, busca.ehVideo);
  assert.strictEqual(downloads.decidirTipo, busca.decidirTipo);
  assert.strictEqual(downloads.temPedidoBaixar, busca.temPedidoBaixar);
  assert.strictEqual(busca.decidirTipoPorTexto, busca.decidirTipo); // nome antigo, mesma funcao
  // Estrutura: nenhuma definicao local do trio fora de busca-midia.
  const raiz = path.join(__dirname, '..');
  for (const rel of ['servicos/downloads.js', 'core/fluxos/downloads.js', 'core/fluxos/conversa.js']) {
    const fonte = fs.readFileSync(path.join(raiz, rel), 'utf8');
    assert.ok(!/function (ehMusica|ehVideo|decidirTipo|acharLink|temPedidoBaixar)\b/.test(fonte), rel);
  }
});

test('extrairLink puro: texto primeiro, citado depois, sem exigir pedido', () => {
  assert.strictEqual(busca.extrairLink('olha esse ' + YT), YT);
  assert.strictEqual(busca.extrairLink('poderia falar sobre?', { textoCitado: 've ' + YT }), YT);
  assert.strictEqual(busca.extrairLink('baixa ' + YT, { textoCitado: 'https://youtu.be/abcdefghijk' }), YT);
  assert.strictEqual(busca.extrairLink('sem link nenhum'), '');
  assert.strictEqual(busca.extrairLink('baixa (https://exemplo.com/a).'), 'https://exemplo.com/a');
  // Unificado: fechamento de chave/aspas nao gruda no link (antes
  // downloads mantinha o } e busca cortava).
  assert.strictEqual(busca.extrairLink('baixa https://exemplo.com/a}b'), 'https://exemplo.com/a');
  assert.strictEqual(busca.extrairLink('baixa "https://exemplo.com/a"'), 'https://exemplo.com/a');
});

test('extrairLink do download: gate explicito preservado', () => {
  assert.strictEqual(downloads.extrairLink(YT, ''), YT); // so-link e pedido
  assert.strictEqual(downloads.extrairLink('olha esse ' + YT, ''), ''); // sem "baixa", nao extrai
  assert.strictEqual(downloads.extrairLink('baixa isso', 've ' + YT), YT); // citada apoia
  assert.strictEqual(downloads.extrairLink('manda o mp3 disso', YT), ''); // gate e so verbo de baixar
  assert.strictEqual(downloads.extrairLink('', YT), ''); // citado sozinho nao baixa
  assert.strictEqual(downloads.ehPedidoDownload('olha esse ' + YT, ''), false);
  assert.strictEqual(downloads.ehPedidoDownload('baixa isso', YT), true);
  assert.strictEqual(downloads.ehPedidoDownload(YT, ''), true);
});

test('ehMusica/ehVideo: sinais dos dois lados juntos', () => {
  for (const frase of ['baixa a música', 'baixa a musica', 'em mp3', 'só o áudio', 'so o som', 'baixa o som disso']) {
    assert.strictEqual(busca.ehMusica(frase), true, frase);
  }
  for (const frase of ['baixa o vídeo', 'baixa o video', 'em mp4', 'o clipe', 'o reel', 'os shorts']) {
    assert.strictEqual(busca.ehVideo(frase), true, frase);
  }
  assert.strictEqual(busca.ehVideo('baixa isso', SHORTS), true); // Shorts e video pelo link
  assert.strictEqual(busca.ehMusica('que música boa'), true); // sinal solto nao e gatilho: quem gate e o pedido
  assert.strictEqual(downloads.ehPedidoMusicaPorNome('musica Evidências'), false); // sem baixa/manda nao dispara
});

test('decidirTipo: mesma decisao nos dois caminhos', () => {
  const casos = [
    ['baixa a musica disso', YT, 'musica'],
    ['baixa em mp3', YT, 'musica'],
    ['baixa so o som', YT, 'musica'],
    // Unificado: "som" solto e audio (antes downloads perguntava
    // formato e busca dizia musica pro mesmo pedido).
    ['baixa o som disso', YT, 'musica'],
    ['baixa o video disso', YT, 'video'],
    ['baixa isso', SHORTS, 'video'], // Shorts nao pergunta formato
    ['baixa a musica', SHORTS, 'ambiguo'], // sinal duplo continua ambiguo
    ['baixa a musica e o video', YT, 'ambiguo'],
    ['baixa isso', YT, 'ambiguo'], // YouTube sem sinal pergunta
    ['baixa isso', 'https://youtu.be/dQw4w9WgXcQ', 'ambiguo'],
    // Unificado: "youtube" no caminho sem ID de video nao pergunta
    // formato (antes busca dizia ambiguo por substring).
    ['baixa isso', 'https://exemplo.com/youtube-pagina', 'video'],
    ['baixa isso', 'https://www.youtube.com/playlist?list=PLabc', 'video'],
    ['baixa isso', 'https://www.tiktok.com/@pessoa/video/123', 'video'],
    ['baixa isso', 'https://www.instagram.com/reel/abc', 'video'],
    ['baixa a música Evidências', '', 'musica'], // caminho por nome
    ['baixa o mp3 disso', '', 'musica'],
    ['baixa isso', '', 'video'],
  ];
  for (const [texto, link, esperado] of casos) {
    assert.strictEqual(busca.decidirTipo(texto, link), esperado, texto + ' | ' + link);
    assert.strictEqual(downloads.decidirTipo(texto, link), esperado, texto + ' | ' + link);
    assert.strictEqual(busca.decidirTipoPorTexto(texto, link), esperado, texto + ' | ' + link);
  }
});
