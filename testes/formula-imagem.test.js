// testes/formula-imagem.test.js
// Formula complicada vira PNG desenhado (MathJax SVG + resvg);
// simples fica no texto; falha de render cai no texto legivel.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DONA_NUMERO = '5511999990002'; // ficticio
process.env.DONA_NOME = 'Luares';
process.env.JARVES_MEMORIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-formula-'));
const formula = require('../servicos/formula-imagem');
const { extrairCalculoDeterministico } = require('../core/calculadora');

function ehPngValido(r) {
  assert.ok(r, 'renderizou');
  assert.ok(Buffer.isBuffer(r.png));
  assert.deepStrictEqual([...r.png.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(r.largura >= 440 && r.largura <= 1280, 'largura legivel: ' + r.largura);
  assert.ok(r.altura >= 120, 'altura: ' + r.altura);
  // Dimensoes do cabecalho PNG batem com o declarado.
  assert.strictEqual(r.png.readUInt32BE(16), r.largura);
  assert.strictEqual(r.png.readUInt32BE(20), r.altura);
}

test('renderiza integral, Bhaskara, limite e matriz em PNG valido', () => {
  for (const latex of [
    String.raw`\int_0^{\pi} \sin(x)\,dx = 2`,
    String.raw`x = \frac{-b \pm \sqrt{b^2-4ac}}{2a}`,
    String.raw`\lim_{x \to 1} \frac{x^2-1}{x-1} = 2`,
    String.raw`\begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix}`,
    String.raw`\frac{d}{dx}\left(x^3+2x\right) = 3x^2+2`
  ]) ehPngValido(formula.renderizarFormula(latex));
});

test('formula invalida ou perigosa nao renderiza (cai no texto)', () => {
  assert.strictEqual(formula.renderizarFormula(String.raw`\frac{1}{`), null);
  assert.strictEqual(formula.renderizarFormula(String.raw`\input{/etc/passwd}`), null);
  assert.strictEqual(formula.renderizarFormula(''), null);
});

test('extrai so formula complexa; simples fica no texto', () => {
  const r = formula.extrairFormulasComplexas(
    'A integral fica assim:\n\n$$\\int_0^{\\pi} \\sin(x)\\,dx = 2$$\n\nPronto.');
  assert.strictEqual(r.formulas.length, 1);
  assert.ok(!r.texto.includes('\\int'), 'formula saiu do texto: ' + r.texto);
  assert.ok(r.texto.includes('A integral fica assim:'));
  assert.ok(r.texto.includes('Pronto.'));

  const simples = formula.extrairFormulasComplexas('E = $mc^2$ e 17 × 24 = 408.');
  assert.strictEqual(simples.formulas.length, 0);
  assert.strictEqual(simples.texto, 'E = $mc^2$ e 17 × 24 = 408.');
  assert.strictEqual(formula.ehFormulaComplexa('E = mc^2'), false);
  assert.strictEqual(formula.ehFormulaComplexa(String.raw`\frac{a}{b}`), true);
});

test('calculadora: formula desenhada do calculo conferido', () => {
  const casos = [
    ['integral de sen(x) de 0 a pi', /\\int/],
    ['integral de x^2 de 0 a 3', /\\int.*= 9/],
    ['derivada de x^3+2x', /f'\(x\)/],
    ['determinante da matriz [[1,2],[3,4]]', /\\det.*pmatrix/],
    ['x^2-5x+6=0', /x = 3.*x = 2|x = 2.*x = 3/],
    ['sistema: 2x+y=5; x-y=1', /begin\{cases\}/]
  ];
  for (const [pedido, esperado] of casos) {
    const calculo = extrairCalculoDeterministico(pedido);
    assert.ok(calculo, pedido);
    const latex = formula.formulaDoCalculo(calculo);
    assert.match(latex, esperado, pedido + ' -> ' + latex);
    ehPngValido(formula.renderizarFormula(latex));
  }
});

test('conta simples nao gera imagem', () => {
  for (const pedido of ['17 x 24', 'quanto e 20% de 150']) {
    const calculo = extrairCalculoDeterministico(pedido);
    assert.strictEqual(formula.formulaDoCalculo(calculo), '', pedido);
  }
});

test('ponta a ponta: integral no PV manda texto + imagem; conta simples so texto', async () => {
  const orquestrador = require('../core/orquestrador');
  async function pedir(texto) {
    const enviadas = [];
    const sock = {
      user: { id: '5511999990000@s.whatsapp.net' },
      sendMessage: async (jid, conteudo) => { enviadas.push(conteudo); return {}; },
      groupMetadata: async () => ({ participants: [] })
    };
    const dados = {
      chatId: '5511999990001@s.whatsapp.net',
      remetente: '5511999990001@s.whatsapp.net',
      nomeRemetente: 'Pessoa', pessoas: [], mencionados: [],
      texto, textoCitado: '', ehGrupo: false, foiChamado: true,
      messageId: 'm' + Math.random()
    };
    const msg = { key: { remoteJid: dados.chatId, id: 'm1', fromMe: false },
      message: { conversation: texto } };
    await orquestrador.orquestrar(sock, dados, msg);
    return enviadas;
  }
  const integral = await pedir('integral de sen(x) de 0 a pi');
  assert.ok(integral.some((e) => e.text && e.text.includes('∫')), 'texto da integral');
  const imagem = integral.find((e) => e.image);
  assert.ok(imagem, 'imagem da formula enviada');
  assert.strictEqual(imagem.mimetype, 'image/png');
  ehPngValido({ png: imagem.image, largura: imagem.image.readUInt32BE(16),
    altura: imagem.image.readUInt32BE(20) });

  const simples = await pedir('17 x 24');
  assert.ok(simples.some((e) => e.text && e.text.includes('408')));
  assert.ok(!simples.some((e) => e.image), 'conta simples sem imagem');
});
