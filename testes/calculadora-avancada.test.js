// Calculadora nivel faculdade: biblioteca mathjs como segunda camada,
// primeira camada intacta, whitelist de seguranca e detalhado com
// resultado conferido indo pro modelo explicar.
const test = require('node:test');
const assert = require('node:assert');
const calculadora = require('../core/calculadora');
const contrato = require('../core/contrato');

const resp = (t) => {
  const c = calculadora.extrairCalculoDeterministico(t);
  return c ? calculadora.respostaMatematica(c) : null;
};

test('primeira camada intacta: aritmetica, integral polinomial, fracao, equacao simples', () => {
  assert.match(resp('quanto é 17 x 24'), /408/);
  assert.match(resp('integral de x² de 0 a 3'), /dá 9/);
  assert.match(resp('quanto é 20% de 150'), /30/);
  assert.match(resp('resolve x^2-5x+6=0'), /x = 2 ou x = 3/);
  assert.match(resp('x-5x+6=0'), /x = 1,5/);
});

test('derivada simbolica, com produto e em ponto', () => {
  assert.match(resp('derivada de x^3+2x'), /3x² \+ 2/);
  assert.match(resp('derivada de sen(x)*x'), /cos\(x\)x \+ sen\(x\)/);
  assert.match(resp('derivada de x^2 em x = 3'), /f'\(3\) = 6/);
});

test('integral definida numerica e indefinida por regras', () => {
  assert.match(resp('integral de sen(x) de 0 a pi'), /≈ 2/);
  assert.match(resp('integral indefinida de cos(x)'), /sen\(x\) \+ C/);
  assert.match(resp('integral de e^x'), /e\^x \+ C/);
  assert.match(resp('integral de 1/x'), /ln\|x\| \+ C/);
});

test('limite: removivel, infinito lateral e no infinito', () => {
  assert.match(resp('limite de (x^2-1)/(x-1) quando x tende a 1'), /= 2/);
  assert.match(resp('limite de 1/x quando x tende a 0'), /não existe/);
  assert.match(resp('limite de (2x+1)/x quando x tende a infinito'), /= 2/);
});

test('matriz: determinante, inversa, produto e sem inversa', () => {
  assert.match(resp('determinante da matriz [[1,2],[3,4]]'), /= -2/);
  assert.match(resp('inversa da matriz [[1,2],[3,4]]'), /\[\[-2, 1\], \[1,5, -0,5\]\]/);
  assert.match(resp('multiplica a matriz [[1,2],[3,4]] por [[5,6],[7,8]]'), /19, 22/);
  assert.match(resp('inversa da matriz [[1,2],[2,4]]'), /não tem inversa/);
});

test('sistema linear e estatistica', () => {
  assert.match(resp('sistema: 2x + y = 5; x - y = 1'), /x = 2, y = 1/);
  assert.match(resp('média de 2, 4, 6, 8'), /média .* = 5/);
  assert.match(resp('mediana de 1, 3, 9'), /= 3/);
  assert.match(resp('desvio padrão de 2, 4, 6'), /1,632993/);
});

test('trig/log/exp e equacao alem do simples', () => {
  assert.match(resp('quanto é sen(30 graus)'), /0,5/);
  assert.match(resp('quanto é log2(8) + sqrt(144)'), /= 15/);
  assert.match(resp('resolve x^3-6x^2+11x-6=0'), /x = 1 ou x = 2 ou x = 3/);
  assert.match(resp('resolve e^x=5'), /1,609438/);
  assert.match(resp('resolve ln(x)=2'), /7,389056/);
});

test('seguranca: fora da whitelist nao calcula', () => {
  assert.strictEqual(resp('derivada de import("fs")'), null);
  assert.strictEqual(resp('quanto é process.exit(1)'), null);
  assert.strictEqual(resp('derivada de x^2; require("fs")'), null);
});

test('detalhado: modelo explica com resultado conferido; normal e zero token', () => {
  const normal = contrato.classificarContrato('derivada de x^3');
  assert.strictEqual(normal.matematicaDeterministica, true);
  assert.strictEqual(normal.orcamento.maxTokens, 0);
  const detalhado = contrato.classificarContrato('derivada de x^3 passo a passo');
  assert.strictEqual(detalhado.tipo, 'matematica');
  assert.strictEqual(detalhado.matematicaDeterministica, false);
  assert.match(contrato.instrucaoContrato(detalhado), /3x²/);
  assert.match(contrato.instrucaoContrato(detalhado), /sem trocar nenhum numero/);
});

test('prints 18:32: aspas em volta e matriz com colchete faltando calculam no codigo', () => {
  const derivada = contrato.classificarContrato('"derivada de x^3+2x passo a passo"');
  assert.strictEqual(derivada.tipo, 'matematica');
  assert.ok(derivada.conta, 'conta deterministica presente mesmo com aspas');
  assert.strictEqual(derivada.conta.tipoCalculo, 'derivada');
  assert.match(contrato.instrucaoContrato(derivada), /3x²/);
  assert.match(contrato.instrucaoContrato(derivada), /nunca sugira Canva/);

  const matriz = contrato.classificarContrato('"determinante da matriz [[1,21,[3,41]"');
  assert.ok(matriz.conta, 'matriz tolerante presente');
  assert.deepStrictEqual(matriz.conta.matriz, [[1, 21], [3, 41]]);
  assert.strictEqual(matriz.conta.resultado, -22);
  // Ambiguo nao inventa arranjo.
  assert.strictEqual(contrato.classificarContrato('determinante da matriz [[1,2,3,4]]').conta, null);
  assert.strictEqual(contrato.classificarContrato('determinante da matriz [[1,2,3]]').conta, null);
});

test('fibonacci deterministico: termo, primeiros termos e ate N digitos', () => {
  const calc = require('../core/calculadora');
  const resp = (t) => calc.respostaMatematica(calc.extrairCalculoDeterministico(t));
  assert.match(resp('qual o termo 20 de Fibonacci?'), /6765/);
  assert.match(resp('Fibonacci de 100'), /354224848179261915075/);
  assert.match(resp('primeiros 10 termos de Fibonacci'), /0, 1, 1, 2, 3, 5, 8, 13, 21, 34/);
  const digitos = resp('sequencia de Fibonacci ate 3 digitos');
  assert.match(digitos, /233, 377, 610, 987/);
  assert.doesNotMatch(digitos, /1597/);
});
