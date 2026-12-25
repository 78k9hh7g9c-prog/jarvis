// Testes Luares (dona) x lua/luar: node --test core/luares.test.js
const test = require('node:test');
const assert = require('node:assert');

const { classificarLuares } = require('../core/regras/luares');

test('dona clara: vocativo, acao de pessoa e pedido direcionado', () => {
  for (const frase of [
    'Luares, vem cá',
    'oi Luares, tudo bem?',
    'a Luares falou que amanhã tem estudo',
    'a Luares pediu pra avisar vocês',
    'fala pra Luares que eu cheguei',
    'pergunta pra Luares se ela quer',
    'Luares chegou agora',
    'minha dona Luares mandou isso'
  ]) {
    assert.strictEqual(classificarLuares(frase).tipo, 'dona', frase);
  }
});

test('lua clara: fase, ceu, luar e poesia', () => {
  for (const frase of [
    'a lua está cheia hoje',
    'que fase da lua é hoje?',
    'noite de luares, céu limpo',
    'o luar da noite estava lindo',
    'jarves, a lua nasceu cedo hoje',
    'o clarão do luar iluminando a rua'
  ]) {
    assert.strictEqual(classificarLuares(frase).tipo, 'lua', frase);
  }
});

test('ambiguo nao assume que e a dona', () => {
  for (const frase of ['luares', 'vi luares ontem', 'Luares estava linda']) {
    const r = classificarLuares(frase);
    assert.strictEqual(r.tipo, 'ambiguo', frase);
    assert.match(r.notaContexto, /Nao assuma que e a dona/);
  }
});

test('mencao real e citacao da dona decidem; contexto recente so desempata', () => {
  assert.strictEqual(classificarLuares('luares chegou', { mencionouDona: true }).tipo, 'dona');
  assert.strictEqual(classificarLuares('luares, olha isso', { citouDona: true }).tipo, 'dona');
  const comContexto = classificarLuares('luares estava linda', {
    contextoRecente: 'a lua cheia no céu, noite de estrela'
  });
  assert.strictEqual(comContexto.tipo, 'lua');
});

test('sem ocorrencia nao inventa nota', () => {
  const r = classificarLuares('jarves, que horas são?');
  assert.strictEqual(r.temOcorrencia, false);
  assert.strictEqual(r.tipo, 'nenhum');
  assert.strictEqual(r.notaContexto, '');
});
