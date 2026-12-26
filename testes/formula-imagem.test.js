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
  // Foto da formula sempre quadrada 1:1 (pedido da Lu, print 19:13:
  // em 2:1 a previa do WhatsApp ainda zoomava e cortava as bordas).
  assert.strictEqual(r.largura, 1080, 'largura 1:1: ' + r.largura);
  assert.strictEqual(r.altura, 1080, 'altura 1:1: ' + r.altura);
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

test('formula longa quebra em linhas e cabe no 1:1 (caso ao vivo 18:27)', () => {
  // Integral em passos saiu 1280x131 (9,8:1) e a previa cortou/zoomou;
  // agora quebra nos sinais de igual e sai quadrada, fonte grande.
  const passos = formula.renderizarFormula(
    String.raw`\int_0^{\pi} \sin x\,dx = \left[-\cos x\right]_0^{\pi} = -\cos(\pi)+\cos(0) = -(-1)+1 = 2`);
  ehPngValido(passos);

  // Longa sem sinal de igual quebra no + / - de fora.
  ehPngValido(formula.renderizarFormula(
    String.raw`\sqrt{x^2+3x+7} + \frac{2x-1}{x+4} - \sin(2x) + \cos(3x) - \ln(x^2+1) + e^{2x}`));

  // Derivada da calculadora (f(x) = ... => f'(x) = ...) tambem cabe.
  ehPngValido(formula.renderizarFormula(
    String.raw`f(x) = x^3+2x \;\Rightarrow\; f'(x) = 3x^2+2`));

  // Moderadamente larga fica numa linha so (Bhaskara inteira no 1:1).
  ehPngValido(formula.renderizarFormula(
    String.raw`x = \frac{-b \pm \sqrt{b^2-4ac}}{2a}`));

  // Print 19:13: matriz do determinante inteira no quadrado, sem a
  // previa cortar as bordas; formula alta/pequena tambem sai 1:1.
  ehPngValido(formula.renderizarFormula(
    String.raw`\det \begin{pmatrix} 1 & 21 \\ 3 & 41 \end{pmatrix} = -22`));
  ehPngValido(formula.renderizarFormula(String.raw`\frac{1}{2}`));
  ehPngValido(formula.renderizarFormula(
    String.raw`\begin{cases} x = 2 \\ y = 1 \end{cases}`));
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

test('print 21:19: subset/seta/variavel trivial nao vira foto', () => {
  // Explicacao de foto de matematica com "Explica": texto ok, mas
  // sairam 3 imagens triviais. Simbolo com Unicode bom fica no texto.
  const texto = [
    'Sejam $$U \\subset M$$ e $$V \\subset N$$ abertos, com',
    '$$F : M \\to N$$ diferenciavel. Entao F leva U em V.'
  ].join('\n');
  const r = formula.extrairFormulasComplexas(texto);
  assert.strictEqual(r.formulas.length, 0);
  assert.strictEqual(r.texto, texto);
  for (const simples of [
    String.raw`U \subset M`, String.raw`V \subset N`,
    String.raw`F : M \to N`, String.raw`x \in \mathbb{R}`,
    String.raw`\alpha + \beta = \gamma`, String.raw`a \leq b`,
    String.raw`\sin^2 x + \cos^2 x = 1`, String.raw`e^{i\pi} + 1 = 0`,
    String.raw`\forall \epsilon > 0`, String.raw`A \cup B \cap C`
  ]) {
    assert.strictEqual(formula.ehFormulaComplexa(simples), false, simples);
  }
  // Complicada de verdade continua desenhando.
  for (const complexa of [
    String.raw`\frac{-b \pm \sqrt{b^2-4ac}}{2a}`,
    String.raw`\sqrt{x^2+1}`,
    String.raw`\int_0^{\pi} \sin(x)\,dx`,
    String.raw`\sum_{k=1}^{n} k^2`,
    String.raw`\lim_{x \to 1} \frac{x^2-1}{x-1}`,
    String.raw`\begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix}`,
    String.raw`\binom{n}{k}`
  ]) {
    assert.strictEqual(formula.ehFormulaComplexa(complexa), true, complexa);
  }
  // Misturada: so a complicada sai pra imagem, a trivial fica.
  const mista = formula.extrairFormulasComplexas(
    'Com $$U \\subset M$$, vale $$\\frac{1}{2} + \\frac{1}{3} = \\frac{5}{6}$$ aqui.');
  assert.strictEqual(mista.formulas.length, 1);
  assert.ok(mista.texto.includes('U \\subset M'), mista.texto);
  // Repetida nao vira album.
  const repetida = formula.extrairFormulasComplexas(
    '$$\\frac{a}{b}$$ e de novo $$\\frac{a}{b}$$ fim.');
  assert.strictEqual(repetida.formulas.length, 1);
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

test('prints 18:32: placeholder orfao some e LaTeX cru limpa sem comer espaco', () => {
  const extraido = formula.extrairFormulasComplexas(
    'Luares, a matriz que você quer é\n\n$$\\begin{pmatrix}1&21\\\\3&41\\end{pmatrix}$$\n\n?\n\nSe for isso, resultado -22.');
  assert.strictEqual(extraido.formulas.length, 1);
  assert.ok(!/^\?$/m.test(extraido.texto), extraido.texto);
  assert.ok(!/\n\s*\n\s*\n/.test(extraido.texto), extraido.texto);
  assert.match(extraido.texto, /é a da imagem\./);

  const { converterLatexParaWhatsapp } = require('../linguagens/latex');
  const limpo = converterLatexParaWhatsapp(
    'Derivada de $x^3 + 2x$ passo a passo:\n\n' +
    '1. Identifica os termos diferenciados: $x^3$ e $2x$.\n' +
    '- Para $x^3$: $3\\,x^(3-1) = 3x^2$.\n' +
    '- Para $2x$: então $2\\cdot1\\,x^(1-1)=2$ e $\\frac{1}{2} \\times x$.\n\n' +
    'Se precisar da imagem, copie esse bloco e cole num gerador de imagens de texto (Canva, Photoshop).');
  assert.ok(!limpo.includes('\\'), limpo);
  assert.ok(!limpo.includes('$'), limpo);
  assert.ok(!/canva|photoshop/i.test(limpo), limpo);
  assert.match(limpo, /Derivada de x\^3 \+ 2x passo/);
  assert.match(limpo, /diferenciados: x\^3 e 2x/);
  assert.match(limpo, /Para x\^3:/);
  assert.match(limpo, /2·1 x¹⁻¹=2/);
  assert.match(limpo, /\(1\)\/\(2\) × x/);

  const { resolverLinguagem } = require('../linguagens');
  const ajustado = resolverLinguagem('derivada de x^3+2x passo a passo', '')
    .posAjuste('Derivada de $x^3 + 2x$ passo: termos $x^3$ e $2x$.');
  assert.match(ajustado, /de x\^3 \+ 2x passo/);
  assert.match(ajustado, /termos x\^3 e 2x/);
});

test('print 21:26: variavel isolada nao cola na palavra (toroM, tubor, carta*U)', () => {
  const { converterLatexParaWhatsapp } = require('../linguagens/latex');
  const { limparFinal } = require('../core/regras/travas');
  // Raiz: limparFinal aparava o fim de cada segmento de texto e
  // comia o respiro antes do $...$ protegido.
  assert.strictEqual(
    limparFinal('vemos o toro $M$ com raio maior $R$ e tubo $r$.'),
    'vemos o toro $M$ com raio maior $R$ e tubo $r$.');
  // Texto ja colado tambem e restaurado na conversao.
  const restaurado = converterLatexParaWhatsapp(
    'vemos o toroM com raio maiorR e raio do tubor. O pontop está ' +
    'marcado e é a *carta*U⊂ M: esferaN com pontoq (polo norte) e ' +
    '*carta*V⊂ N. A setaF leva cada ponto deU ao correspondente emV.');
  assert.strictEqual(restaurado,
    'vemos o toro M com raio maior R e raio do tubo r. O ponto p está ' +
    'marcado e é a *carta* U⊂ M: esfera N com ponto q (polo norte) e ' +
    '*carta* V⊂ N. A seta F leva cada ponto de U ao correspondente em V.');
  // Palavra normal nao quebra: camelCase e plural intactos.
  assert.strictEqual(
    converterLatexParaWhatsapp('WhatsApp no iPhone, pontos e tubos e cartas, McDonald'),
    'WhatsApp no iPhone, pontos e tubos e cartas, McDonald');
});

test('print 18:32: passo a passo com aspas manda texto + imagem deterministica', async () => {
  const orquestrador = require('../core/orquestrador');
  const enviadas = [];
  const sock = {
    user: { id: '5511999990000@s.whatsapp.net' },
    sendMessage: async (jid, conteudo) => { enviadas.push(conteudo); return {}; },
    groupMetadata: async () => ({ participants: [] })
  };
  const texto = '"determinante da matriz [[1,21,[3,41]"';
  const dados = {
    chatId: '5511999990002@s.whatsapp.net',
    remetente: '5511999990002@s.whatsapp.net',
    nomeRemetente: 'Pessoa', pessoas: [], mencionados: [],
    texto, textoCitado: '', ehGrupo: false, foiChamado: true,
    messageId: 'm-matriz-' + Math.random()
  };
  const msg = { key: { remoteJid: dados.chatId, id: 'm2', fromMe: false },
    message: { conversation: texto } };
  await orquestrador.orquestrar(sock, dados, msg);
  assert.ok(enviadas.some((e) => e.text && e.text.includes('-22')), JSON.stringify(enviadas));
  assert.ok(enviadas.some((e) => e.image && e.mimetype === 'image/png'),
    'imagem da matriz acompanha');
});

test('print 18:44: passo a passo curto, sem extrapolar, com imagem', async () => {
  const contrato = require('../core/contrato');
  const curto = contrato.classificarContrato('"derivada de x^3+2x passo a passo"');
  assert.strictEqual(curto.orcamento.maxTokens, 350, 'passo a passo sozinho e curto');
  const detalhado = contrato.classificarContrato('derivada de x^3+2x passo a passo bem detalhado');
  assert.strictEqual(detalhado.orcamento.maxTokens, 700, 'detalhado explicito libera maior');

  const { converterLatexParaWhatsapp } = require('../linguagens/latex');
  const limpo = converterLatexParaWhatsapp(
    'Derivada de$f(x)=x^{3}+2x$ passo a passo:\n\n' +
    'Aplica a regra da potência:.\n\n' +
    'tipo$ax^{n}+bx$ diminui em$1$ e chegar a$0$.\n\n' +
    String.raw`f''(x)=\frac{d}{dx}\bigl(3x^{2}+2\bigr)=6x.`);
  assert.match(limpo, /Derivada de f\(x\)=x³\+2x passo/);
  assert.match(limpo, /potência:\n/);
  assert.ok(!limpo.includes(':.'), limpo);
  assert.match(limpo, /tipo axⁿ\+bx diminui em 1 e chegar a 0/);
  assert.match(limpo, /d\/dx\(3x²\+2\)=6x/);
  assert.ok(!/bigl|bigr|\\/.test(limpo), limpo);

  // Integracao: modelo devolve o textao do print; sai curto + imagem.
  process.env.GROQ_API_KEY = 'teste-ficticia';
  const fetchOriginal = global.fetch;
  const textao = 'Derivada de$f(x)=x^{3}+2x$ passo a passo:\n\n' +
    '1. Identifica cada termo.\n2. Aplica a regra da potência:.\n\n' +
    'Resultado: f\'(x)=3x^(2)+2.\n\n' +
    'Além disso, a segunda derivada é f\'\'(x)=6x e a terceira derivada é 6. ' +
    'Isso vale pra qualquer polinômio do tipo$ax^{n}+bx$.\n\nQuer que eu continue?';
  global.fetch = async () => ({
    ok: true, status: 200, headers: { get: () => null },
    json: async () => ({ choices: [{ message: { content: textao }, finish_reason: 'stop' }] })
  });
  try {
    const orquestrador = require('../core/orquestrador');
    const enviadas = [];
    const sock = {
      user: { id: '5511999990000@s.whatsapp.net' },
      sendMessage: async (jid, conteudo) => { enviadas.push(conteudo); return {}; },
      groupMetadata: async () => ({ participants: [] })
    };
    const texto = '"derivada de x^3+2x passo a passo"';
    const dados = {
      chatId: '5511999990003@s.whatsapp.net',
      remetente: '5511999990003@s.whatsapp.net',
      nomeRemetente: 'Pessoa', pessoas: [], mencionados: [],
      texto, textoCitado: '', ehGrupo: false, foiChamado: true,
      messageId: 'm-derivada-' + Math.random()
    };
    const msg = { key: { remoteJid: dados.chatId, id: 'm3', fromMe: false },
      message: { conversation: texto } };
    await orquestrador.orquestrar(sock, dados, msg);
    const textoEnviado = enviadas.filter((e) => e.text).map((e) => e.text).join('\n');
    assert.match(textoEnviado, /Resultado/);
    assert.ok(!/segunda derivada|terceira derivada|quer que eu continue/i.test(textoEnviado),
      textoEnviado);
    assert.ok(!/bigl|bigr|:\./.test(textoEnviado), textoEnviado);
    assert.ok(textoEnviado.length < 900, 'curto: ' + textoEnviado.length);
    assert.ok(enviadas.some((e) => e.image && e.mimetype === 'image/png'),
      'imagem deterministica acompanha o passo a passo');
  } finally {
    global.fetch = fetchOriginal;
    delete process.env.GROQ_API_KEY;
  }
});

test('print 18:59: determinante e integral deterministicos mandam imagem; diagnostico ok', async () => {
  assert.strictEqual(formula.diagnostico().ok, true, formula.ultimoErroRender());
  const orquestrador = require('../core/orquestrador');
  for (const texto of ['"determinante da matriz [[1,21,[3,41]"',
    'Responde "integral de sen(x) de 0 a pi"']) {
    const enviadas = [];
    const sock = {
      user: { id: '5511999990000@s.whatsapp.net' },
      sendMessage: async (jid, conteudo) => { enviadas.push(conteudo); return {}; },
      groupMetadata: async () => ({ participants: [] })
    };
    const dados = {
      chatId: '5511999990004@s.whatsapp.net',
      remetente: '5511999990004@s.whatsapp.net',
      nomeRemetente: 'Pessoa', pessoas: [], mencionados: [],
      texto, textoCitado: '', ehGrupo: false, foiChamado: true,
      messageId: 'm-1859-' + Math.random()
    };
    const msg = { key: { remoteJid: dados.chatId, id: 'm4', fromMe: false },
      message: { conversation: texto } };
    await orquestrador.orquestrar(sock, dados, msg);
    assert.ok(enviadas.some((e) => e.text), texto);
    assert.ok(enviadas.some((e) => e.image && e.mimetype === 'image/png'),
      'imagem acompanha: ' + texto);
  }
});


test('varias complicadas numa foto so, linhas empilhadas', () => {
  const junta = formula.juntarFormulas([
    String.raw`\frac{a}{b} = \frac{c}{d}`,
    String.raw`\int_0^1 x^2\,dx = \frac{1}{3}`,
    String.raw`\frac{a}{b}=\frac{c}{d}`
  ]);
  assert.ok(junta.includes('gathered'), junta);
  assert.strictEqual((junta.match(/frac\{a\}/g) || []).length, 1, junta);
  const foto = formula.renderizarFormulas([
    String.raw`\frac{a}{b} = \frac{c}{d}`,
    String.raw`\sum_{k=1}^{n} k = \frac{n(n+1)}{2}`
  ]);
  assert.ok(foto && foto.png && foto.png.length > 1000, 'png empilhado');
  assert.strictEqual(foto.largura, 1080);
  assert.strictEqual(foto.altura, 1080);
  // Uma so continua ela mesma, sem gathered a toa.
  assert.strictEqual(formula.juntarFormulas([String.raw`\frac{1}{2}`]),
    String.raw`\frac{1}{2}`);
});
