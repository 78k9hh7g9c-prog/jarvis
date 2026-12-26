// testes/codigo-entendimento.test.js
// Fortalecimento do entendimento de codigo (pedido da Lu apos
// debocharem que o entendimento dele era pouco): instrucao enxuta
// so em pedido de codigo/conceito-codigo, na camada do contrato,
// sem tocar personalidade/menu e sem aumentar orcamento de saida.
const test = require('node:test');
const assert = require('node:assert');
const contrato = require('../core/contrato');

function instrucaoDe(texto) {
  const c = contrato.classificarContrato(texto);
  return { c, instrucao: contrato.instrucaoContrato(c) };
}

test('codigo: funcao soma e corrigir lenght recebem a instrucao forte', () => {
  for (const pedido of [
    'Jarves, faz uma função em JavaScript que soma dois números',
    'Jarves, corrige esse código: const x = [1,2,3]; console.log(x.lenght)'
  ]) {
    const { c, instrucao } = instrucaoDe(pedido);
    assert.strictEqual(c.tipo, 'codigo', pedido);
    assert.strictEqual(c.orcamento.maxTokens, 900, 'saida mantem 900');
    assert.match(instrucao, /confira mentalmente sintaxe, nomes e fluxo/);
    assert.match(instrucao, /executando um caso simples na cabeca/);
    assert.match(instrucao, /bloco ``` \(sem linguagem apos as crases\)/);
    assert.match(instrucao, /nenhum emoji dentro/);
    assert.match(instrucao, /trecho inteiro corrigido/);
    assert.match(instrucao, /1 linha o que mudou e por que/);
  }
});

test('codigo: erro logico entra na correcao, nao so sintaxe', () => {
  const { c, instrucao } = instrucaoDe(
    'Jarves, corrige esse código: function maior(a, b) { return a < b ? a : b; }');
  assert.strictEqual(c.tipo, 'codigo');
  assert.match(instrucao, /erro logico inclusive, nao so sintaxe/);
  // Trecho insuficiente: admitir e pedir o resto, sem chutar.
  assert.match(instrucao, /admita e peca o resto \(erro completo\/contexto\), sem chutar/);
});

test('codigo: API inventada nao se afirma; fonte oficial do assunto anexada', () => {
  const { c, instrucao } = instrucaoDe(
    'Jarves, faz um código usando a API enviarMensagemMagica do Baileys');
  assert.strictEqual(c.tipo, 'codigo');
  assert.match(instrucao, /Nao invente API, funcao ou pacote/);
  assert.match(instrucao, /nome exato so com base na fonte oficial do assunto/);
  assert.match(instrucao, /sem base, diga que nao confirmou/);
  // A pasta de tecnologia ja confere a fonte oficial (npm/GitHub/docs).
  assert.ok(c.fonteOficial, 'fonte oficial anexada ao contrato');
  assert.strictEqual(c.fonteOficial.assunto, 'tecnologia');
  assert.ok(c.fonteOficial.precisao.naoAfirmarSemBase.includes('nome de funcao/metodo'));
});

test('conceito-codigo: promise explica com exemplo que roda, sem inventar API', () => {
  const { c, instrucao } = instrucaoDe('Jarves, explica o que é uma promise em JavaScript');
  assert.strictEqual(c.tipo, 'conceito');
  assert.strictEqual(c.formato, 'codigo');
  assert.strictEqual(c.exigeFonte, false, 'conceito estavel nao vira factual');
  assert.match(instrucao, /Exemplo curto em bloco ``` que roda de verdade/);
  assert.match(instrucao, /confira sintaxe e nomes mentalmente/);
  assert.match(instrucao, /nenhum emoji dentro do codigo/);
  assert.match(instrucao, /nao invente API ou pacote sem base oficial/);
});

test('codigo: instrucao enxuta e so onde deve; orcamentos intactos', () => {
  const { instrucao } = instrucaoDe('Jarves, faz uma função em JavaScript que soma dois números');
  // Instrucao de codigo + scaffold de raciocinio geral (~285 chars):
  // ~230 tokens de entrada (estimativa grosseira: 4 chars/token).
  assert.ok(instrucao.length <= 950, 'instrucao enxuta: ' + instrucao.length + ' chars');
  assert.ok(instrucao.length / 4 <= 240, 'dentro de ~240 tokens estimados');
  // Fora de codigo, a instrucao forte nao vaza (consumo so no pedido).
  for (const pedido of ['Jarves, oi', 'Jarves, o que você acha disso?',
    'Jarves, explica detalhado fotossíntese', 'Jarves, quem foi Marie Curie?']) {
    assert.doesNotMatch(contrato.instrucaoContrato(contrato.classificarContrato(pedido)),
      /trecho inteiro corrigido|Nao invente API/, pedido);
  }
  assert.strictEqual(contrato.ORCAMENTOS.codigo.maxTokens, 900);
  assert.strictEqual(contrato.ORCAMENTOS['codigo-detalhado'].maxTokens, 1400);
});
