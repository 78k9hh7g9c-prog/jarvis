// core/calculadora-avancada.js
// Segunda camada da calculadora: biblioteca mathjs (mantida, sem chave)
// para derivada simbolica, matriz, sistema linear, estatistica e
// trigonometria/log/exp; integral definida por Simpson adaptativo,
// limite e raizes por metodos numericos deterministicos por cima dela.
// Quem calcula e codigo (zero token); o modelo so explica passo a passo
// quando pedem detalhado, com o resultado conferido daqui.
// Seguranca: expressao passa por whitelist de nos/funcoes/simbolos do
// parser do mathjs antes de compilar; nada de import/create/eval, teto
// de tamanho e de nos pra nao travar o bot.

const math = require('mathjs');
const { normalizarFrase, NOME_BOT_COM_DIGITOS } = require('./texto');

const MAX_CHARS = 300;
const MAX_NOS = 120;
const FUNCOES_OK = new Set(['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh',
  'exp', 'log', 'log2', 'log10', 'sqrt', 'cbrt', 'abs', 'pow', 'nthRoot']);
const SIMBOLOS_OK = new Set(['x', 'pi', 'e', 'tau']);
const OPERADORES_OK = new Set(['add', 'subtract', 'multiply', 'divide', 'pow', 'unaryMinus', 'unaryPlus', 'mod']);

function fmt(n) {
  if (!Number.isFinite(n)) return n > 0 ? '∞' : n < 0 ? '-∞' : 'indefinido';
  const r = Math.round(n * 1e10) / 1e10;
  if (Number.isInteger(r) && Math.abs(r) < 1e15) return String(r);
  return String(Math.round(n * 1e6) / 1e6).replace('.', ',');
}

// Portugues -> sintaxe mathjs: sen/tg, virgula decimal, ²/³, π, implicito.
function prepararExpressao(bruta) {
  let e = String(bruta || '').trim()
    .replace(/[?!.]+$/, '')
    .replace(/\bdx\b/gi, '')
    .replace(/π/g, 'pi').replace(/²/g, '^2').replace(/³/g, '^3')
    .replace(/[−–]/g, '-').replace(/×/g, '*').replace(/÷/g, '/')
    .replace(/\bsen\b/gi, 'sin').replace(/\btg\b/gi, 'tan')
    .replace(/\bln\s*\(/gi, 'log(')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/\be\s*\^/g, 'exp(1)^'); // e^x vira exp(1)^x, avaliavel
  return e.trim();
}

function validarNo(no, contador) {
  contador.n++;
  if (contador.n > MAX_NOS) return false;
  switch (no.type) {
    case 'ConstantNode': return typeof no.value === 'number';
    case 'SymbolNode': return SIMBOLOS_OK.has(no.name);
    case 'ParenthesisNode': return validarNo(no.content, contador);
    case 'OperatorNode':
      return OPERADORES_OK.has(no.fn) && no.args.every((a) => validarNo(a, contador));
    case 'FunctionNode':
      return FUNCOES_OK.has(no.fn.name) && no.args.length <= 2 &&
        no.args.every((a) => validarNo(a, contador));
    default: return false;
  }
}

// Compila expressao em x (ou constante) com whitelist. null se recusar.
function compilar(bruta) {
  const e = prepararExpressao(bruta);
  if (!e || e.length > MAX_CHARS) return null;
  if (/[^0-9a-zA-Z\s+\-*/^().,[\]]/.test(e)) return null;
  let no;
  try { no = math.parse(e); } catch (_) { return null; }
  if (!validarNo(no, { n: 0 })) return null;
  let codigo;
  try { codigo = no.compile(); } catch (_) { return null; }
  return {
    texto: e,
    no,
    avaliar(x) {
      try {
        const v = codigo.evaluate({ x, pi: Math.PI, e: Math.E, tau: Math.PI * 2 });
        return typeof v === 'number' ? v : NaN;
      } catch (_) { return NaN; }
    }
  };
}

