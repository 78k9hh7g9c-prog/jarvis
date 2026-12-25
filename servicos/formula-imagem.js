// servicos/formula-imagem.js
// Formula complicada vira imagem de verdade: WhatsApp nao renderiza
// LaTeX, entao o MathJax desenha a formula em SVG (vetor, sem fonte
// externa) e o resvg rasteriza pra PNG com fundo claro e margem.
// Nunca IA generativa pra formula: simbolo e numero saem exatos do
// LaTeX. Se qualquer etapa falhar, devolve null e quem chama fica
// com o texto legivel atual (sem LaTeX cru).

const segmentos = require('../linguagens/segmentos');

const MAX_FORMULAS = 3; // imagem e complemento, nao album
const MAX_CHARS_FORMULA = 600;
const LARGURA_MAX = 1280; // legivel no celular sem arquivo gigante
const LARGURA_MIN = 720;
// Previa do WhatsApp corta/zooma imagem muito larga e fina (teste ao
// vivo: integral em passos saiu 1280x131 e so abrindo via inteira).
// Canvas nunca passa de 2:1: formula longa quebra em linhas no sinal
// de igual e, se ainda sobrar largura, ganha respiro vertical branco.
const PROPORCAO_MAX = 2; // largura:altura
// So quebra em linhas a formula realmente longa; a moderadamente
// larga (Bhaskara, integral curta) fica numa linha com respiro
// vertical, sem separar o x do resto a toa.
const PROPORCAO_QUEBRA = 3.6;
const MAX_LINHAS = 4;

// Comandos que so fazem sentido desenhados (fracao empilhada, integral
// com limites, matriz...). Formula simples (E = mc^2, x^2+1) fica so
// no texto, pra nao poluir a conversa com imagem a toa.
const RE_COMPLEXA = /\\(frac|dfrac|tfrac|sqrt|int|iint|oint|sum|prod|lim|begin|binom|overline|underline|hat|vec|bar|tilde|partial|nabla|infty|pm|mp|leq|geq|neq|approx|equiv|propto|forall|exists|in|notin|subset|supset|cup|cap|mathbb|mathcal|mathbf|mathrm|text|left|right|cdot|times|div|alpha|beta|gamma|delta|epsilon|varepsilon|theta|lambda|mu|pi|rho|sigma|tau|phi|psi|omega|Delta|Sigma|Omega|Gamma|Lambda|Phi|Psi|sin|cos|tan|log|ln|exp|det|to|rightarrow|leftarrow|Rightarrow|Leftrightarrow)\b/;

function limparLatex(bruto) {
  return String(bruto || '')
    .replace(/^\$\$|\$\$$/g, '')
    .replace(/^\\\[|\\\]$/g, '')
    .replace(/^\\\(|\\\)$/g, '')
    .replace(/^\$|\$$/g, '')
    .trim();
}

function ehFormulaComplexa(latex) {
  const f = limparLatex(latex);
  if (!f || f.length > MAX_CHARS_FORMULA) return false;
  if (RE_COMPLEXA.test(f)) return true;
  // Fracao escrita com barra e parenteses compostos tambem desenha melhor.
  if (/\([^()]{2,}\)\s*\/\s*\([^()]{2,}\)/.test(f)) return true;
  // Expoente/indice composto longo.
  if (/[\^_]\{[^{}]{4,}\}/.test(f)) return true;
  return false;
}

