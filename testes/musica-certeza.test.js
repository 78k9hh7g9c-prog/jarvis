// testes/musica-certeza.test.js
// Certeza afinada: duplicatas da mesma musica/artista pedido nao
// derrubam a certeza (caso real Evidencias, 2026-12-24); artistas
// diferentes / titulo generico continua mostrando opcoes.
const test = require('node:test');
const assert = require('node:assert');
const busca = require('../servicos/busca-midia');

test('Evidencias: tres uploads da mesma musica baixa direto, melhor primeiro', () => {
  const d = busca.decidirMusica('evidencias de chitaozinho', [
    { id: 'aaaaaaaaaaa', titulo: 'Chitãozinho & Xororó - Evidências', canal: 'Chitãozinho & Xororó', duracaoSeg: 280, views: 90000000 },
    { id: 'bbbbbbbbbbb', titulo: 'Chitãozinho - Evidências', canal: 'Canal Qualquer', duracaoSeg: 299, views: 5000000 },
    { id: 'ccccccccccc', titulo: 'Chitãozinho - Evidências', canal: 'Outro Canal', duracaoSeg: 297, views: 3000000 }
  ]);
  assert.strictEqual(d.certeza, true);
  assert.strictEqual(d.escolhida.id, 'aaaaaaaaaaa');
});

test('duplicata com canal oficial vence duplicata com mais views', () => {
  const d = busca.decidirMusica('evidencias chitaozinho', [
    { id: 'aaaaaaaaaaa', titulo: 'Chitãozinho - Evidências', canal: 'Reuploads BR', duracaoSeg: 299, views: 99000000 },
    { id: 'bbbbbbbbbbb', titulo: 'Evidências', canal: 'Chitãozinho & Xororó - Topic', duracaoSeg: 285, views: 1000000 }
  ]);
  assert.strictEqual(d.certeza, true);
  assert.strictEqual(d.escolhida.id, 'bbbbbbbbbbb');
});

test('artistas diferentes com titulo generico: opcoes', () => {
  const d = busca.decidirMusica('amor', [
    { id: 'aaaaaaaaaaa', titulo: 'Amor', canal: 'Artista Um', duracaoSeg: 200, views: 1000000 },
    { id: 'bbbbbbbbbbb', titulo: 'Amor', canal: 'Artista Dois', duracaoSeg: 210, views: 900000 },
    { id: 'ccccccccccc', titulo: 'Amor', canal: 'Artista Três', duracaoSeg: 190, views: 800000 }
  ]);
  assert.strictEqual(d.certeza, false);
  assert.strictEqual(d.opcoes.length, 3);
});

test('so titulo, sem artista no pedido, artistas disputando: opcoes', () => {
  const d = busca.decidirMusica('evidencias', [
    { id: 'aaaaaaaaaaa', titulo: 'Chitãozinho & Xororó - Evidências', canal: 'Chitãozinho & Xororó', duracaoSeg: 280, views: 90000000 },
    { id: 'bbbbbbbbbbb', titulo: 'Outro Cantor - Evidências', canal: 'Outro Cantor', duracaoSeg: 290, views: 80000000 }
  ]);
  assert.strictEqual(d.certeza, false);
});

test('duplicatas que nao batem com o pedido nao viram certeza', () => {
  const d = busca.decidirMusica('evidencias chitaozinho', [
    { id: 'aaaaaaaaaaa', titulo: 'Chitãozinho - Fio de Cabelo', canal: 'Chitãozinho & Xororó', duracaoSeg: 200, views: 9000000 },
    { id: 'bbbbbbbbbbb', titulo: 'Chitãozinho - Fio de Cabelo', canal: 'Outro Canal', duracaoSeg: 205, views: 8000000 }
  ]);
  assert.strictEqual(d.certeza, false);
});

test('live competindo nao e duplicata: comportamento atual preservado', () => {
  const d = busca.decidirMusica('evidencias chitaozinho', [
    { id: 'aaaaaaaaaaa', titulo: 'Chitãozinho & Xororó - Evidências (Ao Vivo)', canal: 'Chitãozinho & Xororó', duracaoSeg: 320, views: 90000000 },
    { id: 'bbbbbbbbbbb', titulo: 'Chitãozinho & Xororó - Evidências', canal: 'Chitãozinho & Xororó', duracaoSeg: 280, views: 80000000 }
  ]);
  // Penalidade do live derruba o primeiro; o de estudio vence direto,
  // como antes do ajuste (nunca baixa a versao live sem pedido).
  if (d.certeza) assert.strictEqual(d.escolhida.id, 'bbbbbbbbbbb');
  assert.notStrictEqual(d.escolhida && d.escolhida.id, 'aaaaaaaaaaa');
});