function embelezar(expr) {
  return String(expr)
    .replace(/\s*\*\s*/g, '').replace(/\s*\^\s*/g, '^')
    .replace(/\^2\b/g, '²').replace(/\^3\b/g, '³')
    .replace(/\bsin\b/g, 'sen').replace(/\btan\b/g, 'tg')
    .replace(/\bpi\b/g, 'π');
}

// --- Derivada simbolica (mathjs) ---
function extrairDerivada(texto) {
  const m = String(texto).match(/derivada\s+(?:de\s+)?(?:f\s*\(\s*x\s*\)\s*=\s*)?(.+?)(?:\s+em\s+x\s*=\s*(-?\d+(?:[.,]\d+)?))?\s*\??$/i);
  if (!m || !/derivada/i.test(texto)) return null;
  const f = compilar(m[1]);
  if (!f) return null;
  let d;
  try { d = math.derivative(f.no, 'x'); } catch (_) { return null; }
  const resultado = { tipoCalculo: 'derivada', funcao: embelezar(f.texto), derivada: embelezar(d.toString()) };
  if (m[2] !== undefined) {
    const ponto = Number(m[2].replace(',', '.'));
    const codigo = d.compile();
    const valor = codigo.evaluate({ x: ponto, pi: Math.PI, e: Math.E, tau: Math.PI * 2 });
    if (typeof valor !== 'number' || !Number.isFinite(valor)) return null;
    resultado.ponto = ponto; resultado.valor = valor;
  }
  return resultado;
}

// --- Integral: definida numerica (Simpson adaptativo) e indefinida por regras ---
function simpson(f, a, b, fa, fb, fm) { return ((b - a) / 6) * (fa + 4 * fm + fb); }
function integralNumerica(f, a, b) {
  const fa = f(a), fb = f(b), fm = f((a + b) / 2);
  if (![fa, fb, fm].every(Number.isFinite)) return null;
  function rec(aa, bb, faa, fbb, fmm, inteiro, eps, prof) {
    const m = (aa + bb) / 2;
    const lm = (aa + m) / 2, rm = (m + bb) / 2;
    const flm = f(lm), frm = f(rm);
    if (![flm, frm].every(Number.isFinite)) return NaN;
    const esq = simpson(f, aa, m, faa, fmm, flm);
    const dir = simpson(f, m, bb, fmm, fbb, frm);
    const delta = esq + dir - inteiro;
    if (prof <= 0 || Math.abs(delta) <= 15 * eps) return esq + dir + delta / 15;
    return rec(aa, m, faa, fmm, flm, esq, eps / 2, prof - 1) +
      rec(m, bb, fmm, fbb, frm, dir, eps / 2, prof - 1);
  }
  const r = rec(a, b, fa, fb, fm, simpson(f, a, b, fa, fb, fm), 1e-10, 18);
  return Number.isFinite(r) ? r : null;
}