// Extrai as formulas complexas dos segmentos LaTeX protegidos
// ($$...$$, \[...\], \(...\), $...$) e devolve o texto sem elas
// (a explicacao fica; a formula vai na imagem). Formula simples
// continua no texto e o pipeline converte pra legivel como hoje.
function extrairFormulasComplexas(texto) {
  const original = String(texto || '');
  const formulas = [];
  const partes = segmentos.dividirSegmentos(original).map((seg) => {
    if (seg.tipo !== 'latex' || formulas.length >= MAX_FORMULAS) return seg;
    const latex = limparLatex(seg.conteudo);
    if (!ehFormulaComplexa(latex)) return seg;
    formulas.push(latex);
    return { tipo: 'texto', conteudo: '' };
  });
  if (!formulas.length) return { texto: original, formulas: [] };
  let limpo = segmentos.remontar(partes)
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ *\n{3,}/g, '\n\n')
    .replace(/:\s*\n\s*\n/g, ':\n\n')
    // Placeholder orfao do bloco extraido: linha so com "?" ou ":"
    // some (print: "a matriz que voce quer e\n\n?\n\nSe for isso").
    .replace(/\n[ \t]*[?:][ \t]*(?=\n|$)/g, '\n')
    .replace(/ *\n{3,}/g, '\n\n')
    .trim();
  // Frase que apontava pra formula removida fecha apontando pra imagem.
  limpo = limpo.replace(/(?<![\p{L}])(é|eh)\s*\n\s*\n(?=[A-ZÀ-Ú])/gu, '$1 a da imagem.\n\n');
  if (/(?<![\p{L}])(é|eh)$|:$/.test(limpo)) limpo += ' a da imagem.';
  return { texto: limpo, formulas };
}

// --- Renderizacao (preguicosa: so carrega MathJax/resvg no 1o uso) ---

let motor = null;
let ultimoErro = '';
function ultimoErroRender() { return ultimoErro; }
// Diagnostico pra subida: motor de desenho (MathJax + resvg nativo)
// carrega nesta hospedagem? Sem isso a formula some em silencio e
// ninguem sabe se foi dependencia nao instalada no deploy.
function diagnostico() {
  try {
    carregarMotor();
    const teste = renderizarFormula('\\frac{1}{2}');
    return teste ? { ok: true } : { ok: false, motivo: ultimoErro || 'render de teste vazio' };
  } catch (e) {
    return { ok: false, motivo: String((e && e.message) || e).slice(0, 200) };
  }
}
function carregarMotor() {
  if (motor) return motor;
  const { mathjax } = require('mathjax-full/js/mathjax.js');
  const { TeX } = require('mathjax-full/js/input/tex.js');
  const { SVG } = require('mathjax-full/js/output/svg.js');
  const { liteAdaptor } = require('mathjax-full/js/adaptors/liteAdaptor.js');
  const { RegisterHTMLHandler } = require('mathjax-full/js/handlers/html.js');
  // So os pacotes que formula usa (AllPackages carrega mhchem etc. a toa).
  const { AmsConfiguration } = require('mathjax-full/js/input/tex/ams/AmsConfiguration.js');
  const { CasesConfiguration } = require('mathjax-full/js/input/tex/cases/CasesConfiguration.js');
  const { BoldsymbolConfiguration } = require('mathjax-full/js/input/tex/boldsymbol/BoldsymbolConfiguration.js');
  const { UnicodeConfiguration } = require('mathjax-full/js/input/tex/unicode/UnicodeConfiguration.js');
  const { TextMacrosConfiguration } = require('mathjax-full/js/input/tex/textmacros/TextMacrosConfiguration.js');
  const { GensymbConfiguration } = require('mathjax-full/js/input/tex/gensymb/GensymbConfiguration.js');
  const { MathtoolsConfiguration } = require('mathjax-full/js/input/tex/mathtools/MathtoolsConfiguration.js');
  const { CancelConfiguration } = require('mathjax-full/js/input/tex/cancel/CancelConfiguration.js');
  const { ColorConfiguration } = require('mathjax-full/js/input/tex/color/ColorConfiguration.js');
  const { NewcommandConfiguration } = require('mathjax-full/js/input/tex/newcommand/NewcommandConfiguration.js');
  const { ConfigMacrosConfiguration } = require('mathjax-full/js/input/tex/configmacros/ConfigMacrosConfiguration.js');
  const { Resvg } = require('@resvg/resvg-js');
  const adaptor = liteAdaptor();
  RegisterHTMLHandler(adaptor);
  const documento = mathjax.document('', {
    InputJax: new TeX({ packages: ['base', 'ams', 'cases', 'boldsymbol', 'unicode', 'textmacros', 'gensymb', 'mathtools', 'cancel', 'color', 'newcommand', 'configmacros'] }),
    OutputJax: new SVG({ fontCache: 'none' })
  });
  motor = { adaptor, documento, Resvg };
  return motor;
}