function limiteNumerico(f, ponto) {
  if (!Number.isFinite(ponto)) { // x -> ±infinito: amostra crescente
    const sinal = ponto > 0 ? 1 : -1;
    const vals = [10, 100, 1000, 10000, 100000].map((v) => f(sinal * v));
    if (vals.some((v) => Number.isNaN(v))) return null;
    const ultimo = vals[vals.length - 1];
    if (Math.abs(ultimo) > 1e6 && Math.abs(ultimo) > Math.abs(vals[0])) {
      return { infinito: ultimo > 0 ? 1 : -1 };
    }
    if (Math.abs(vals[4] - vals[3]) < 1e-3 && Math.abs(vals[4] - vals[3]) <= Math.abs(vals[3] - vals[2])) return { valor: Math.round(ultimo * 1e4) / 1e4 };
    return null;
  }
  const lados = [];
  for (const sinal of [-1, 1]) {
    let anterior = null, atual = null;
    for (const h of [1e-2, 1e-3, 1e-4, 1e-5, 1e-6, 1e-7]) {
      atual = f(ponto + sinal * h);
      if (!Number.isFinite(atual)) break;
      anterior = atual;
    }
    if (anterior !== null && Number.isFinite(atual) && Math.abs(atual) > 1e6) {
      lados.push({ infinito: atual > 0 ? 1 : -1 });
    } else if (anterior === null || !Number.isFinite(atual)) {
      // pode ser infinito de um lado
      const perto = f(ponto + sinal * 1e-7);
      if (Number.isFinite(perto) && Math.abs(perto) > 1e6) lados.push({ infinito: perto > 0 ? 1 : -1 });
      else if (!Number.isFinite(perto) && perto !== 0) lados.push({ infinito: perto > 0 ? 1 : -1 });
      else lados.push(null);
    } else lados.push({ valor: atual });
  }
  if (lados.some((l) => !l)) return null;
  if (lados[0].infinito || lados[1].infinito) {
    if (lados[0].infinito && lados[0].infinito === lados[1].infinito) return { infinito: lados[0].infinito };
    return { naoExiste: true, esquerda: lados[0], direita: lados[1] };
  }
  if (Math.abs(lados[0].valor - lados[1].valor) > 1e-4 * Math.max(1, Math.abs(lados[0].valor))) {
    return { naoExiste: true, esquerda: lados[0], direita: lados[1] };
  }
  return { valor: (lados[0].valor + lados[1].valor) / 2 };
}

function parseLimite(bruto) {
  const s = String(bruto).trim().toLowerCase()
    .replace(/π/g, 'pi').replace(',', '.');
  if (/^[+-]?(infinito|inf|∞)$/.test(s)) return s.startsWith('-') ? -Infinity : Infinity;
  if (s === 'pi') return Math.PI;
  if (s === '-pi') return -Math.PI;
  if (s === 'e') return Math.E;
  const f = compilar(s);
  if (!f) return null;
  const v = f.avaliar(0);
  return Number.isFinite(v) ? v : null;
}

function extrairIntegralAvancada(texto) {
  const t = String(texto);
  if (!/integral/i.test(t)) return null;
  let m = t.match(/integral\s+(?:definida\s+)?de\s+(.+?)\s+de\s+([^\s]+)\s+a\s+([^\s?]+)/i);
  if (m) {
    const f = compilar(m[1]);
    const a = parseLimite(m[2]); const b = parseLimite(m[3]);
    if (!f || a === null || b === null || !Number.isFinite(a) || !Number.isFinite(b)) return null;
    if (Math.abs(b - a) > 1e4) return null;
    const resultado = integralNumerica((x) => f.avaliar(x), a, b);
    if (resultado === null) return null;
    return { tipoCalculo: 'integral-avancada', integrando: embelezar(f.texto), a, b, aTexto: m[2], bTexto: m[3], resultado };
  }
  m = t.match(/integral\s+(?:indefinida\s+)?de\s+(.+?)\s*\??$/i);
  if (!m) return null;
  const primitiva = primitivaSimbolica(m[1]);
  if (!primitiva) return null;
  return { tipoCalculo: 'integral-indefinida', integrando: embelezar(prepararExpressao(m[1])), primitiva };
}

// Primitivas classicas por regra (soma de termos simples). null fora disso.
function primitivaSimbolica(bruta) {
  const e = prepararExpressao(bruta).replace(/\s+/g, '');
  if (!e || e.length > MAX_CHARS) return null;
  const termos = e.match(/[+-]?[^+-]+/g);
  if (!termos || termos.join('') !== e) return null;
  const partes = [];
  for (const termoBruto of termos) {
    let sinal = 1; let termo = termoBruto;
    if (termo.startsWith('+')) termo = termo.slice(1);
    else if (termo.startsWith('-')) { sinal = -1; termo = termo.slice(1); }
    let coef = 1;
    const cm = termo.match(/^(\d+(?:\.\d+)?)\*?(?=[a-z(])/i);
    if (cm) { coef = Number(cm[1]); termo = termo.slice(cm[0].length); }
    let prim = null;
    let mm;
    if (/^\d+(?:\.\d+)?$/.test(termo)) prim = fmt(coef * Number(termo)) + 'x';
    else if (termo === 'x') prim = coef === 1 ? 'x²/2' : fmt(coef / 2) + 'x²';
    else if ((mm = termo.match(/^x\^(-?\d+(?:\.\d+)?)$/))) {
      const n = Number(mm[1]);
      if (n === -1) prim = (coef === 1 ? '' : fmt(coef)) + 'ln|x|';
      else prim = fmt(coef / (n + 1)) + 'x^' + fmt(n + 1);
    } else if (termo === '1/x') prim = (coef === 1 ? '' : fmt(coef)) + 'ln|x|';
    else if (termo === 'sin(x)') prim = '-' + (coef === 1 ? '' : fmt(coef)) + 'cos(x)';
    else if (termo === 'cos(x)') prim = (coef === 1 ? '' : fmt(coef)) + 'sen(x)';
    else if (termo === 'exp(x)' || termo === 'exp(1)^x') prim = (coef === 1 ? '' : fmt(coef)) + 'e^x';
    else if (termo === 'sqrt(x)') prim = fmt(coef * 2 / 3) + 'x^(3/2)';
    else if (termo === '1/x^2') prim = '-' + (coef === 1 ? '' : fmt(coef)) + '/x';
    if (prim === null) return null;
    partes.push((partes.length ? (sinal < 0 ? ' - ' : ' + ') : (sinal < 0 ? '-' : '')) +
      prim.replace(/^-/, ''));
    if (sinal < 0 && prim.startsWith('-')) partes[partes.length - 1] =
      (partes.length > 1 ? ' + ' : '') + prim.slice(1);
  }
  return partes.join('') + ' + C';
}

function extrairLimite(texto) {
  const t = String(texto);
  const m = t.match(/limite\s+de\s+(.+?)\s+quando\s+x\s*(?:tende\s*a|->|→|vai\s+para)\s*([^\s?]+)/i) ||
    t.match(/lim\s*(?:_\{?x\s*(?:->|→)\s*([^\s}]+)\}?)?\s*(.+?)\s*\??$/i);
  if (!m) return null;
  const exprBruta = m[2] !== undefined && /limite/i.test(t) ? m[1] : m[2];
  const pontoBruto = /limite/i.test(t) ? m[2] : m[1];
  if (!exprBruta || !pontoBruto) return null;
  const f = compilar(exprBruta);
  const ponto = parseLimite(pontoBruto);
  if (!f || ponto === null) return null;
  const r = limiteNumerico((x) => f.avaliar(x), ponto);
  if (!r) return null;
  return { tipoCalculo: 'limite', funcao: embelezar(f.texto), ponto, ...r };
}