// Pontos onde da pra quebrar a formula em linhas sem cortar simbolo:
// sinal de relacao (=, \approx, \Rightarrow...) no nivel de fora, e
// + / - tambem de fora como reserva. Dentro de {} () [] ou de
// \begin...\end (matriz, cases) nunca quebra.
const RE_OPERADOR_RELACAO = /^\\(approx|Rightarrow|rightarrow|Leftrightarrow|equiv|leq|geq|neq|le|ge|ne|to)\b/;

function pontosDeQuebra(latex) {
  const relacao = [];
  const soma = [];
  let chaves = 0; let parenteses = 0; let ambientes = 0;
  for (let i = 0; i < latex.length; i++) {
    const c = latex[i];
    if (c === '\\') {
      const resto = latex.slice(i);
      if (/^\\begin\{/.test(resto)) ambientes++;
      else if (/^\\end\{/.test(resto)) ambientes = Math.max(0, ambientes - 1);
      else if (!chaves && !parenteses && !ambientes && RE_OPERADOR_RELACAO.test(resto)) {
        relacao.push(i);
      }
      // Pula o nome do comando pra nao ler letra dele como simbolo.
      const cmd = resto.match(/^\\[a-zA-Z]+/);
      if (cmd) i += cmd[0].length - 1;
      continue;
    }
    if (c === '{') chaves++;
    else if (c === '}') chaves = Math.max(0, chaves - 1);
    else if (c === '(' || c === '[') parenteses++;
    else if (c === ')' || c === ']') parenteses = Math.max(0, parenteses - 1);
    else if (!chaves && !parenteses && !ambientes) {
      if (c === '=' && !/[<>!]/.test(latex[i - 1] || '')) relacao.push(i);
      else if ((c === '+' || c === '-') && i > 0 &&
        !/[=<>+\-*/^(,]$/.test(latex.slice(0, i).trimEnd())) soma.push(i);
    }
  }
  return { relacao, soma };
}

// Formula em N linhas no ambiente aligned, quebrando nos pontos dados
// (o operador fica no comeco da linha seguinte, alinhado pelo &).
function quebrarEmLinhas(latex, nLinhas) {
  if (nLinhas < 2) return '';
  // Ja multiline ou com alinhamento proprio: nao mexe.
  if (/\\\\|&/.test(latex)) return '';
  const { relacao, soma } = pontosDeQuebra(latex);
  const pontos = relacao.length >= nLinhas - 1
    ? relacao
    : [...relacao, ...soma].sort((a, b) => a - b);
  if (pontos.length < nLinhas - 1) return '';
  // Escolhe as quebras mais bem distribuidas ao longo da formula.
  const escolhidos = [];
  for (let k = 1; k < nLinhas; k++) {
    const alvo = latex.length * k / nLinhas;
    let melhor = null;
    for (const p of pontos) {
      if (escolhidos.includes(p)) continue;
      if (melhor === null || Math.abs(p - alvo) < Math.abs(melhor - alvo)) melhor = p;
    }
    if (melhor === null) return '';
    escolhidos.push(melhor);
  }
  escolhidos.sort((a, b) => a - b);
  const linhas = [];
  let inicio = 0;
  for (const p of [...escolhidos, latex.length]) {
    linhas.push(latex.slice(inicio, p).trim());
    inicio = p;
  }
  if (linhas.some((l) => !l)) return '';
  const alinhadas = linhas.map((linha) => {
    if (/^(=|\\approx|\\Rightarrow|\\rightarrow|\\Leftrightarrow|\\equiv|\\leq|\\geq|\\neq|\\le|\\ge|\\ne|\\to)\b/.test(linha) ||
        linha.startsWith('=')) return '&' + linha;
    if (/^[+-]/.test(linha)) return '&\\quad ' + linha;
    // Primeira relacao da linha vira o ponto de alinhamento.
    const { relacao: dentro } = pontosDeQuebra(linha);
    if (dentro.length) return linha.slice(0, dentro[0]) + '&' + linha.slice(dentro[0]);
    return linha;
  });
  return '\\begin{aligned} ' + alinhadas.join(' \\\\ ') + ' \\end{aligned}';
}

// LaTeX -> desenho SVG do MathJax { interior, x, y, w, h } ou null.
function desenharSvg(latex) {
  const { adaptor, documento } = carregarMotor();
  const no = documento.convert(latex, { display: true });
  const svg = adaptor.innerHTML(no);
  // MathJax marca erro de sintaxe com merror/data-mjx-error: nao manda
  // imagem de erro, cai no texto legivel.
  if (!svg || /merror|data-mjx-error/.test(svg)) return null;
  const vb = svg.match(/viewBox="([\d.-]+) ([\d.-]+) ([\d.]+) ([\d.]+)"/);
  if (!vb) return null;
  const desenho = {
    interior: svg.replace(/<svg[^>]*>/, '').replace(/<\/svg>\s*$/, ''),
    x: Number(vb[1]), y: Number(vb[2]),
    w: Number(vb[3]), h: Number(vb[4])
  };
  return desenho.w > 0 && desenho.h > 0 ? desenho : null;
}

const MARGEM = 240; // unidades do viewBox (~0,55ex de respiro)
function proporcao(desenho) {
  return (desenho.w + MARGEM * 2) / (desenho.h + MARGEM * 2);
}

// LaTeX -> { png, largura, altura } ou null (falha honesta, sem lancar).
// Proporcao final no maximo 2:1 pra previa do WhatsApp mostrar a
// formula inteira sem abrir: longa quebra em linhas, o resto ganha
// respiro vertical branco com a formula centralizada.
function renderizarFormula(latexBruto) {
  const latex = limparLatex(latexBruto);
  if (!latex || latex.length > MAX_CHARS_FORMULA) return null;
  // Sem comando perigoso de arquivo/definicao: formula e so desenho.
  if (/\\(input|include|write|openout|def|newcommand|renewcommand|href|url|includegraphics)\b/.test(latex)) return null;
  try {
    let desenho = desenharSvg(latex);
    if (!desenho) { ultimoErro = 'mathjax nao desenhou (sintaxe?)'; return null; }
    // Larga demais: tenta 2, 3, 4 linhas e fica com a primeira que
    // cabe na proporcao (fonte maior que so encolher a linha unica).
    for (let n = 2; n <= MAX_LINHAS && proporcao(desenho) > PROPORCAO_QUEBRA; n++) {
      const quebrada = quebrarEmLinhas(latex, n);
      if (!quebrada) break;
      const tentativa = desenharSvg(quebrada);
      if (!tentativa) break;
      if (proporcao(tentativa) < proporcao(desenho)) desenho = tentativa;
    }
    const { Resvg } = carregarMotor();
    const larguraTotal = desenho.w + MARGEM * 2;
    const alturaFormula = desenho.h + MARGEM * 2;
    // Respiro vertical ate a proporcao maxima, formula no centro.
    const alturaTotal = Math.max(alturaFormula, larguraTotal / PROPORCAO_MAX);
    const xCanvas = desenho.x - MARGEM;
    const yCanvas = desenho.y - MARGEM - (alturaTotal - alturaFormula) / 2;
    // Escala pra fonte grande no celular, com teto de largura.
    let larguraPx = Math.round(larguraTotal * 0.13);
    larguraPx = Math.max(LARGURA_MIN, Math.min(LARGURA_MAX, larguraPx));
    const alturaPx = Math.max(120, Math.round(larguraPx * alturaTotal / larguraTotal));
    const svgFinal = '<svg xmlns="http://www.w3.org/2000/svg" width="' + larguraPx +
      '" height="' + alturaPx + '" viewBox="' + xCanvas + ' ' + yCanvas + ' ' +
      larguraTotal + ' ' + alturaTotal + '">' +
      '<rect x="' + xCanvas + '" y="' + yCanvas + '" width="' + larguraTotal +
      '" height="' + alturaTotal + '" fill="#ffffff"/>' +
      '<g color="#111111">' + desenho.interior + '</g></svg>';
    const png = new Resvg(svgFinal, { fitTo: { mode: 'width', value: larguraPx } })
      .render().asPng();
    if (!png || png.length < 100) { ultimoErro = 'png vazio'; return null; }
    ultimoErro = '';
    return { png: Buffer.from(png), largura: larguraPx, altura: alturaPx };
  } catch (e) {
    // Motivo guardado pro log: dependencia faltando no deploy
    // (mathjax-full/@resvg) nao pode sumir em silencio.
    ultimoErro = String((e && e.message) || e).slice(0, 200);
    return null;
  }
}

// --- Formula da calculadora deterministica ---
// A resposta em texto continua a mesma; a imagem mostra a conta
// desenhada. Conta simples (conta/cientifica/estatistica) nao gera
// imagem. Expressao da calculadora vira LaTeX sem inventar nada:
// so troca notacao (sen->\sin, ^->^{}, ²->^{2}, pi->\pi...).

function expressaoParaLatex(expr) {
  let e = String(expr || '').trim();
  if (!e) return '';
  e = e.replace(/²/g, '^{2}').replace(/³/g, '^{3}')
    .replace(/\^(\d+)/g, '^{$1}')
    .replace(/\bsen\b/g, '\\sin').replace(/\bsin\b/g, '\\sin')
    .replace(/\bcos\b/g, '\\cos').replace(/\btg\b/g, '\\tan').replace(/\btan\b/g, '\\tan')
    .replace(/\bln\b/g, '\\ln').replace(/\blog2\b/g, '\\log_2').replace(/\blog10\b/g, '\\log_{10}')
    .replace(/\blog\b/g, '\\log').replace(/\bexp\b/g, '\\exp')
    .replace(/\bsqrt\(([^()]*)\)/g, '\\sqrt{$1}')
    .replace(/√\(([^()]*)\)/g, '\\sqrt{$1}').replace(/√(\d+)/g, '\\sqrt{$1}')
    .replace(/\bpi\b/g, '\\pi').replace(/π/g, '\\pi')
    .replace(/∞/g, '\\infty')
    .replace(/\*/g, ' \\cdot ')
    .replace(/,/g, '{,}');
  return e;
}

function numeroLatex(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) {
    return n > 0 ? '\\infty' : '-\\infty';
  }
  const r = Math.round(n * 1e6) / 1e6;
  return String(r).replace('.', '{,}');
}

function matrizLatex(m) {
  if (!Array.isArray(m) || !m.length) return '';
  return '\\begin{pmatrix} ' +
    m.map((linha) => linha.map(numeroLatex).join(' & ')).join(' \\\\ ') +
    ' \\end{pmatrix}';
}

// LaTeX desenhado do calculo conferido, ou '' se nao vale imagem.
function formulaDoCalculo(calculo) {
  if (!calculo) return '';
  switch (calculo.tipoCalculo) {
    case 'integral':
      return '\\int_{' + numeroLatex(calculo.a) + '}^{' + numeroLatex(calculo.b) + '} \\left(' +
        expressaoParaLatex(calculo.integrando) + '\\right) \\, dx = ' + numeroLatex(calculo.resultado);
    case 'integral-avancada':
      return '\\int_{' + expressaoParaLatex(calculo.aTexto || numeroLatex(calculo.a)) + '}^{' +
        expressaoParaLatex(calculo.bTexto || numeroLatex(calculo.b)) + '} \\left(' +
        expressaoParaLatex(calculo.integrando) + '\\right) \\, dx \\approx ' + numeroLatex(calculo.resultado);
    case 'integral-indefinida':
      return '\\int \\left(' + expressaoParaLatex(calculo.integrando) + '\\right) \\, dx = ' +
        expressaoParaLatex(calculo.primitiva);
    case 'derivada':
      return 'f(x) = ' + expressaoParaLatex(calculo.funcao) + ' \\;\\Rightarrow\\; f\'(x) = ' +
        expressaoParaLatex(calculo.derivada) +
        (calculo.ponto !== undefined
          ? ', \\quad f\'(' + numeroLatex(calculo.ponto) + ') = ' + numeroLatex(calculo.valor)
          : '');
    case 'limite': {
      const destino = Number.isFinite(calculo.ponto)
        ? numeroLatex(calculo.ponto)
        : (calculo.ponto > 0 ? '\\infty' : '-\\infty');
      const resultado = calculo.naoExiste
        ? '\\text{não existe}'
        : (calculo.infinito ? (calculo.infinito > 0 ? '\\infty' : '-\\infty') : numeroLatex(calculo.valor));
      return '\\lim_{x \\to ' + destino + '} ' + expressaoParaLatex(calculo.funcao) + ' = ' + resultado;
    }
    case 'determinante':
      return '\\det ' + matrizLatex(calculo.matriz) + ' = ' + numeroLatex(calculo.resultado);
    case 'matriz-inversa':
      return calculo.semInversa
        ? matrizLatex(calculo.matriz) + ' \\;\\Rightarrow\\; \\det = 0'
        : matrizLatex(calculo.matriz) + '^{-1} = ' + matrizLatex(calculo.resultado);
    case 'matriz-produto':
      return matrizLatex(calculo.a) + ' \\cdot ' + matrizLatex(calculo.b) + ' = ' +
        matrizLatex(calculo.resultado);
    case 'equacao':
      // So quadratica ganha desenho (Bhaskara/raizes); linear e simples.
      if (calculo.grau !== 2) return '';
      return expressaoParaLatex(calculo.equacao) + ' \\;\\Rightarrow\\; ' +
        (calculo.semRaizReal
          ? '\\Delta = ' + numeroLatex(calculo.delta) + ' < 0'
          : calculo.raizes.map((r) => 'x = ' + numeroLatex(r)).join(' \\;\\text{ou}\\; '));
    case 'sistema':
      if (calculo.semSolucaoUnica || !Array.isArray(calculo.solucao)) return '';
      return '\\begin{cases} ' +
        calculo.vars.map((v, i) => v + ' = ' + numeroLatex(calculo.solucao[i])).join(' \\\\ ') +
        ' \\end{cases}';
    default:
      return '';
  }
}

// Ultima formula desenhada por chat (RAM): "manda em formato de
// foto" citando a resposta dele reenvia ESTA, sem modelo e sem
// sugerir app externo. Citada com conta parseavel tambem resolve
// direto, mesmo depois de restart.
const ultimaPorChat = new Map();
function registrarUltimaFormula(chatId, latex) {
  if (!chatId || !latex) return;
  ultimaPorChat.set(chatId, latex);
  if (ultimaPorChat.size > 200) ultimaPorChat.delete(ultimaPorChat.keys().next().value);
}
function pegarUltimaFormula(chatId) {
  return ultimaPorChat.get(chatId) || '';
}

// Formula a partir do texto citado: bloco $$...$$ dele, conta
// deterministica no texto, ou "derivada de X ... Resultado: Y".
function formulaDaCitada(textoCitado) {
  const citada = String(textoCitado || '');
  if (!citada.trim()) return '';
  const extraido = extrairFormulasComplexas(citada);
  if (extraido.formulas.length) return extraido.formulas[0];
  try {
    const { extrairCalculoDeterministico } = require('../core/calculadora');
    const calculo = extrairCalculoDeterministico(citada);
    const doCalculo = calculo && formulaDoCalculo(calculo);
    if (doCalculo) return doCalculo;
  } catch (_) {}
  const derivada = citada.match(/derivada\s+de\s+(.+?)(?:\s*[—-]\s*passo|\n|\s+Resultado\b)/i);
  const resultado = citada.match(/Resultado:\s*(?:a derivada de\s+.+?\s+é\s*)?([^.\n]+)/i);
  if (derivada && resultado) {
    return 'f(x) = ' + expressaoParaLatex(derivada[1].trim()) +
      ' \\;\\Rightarrow\\; f\'(x) = ' + expressaoParaLatex(resultado[1].trim());
  }
  return '';
}

module.exports = {
  ehFormulaComplexa,
  extrairFormulasComplexas,
  renderizarFormula,
  formulaDoCalculo,
  expressaoParaLatex,
  registrarUltimaFormula,
  pegarUltimaFormula,
  formulaDaCitada,
  ultimoErroRender,
  diagnostico,
  MAX_FORMULAS
};