// --- Matriz / sistema / estatistica ---
function parseMatriz(bruta) {
  const s = String(bruta).replace(/\s+/g, '');
  if (!/^\[\[[\d.,;|+\-/]+\](,\[[\d.,;|+\-/]+\])*\]$/.test(s) || s.length > MAX_CHARS) return null;
  try {
    const matriz = JSON.parse(s.replace(/;/g, ','));
    if (!Array.isArray(matriz) || matriz.length > 6) return null;
    if (!matriz.every((l) => Array.isArray(l) && l.length <= 6 &&
      l.length === matriz[0].length && l.every((v) => typeof v === 'number' && Number.isFinite(v)))) return null;
    return matriz;
  } catch (_) { return null; }
}
function fmtMatriz(m) {
  return '[' + m.map((l) => '[' + l.map(fmt).join(', ') + ']').join(', ') + ']';
}
// Matriz digitada com colchete faltando/trocado ("[[1,21,[3,41]"):
// se os numeros formam quadrado inequivoco e ha colchete de linha
// suficiente, monta linha a linha na ordem digitada. Ambiguo
// (quantidade nao quadrada, linha unica) devolve null e quem chama
// pergunta, sem inventar arranjo.
function parseMatrizTolerante(texto) {
  const t = String(texto || '');
  const inicio = t.indexOf('[[');
  if (inicio < 0) return null;
  const trecho = t.slice(inicio);
  if (!/^[\[\]\d.,;|+\-/\s]+$/.test(trecho.replace(/["'“”‘’]\s*$/, ''))) return null;
  // Virgula aqui separa numero da matriz, nao e decimal ("1,21" sao
  // o 1 e o 21 da linha digitada, nao 1,21).
  const nums = trecho.split(/[\[\],;\s]+/).filter(Boolean)
    .map((n) => Number(n.replace(',', '.')));
  if (nums.some((n) => !Number.isFinite(n))) return null;
  const lado = Math.sqrt(nums.length);
  if (!Number.isInteger(lado) || lado < 2 || lado > 6) return null;
  const colchetes = (trecho.match(/\[/g) || []).length;
  if (colchetes < lado + 1) return null; // "[[1,2,3,4]]" e linha unica, nao 2x2
  const matriz = [];
  for (let i = 0; i < lado; i++) matriz.push(nums.slice(i * lado, (i + 1) * lado));
  return matriz;
}
function extrairMatriz(texto) {
  const t = String(texto);
  const norm = normalizarFrase(t);
  const matrizes = t.match(/\[\[[\s\S]*?\]\]/g) || [];
  if (!matrizes.length) {
    const m = parseMatrizTolerante(t);
    if (!m) return null;
    if (/determinante/.test(norm)) {
      return { tipoCalculo: 'determinante', matriz: m, resultado: math.det(m) };
    }
    if (/inversa/.test(norm)) {
      if (Math.abs(math.det(m)) < 1e-12) {
        return { tipoCalculo: 'matriz-inversa', matriz: m, semInversa: true };
      }
      return { tipoCalculo: 'matriz-inversa', matriz: m, resultado: math.inv(m) };
    }
    return null;
  }
  if (/determinante/.test(norm) && matrizes.length === 1) {
    const m = parseMatriz(matrizes[0]) || parseMatrizTolerante(t);
    if (!m || m.length !== m[0].length) return null;
    return { tipoCalculo: 'determinante', matriz: m, resultado: math.det(m) };
  }
  if (/inversa/.test(norm) && matrizes.length === 1) {
    const m = parseMatriz(matrizes[0]) || parseMatrizTolerante(t);
    if (!m || m.length !== m[0].length) return null;
    if (Math.abs(math.det(m)) < 1e-12) {
      return { tipoCalculo: 'matriz-inversa', matriz: m, semInversa: true };
    }
    return { tipoCalculo: 'matriz-inversa', matriz: m, resultado: math.inv(m) };
  }
  if (matrizes.length === 2 && /multiplica|produto|\*/.test(norm + t)) {
    const a = parseMatriz(matrizes[0]); const b = parseMatriz(matrizes[1]);
    if (!a || !b || a[0].length !== b.length) return null;
    return { tipoCalculo: 'matriz-produto', a, b, resultado: math.multiply(a, b) };
  }
  return null;
}

function extrairSistema(texto) {
  const t = String(texto);
  if (!/sistema/i.test(t)) return null;
  const corpo = t.replace(/^.*?sistema(?:\s+linear)?\s*:?\s*/i, '').replace(/[{}]/g, '');
  const equacoes = corpo.split(/[;\n]/).map((s) => s.trim()).filter(Boolean);
  if (equacoes.length < 2 || equacoes.length > 4) return null;
  const vars = ['x', 'y', 'z', 'w'].slice(0, equacoes.length);
  const A = []; const B = [];
  for (const eq of equacoes) {
    const lados = eq.split('=');
    if (lados.length !== 2) return null;
    const linha = [];
    for (const v of vars) {
      // coeficiente de v no lado esquerdo (termo simples)
      const re = new RegExp('([+-]?\\s*\\d*(?:[.,]\\d+)?)\\s*\\*?\\s*' + v + '\\b', 'i');
      const mm = lados[0].match(re);
      if (!mm) { linha.push(0); continue; }
      const c = mm[1].replace(/\s/g, '').replace(',', '.');
      linha.push(c === '' || c === '+' ? 1 : c === '-' ? -1 : Number(c));
    }
    const resto = lados[0].replace(new RegExp('[+-]?\\s*\\d*(?:[.,]\\d+)?\\s*\\*?\\s*[' + vars.join('') + ']\\b', 'gi'), '');
    if (!/^[+\-\s\d.,]*$/.test(resto)) return null;
    const constante = resto.replace(/\s/g, '') ? Number(resto.replace(/\s/g, '').replace(',', '.')) : 0;
    const dir = Number(lados[1].trim().replace(',', '.'));
    if (!Number.isFinite(dir) || !Number.isFinite(constante)) return null;
    A.push(linha); B.push(dir - constante);
  }
  if (Math.abs(math.det(A)) < 1e-12) {
    return { tipoCalculo: 'sistema', vars, semSolucaoUnica: true };
  }
  const sol = math.lusolve(A, B).map((l) => l[0]);
  return { tipoCalculo: 'sistema', vars, solucao: sol };
}

function extrairEstatistica(texto) {
  const norm = normalizarFrase(texto);
  const m = norm.match(/\b(media|mediana|desvio padrao|variancia|moda)\b(?:\s+(?:de|dos numeros|de numeros))?\s*:?\s*([\d.,\s;e]+)/);
  if (!m) return null;
  const nums = m[2].split(/[;,\s]+|\be\b/).filter(Boolean)
    .map((s) => Number(s.replace(',', '.')));
  if (nums.length < 2 || nums.length > 100 || nums.some((n) => !Number.isFinite(n))) return null;
  const tipo = m[1];
  let resultado;
  if (tipo === 'media') resultado = math.mean(nums);
  else if (tipo === 'mediana') resultado = math.median(nums);
  else if (tipo === 'desvio padrao') resultado = math.std(nums, 'uncorrected');
  else if (tipo === 'variancia') resultado = math.variance(nums, 'uncorrected');
  else {
    const moda = math.mode(nums);
    resultado = Array.isArray(moda) ? moda : [moda];
    return { tipoCalculo: 'estatistica', medida: tipo, nums, resultadoTexto: resultado.map(fmt).join(', ') };
  }
  return { tipoCalculo: 'estatistica', medida: tipo, nums, resultado };
}

// --- Expressao cientifica (trig/log/exp/raiz) e equacao numerica ---
function extrairExpressaoCientifica(texto) {
  const t = String(texto).trim()
    .replace(new RegExp('^(' + NOME_BOT_COM_DIGITOS + '[,:\\s]+)', 'i'), '')
    .replace(/^(quanto\s+(é|e|da|dá)|calcula|calcule|resolve|resolva)\s+/i, '')
    .replace(/\?+\s*$/, '').trim();
  if (!/\b(sen|sin|cos|tg|tan|log|ln|sqrt|raiz|exp)\b|√|π|\bpi\b/i.test(t)) return null;
  let expr = t.replace(/raiz\s+de\s+/i, 'sqrt').replace(/√\s*\(?([\d.,]+)\)?/, 'sqrt($1)');
  const graus = expr.match(/^(sen|sin|cos|tg|tan)\s*\(?\s*(-?\d+(?:[.,]\d+)?)\s*(?:graus|°)\s*\)?$/i);
  if (graus) {
    const fn = { sen: 'sin', sin: 'sin', cos: 'cos', tg: 'tan', tan: 'tan' }[graus[1].toLowerCase()];
    const rad = Number(graus[2].replace(',', '.')) * Math.PI / 180;
    return { tipoCalculo: 'cientifica', expressao: graus[1].toLowerCase() + '(' + graus[2] + '°)',
      resultado: Math[fn](rad) };
  }
  if (/[a-z]/i.test(expr.replace(/\b(sen|sin|cos|tg|tan|log2|log10|log|ln|sqrt|exp|pi|e)\b/gi, ''))) return null;
  const f = compilar(expr);
  if (!f) return null;
  const resultado = f.avaliar(0);
  if (!Number.isFinite(resultado)) return null;
  return { tipoCalculo: 'cientifica', expressao: embelezar(f.texto), resultado };
}

function extrairEquacaoNumerica(texto) {
  const t = String(texto).trim()
    .replace(new RegExp('^(' + NOME_BOT_COM_DIGITOS + '[,:\\s]+)?(resolve|resolva|calcule|equa[çc][ãa]o)[:\\s]*', 'i'), '')
    .replace(/\?+\s*$/, '').trim();
  const lados = t.split('=');
  if (lados.length !== 2 || !/x/i.test(t)) return null;
  const esq = compilar(lados[0]); const dir = compilar(lados[1]);
  if (!esq || !dir) return null;
  const g = (x) => esq.avaliar(x) - dir.avaliar(x);
  const raizes = [];
  const N = 4000, MIN = -100, MAX = 100;
  let xAnt = MIN, gAnt = g(xAnt);
  for (let i = 1; i <= N; i++) {
    const x = MIN + (MAX - MIN) * i / N;
    const gx = g(x);
    if (Number.isFinite(gAnt) && Number.isFinite(gx) && gAnt !== 0 && Math.sign(gAnt) !== Math.sign(gx)) {
      let a = xAnt, b = x, ga = gAnt;
      for (let k = 0; k < 80; k++) {
        const m = (a + b) / 2, gm = g(m);
        if (!Number.isFinite(gm)) break;
        if (Math.sign(gm) === Math.sign(ga)) { a = m; ga = gm; } else b = m;
      }
      const raiz = (a + b) / 2;
      if (Math.abs(g(raiz)) < 1e-6 && !raizes.some((r) => Math.abs(r - raiz) < 1e-4)) raizes.push(raiz);
    }
    if (gx === 0 && !raizes.some((r) => Math.abs(r - x) < 1e-4)) raizes.push(x);
    xAnt = x; gAnt = gx;
  }
  if (!raizes.length) return null;
  return { tipoCalculo: 'equacao-numerica', equacao: embelezar(t), raizes: raizes.sort((a, b) => a - b) };
}

// Com palavra-chave propria (derivada/limite/matriz...): roda antes da
// equacao simples da primeira camada, senao "derivada de x^2 em x = 3"
// viraria a equacao x = 3.
function limparPedido(texto) {
  // Aspas em volta do pedido inteiro ("derivada de x^3+2x...") sao
  // enfeite de quem digitou/copiou, nao parte da conta.
  let t = String(texto || '').trim();
  for (let i = 0; i < 3; i++) {
    const semAspas = t.replace(/^["'“”‘’«»]+\s*/, '').replace(/\s*["'“”‘’«»]+$/, '').trim();
    if (semAspas === t) break;
    t = semAspas;
  }
  return t
    .replace(/\b(passo a passo|detalhad\w*|explicando( bem)?|mostrando a conta|bem explicado)\b/gi, '')
    .replace(/\s+/g, ' ').trim();
}
function extrairCalculoAvancadoPalavraChave(texto) {
  const t = limparPedido(texto);
  if (t.length > 600) return null;
  return extrairDerivada(t) || extrairIntegralAvancada(t) || extrairLimite(t) ||
    extrairMatriz(t) || extrairSistema(t) || extrairEstatistica(t);
}
function extrairCalculoAvancado(texto) {
  const t = limparPedido(texto);
  if (t.length > 600) return null;
  return extrairCalculoAvancadoPalavraChave(t) ||
    extrairEquacaoNumerica(t) || extrairExpressaoCientifica(t);
}

function respostaAvancada(c) {
  if (!c) return '';
  switch (c.tipoCalculo) {
    case 'derivada':
      return '🧮 f(x) = ' + c.funcao + ' → f\'(x) = ' + c.derivada +
        (c.ponto !== undefined ? '; em x = ' + fmt(c.ponto) + ', f\'(' + fmt(c.ponto) + ') = ' + fmt(c.valor) : '') + '.';
    case 'integral-avancada':
      return '🧮 ∫ de ' + (c.aTexto || fmt(c.a)) + ' a ' + (c.bTexto || fmt(c.b)) + ' de (' + c.integrando + ') dx ≈ ' + fmt(c.resultado) + '.';
    case 'integral-indefinida':
      return '🧮 ∫ (' + c.integrando + ') dx = ' + c.primitiva + '.';
    case 'limite': {
      const destino = Number.isFinite(c.ponto) ? fmt(c.ponto) : (c.ponto > 0 ? '∞' : '-∞');
      if (c.naoExiste) return '🧮 O limite de ' + c.funcao + ' quando x → ' + destino +
        ' não existe: pela esquerda dá ' + fmt(c.esquerda.valor ?? (c.esquerda.infinito > 0 ? Infinity : -Infinity)) +
        ' e pela direita ' + fmt(c.direita.valor ?? (c.direita.infinito > 0 ? Infinity : -Infinity)) + '.';
      return '🧮 lim (x → ' + destino + ') ' + c.funcao + ' = ' +
        (c.infinito ? (c.infinito > 0 ? '∞' : '-∞') : fmt(c.valor)) + '.';
    }
    case 'determinante':
      return '🧮 det' + fmtMatriz(c.matriz) + ' = ' + fmt(c.resultado) + '.';
    case 'matriz-inversa':
      return c.semInversa
        ? '🧮 A matriz ' + fmtMatriz(c.matriz) + ' não tem inversa (determinante zero).'
        : '🧮 Inversa de ' + fmtMatriz(c.matriz) + ' = ' + fmtMatriz(c.resultado) + '.';
    case 'matriz-produto':
      return '🧮 ' + fmtMatriz(c.a) + ' × ' + fmtMatriz(c.b) + ' = ' + fmtMatriz(c.resultado) + '.';
    case 'sistema':
      return c.semSolucaoUnica
        ? '🧮 Esse sistema não tem solução única (determinante zero: ou nenhuma, ou infinitas).'
        : '🧮 ' + c.vars.map((v, i) => v + ' = ' + fmt(c.solucao[i])).join(', ') + '.';
    case 'estatistica':
      return '🧮 ' + ({ media: 'média', 'desvio padrao': 'desvio padrão', variancia: 'variância' }[c.medida] || c.medida) + ' de ' + c.nums.map(fmt).join(', ') + ' = ' +
        (c.resultadoTexto || fmt(c.resultado)) + '.';
    case 'equacao-numerica':
      return '🧮 ' + c.equacao + ' → ' + c.raizes.map((r) => 'x = ' + fmt(r)).join(' ou ') + '.';
    case 'cientifica':
      return '🧮 ' + c.expressao + ' = ' + fmt(c.resultado) + '.';
    default: return '';
  }
}

module.exports = { extrairCalculoAvancado, extrairCalculoAvancadoPalavraChave, respostaAvancada, compilar, fmt };
