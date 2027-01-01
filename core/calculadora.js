// core/calculadora.js
// Calculadora local deterministica do Jarves (extraida de core/contrato.js,
// etapa 1 do item 7: quebrar gigantes). Conta pura no codigo, zero token,
// sem eval e sem calculadora externa. core/contrato.js reexporta tudo daqui,
// entao quem importava do contrato nao percebe a mudanca.

const { normalizarFrase, NOME_BOT_COM_DIGITOS } = require('./texto'); // Nome do bot mora em core/texto.js
const avancada = require('./calculadora-avancada'); // Segunda camada: mathjs (derivada/matriz/estatistica) + numericos

// --- Matematica deterministica (conta pura, zero token) ---

function tokenizarExpressao(expr) {
  const tokens = [];
  let i = 0;
  const s = String(expr).replace(/\s+/g, '');
  while (i < s.length) {
    const resto = s.slice(i);
    let m = resto.match(/^\d{1,3}(?:\.\d{3})+(?:,\d+)?|^\d+(?:[.,]\d+)?/);
    if (m) {
      let num = m[0];
      if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(num)) num = num.replace(/\./g, '').replace(',', '.');
      else num = num.replace(',', '.');
      tokens.push({ tipo: 'num', valor: parseFloat(num) });
      i += m[0].length;
      continue;
    }
    if ('+-*/%^()'.includes(s[i])) { tokens.push({ tipo: s[i] }); i++; continue; }
    return null;
  }
  return tokens;
}

// Parser recursivo seguro (sem eval): + - * / % ^ parenteses, unario.
function avaliarExpressao(expr) {
  const tokens = tokenizarExpressao(expr);
  if (!tokens || !tokens.length) return null;
  let pos = 0;
  const atual = () => tokens[pos];
  function primario() {
    const t = atual();
    if (!t) throw new Error('fim');
    if (t.tipo === 'num') { pos++; return t.valor; }
    if (t.tipo === '(') {
      pos++;
      const v = soma();
      if (!atual() || atual().tipo !== ')') throw new Error('parentese');
      pos++;
      return v;
    }
    if (t.tipo === '-') { pos++; return -primario(); }
    if (t.tipo === '+') { pos++; return primario(); }
    throw new Error('token');
  }
  function potencia() {
    let base = primario();
    while (atual() && atual().tipo === '^') { pos++; base = Math.pow(base, primario()); }
    return base;
  }
  function produto() {
    let v = potencia();
    while (atual() && ['*', '/', '%'].includes(atual().tipo)) {
      const op = atual().tipo; pos++;
      const dir = potencia();
      if ((op === '/' || op === '%') && dir === 0) throw new Error('zero');
      v = op === '*' ? v * dir : op === '/' ? v / dir : v % dir;
    }
    return v;
  }
  function soma() {
    let v = produto();
    while (atual() && (atual().tipo === '+' || atual().tipo === '-')) {
      const op = atual().tipo; pos++;
      v = op === '+' ? v + produto() : v - produto();
    }
    return v;
  }
  try {
    const resultado = soma();
    if (pos !== tokens.length || !isFinite(resultado)) return null;
    return resultado;
  } catch (_) {
    return null;
  }
}

function formatarNumero(v) {
  const arredondado = Math.round(v * 1e10) / 1e10;
  return arredondado.toLocaleString('pt-BR', { maximumFractionDigits: 10 });
}

// Extrai conta pura da mensagem: "quanto e 17 x 24", "17 vezes 24",
// "20% de 150", "(3+4)*5". Devolve { expressao, resultado } ou null.
function extrairContaPura(texto) {
  let t = String(texto || '').trim()
    .replace(/^["“”']|["“”']$/g, '')
    .replace(new RegExp(String.raw`^\s*(${NOME_BOT_COM_DIGITOS}|jarvis|jarves)[,:]?\s+`, 'i'), '')
    .replace(/\?+\s*$/, '').trim();
  const norm = normalizarFrase(t);
  // Percentual: "20% de 150" / "quanto e 20 por cento de 150"
  let m = norm.match(/^(?:quanto e\s+|calcula\s+|calcule\s+)?(\d+(?:[.,]\d+)?)\s*(?:%|por cento)\s+de\s+(\d+(?:[.,]\d+)?)$/);
  if (m) {
    const pct = parseFloat(m[1].replace(',', '.'));
    const base = parseFloat(m[2].replace(',', '.'));
    return { expressao: `${formatarNumero(pct)}% de ${formatarNumero(base)}`, resultado: (pct / 100) * base };
  }
  t = t.replace(/^(quanto\s+(é|e|da|dá)|calcula|calcule|resolve|resolva)\s+/i, '').trim();
  t = t.replace(/\bvezes\b/gi, '*').replace(/[x×]/gi, '*').replace(/÷/g, '/')
    .replace(/\bdividido por\b/gi, '/').replace(/\bmais\b/gi, '+').replace(/\bmenos\b/gi, '-');
  if (!/^[\d\s.,+\-*/%^()]+$/.test(t)) return null;
  if (!/\d/.test(t) || !/[+\-*/%^]/.test(t.replace(/^-/, ''))) return null;
  const resultado = avaliarExpressao(t);
  if (resultado === null) return null;
  const expressao = t.replace(/\s+/g, ' ').trim()
    .replace(/\*/g, '×').replace(/\//g, '÷');
  return { expressao, resultado };
}

// ---------- Motor matematico local deterministico (sem eval) ----------
// Aritmetica, fracoes, equacao linear/quadratica simples, integral
// polinomial definida e simplificacoes classicas. Le o pedido LITERAL:
// x-5x+6 e linear (nao inventa expoente), x^2 e x² sao a mesma coisa,
// aspas ao redor do pedido sao ignoradas. LLM so explica o conferido.
function normalizarPedidoMatematica(texto) {
  return String(texto || '')
    .replace(/[“”«»]/g, '"')
    .replace(new RegExp(String.raw`^\s*(${NOME_BOT_COM_DIGITOS}[,:\s]+)?["']\s*`, 'i'), '')
    .replace(/\s*["']\s*$/i, '')
    .replace(/\^2\b/g, '²').replace(/\^3\b/g, '³').replace(/\^(\d+)/g, '^$1')
    .replace(/[−–]/g, '-')
    .trim();
}
function fmtNum(n) {
  if (Number.isInteger(n)) return String(n);
  return String(Math.round(n * 10000) / 10000).replace('.', ',');
}
// Polinomio em x: mapa expoente->coeficiente. null se nao for polinomio simples.
function parsePolinomio(expr) {
  let e = String(expr || '').replace(/\s+/g, '').replace(/,/g, '.')
    .replace(/x²/g, 'x^2').replace(/x³/g, 'x^3').replace(/\*/g, '');
  if (!e || /[^0-9xX.+\-^/()]/.test(e) || /[()]/.test(e)) return null;
  e = e.replace(/(\d)x/gi, '$1x');
  const termos = e.match(/[+-]?[^+-]+/g);
  if (!termos || termos.join('') !== e) return null;
  const coef = {};
  for (const termo of termos) {
    const m = termo.match(/^([+-]?\d*(?:\.\d+)?)(?:x(?:\^(\d+))?)?$/i);
    if (!m || (m[1] === '' && !/x/i.test(termo))) return null;
    const c = m[1] === '' || m[1] === '+' ? 1 : m[1] === '-' ? -1 : Number(m[1]);
    const exp = /x/i.test(termo) ? (m[2] ? Number(m[2]) : 1) : 0;
    if (exp > 6) return null;
    coef[exp] = (coef[exp] || 0) + c;
  }
  return coef;
}
function fmtPolinomio(coef) {
  const partes = [];
  for (const exp of Object.keys(coef).map(Number).sort((a, b) => b - a)) {
    const c = coef[exp];
    if (!c) continue;
    const abs = Math.abs(c);
    const coefTxt = abs === 1 ? ''
      : (abs < 1 && Number.isInteger(Math.round(1 / abs)) && Math.abs(1 / abs - Math.round(1 / abs)) < 1e-9
        ? '(1/' + Math.round(1 / abs) + ')' : fmtNum(abs));
    const base = exp === 0 ? fmtNum(abs)
      : coefTxt + 'x' + (exp > 1 ? String(exp).replace(/2/g, '²').replace(/3/g, '³') : '');
    partes.push((partes.length ? (c < 0 ? ' - ' : ' + ') : (c < 0 ? '-' : '')) + base);
  }
  return partes.join('') || '0';
}
function extrairIntegral(texto) {
  const limpo = normalizarPedidoMatematica(texto);
  const m = limpo.match(/integral\s+(?:definida\s+)?de\s+(.+?)\s+de\s+(-?\d+(?:[.,]\d+)?)\s+a\s+(-?\d+(?:[.,]\d+)?)/i);
  if (!m) return null;
  const coef = parsePolinomio(m[1].replace(/\bdx\b/gi, ''));
  if (!coef) return null;
  const a = Number(m[2].replace(',', '.'));
  const b = Number(m[3].replace(',', '.'));
  const primitiva = {};
  for (const [exp, c] of Object.entries(coef)) primitiva[Number(exp) + 1] = c / (Number(exp) + 1);
  const F = (v) => Object.entries(primitiva)
    .reduce((soma, [exp, c]) => soma + c * Math.pow(v, Number(exp)), 0);
  return {
    tipoCalculo: 'integral', integrando: fmtPolinomio(coef),
    primitiva: fmtPolinomio(primitiva), a, b, resultado: F(b) - F(a)
  };
}
function extrairEquacao(texto) {
  const limpo = normalizarPedidoMatematica(texto)
    .replace(new RegExp(String.raw`^(${NOME_BOT_COM_DIGITOS}[,:\s]+)?(resolve|resolva|calcule|mostrando a conta|equa[çc][ãa]o)[:\s]*`, 'i'), '')
    .replace(/\bmostrando a conta\b/gi, '').trim();
  const m = limpo.match(/([0-9xX²³^+\-.,\s*]+)=([0-9xX²³^+\-.,\s*]+)/);
  if (!m || !/x/i.test(m[1] + m[2])) return null;
  const esq = parsePolinomio(m[1]);
  const dir = parsePolinomio(m[2]);
  if (!esq || !dir) return null;
  const coef = { ...esq };
  for (const [exp, c] of Object.entries(dir)) coef[exp] = (coef[exp] || 0) - c;
  const grau = Math.max(...Object.keys(coef).map(Number).filter((e) => coef[e]));
  if (grau > 2 || grau < 1) return null;
  const A = coef[2] || 0; const B = coef[1] || 0; const C = coef[0] || 0;
  let raizes;
  if (grau === 1) raizes = [-C / B];
  else {
    const delta = B * B - 4 * A * C;
    if (delta < 0) return { tipoCalculo: 'equacao', equacao: fmtPolinomio(coef) + ' = 0', semRaizReal: true, delta };
    raizes = delta === 0 ? [-B / (2 * A)]
      : [(-B - Math.sqrt(delta)) / (2 * A), (-B + Math.sqrt(delta)) / (2 * A)];
  }
  return { tipoCalculo: 'equacao', equacao: fmtPolinomio(coef) + ' = 0', raizes, grau };
}
function extrairSimplificacao(texto) {
  const limpo = normalizarPedidoMatematica(texto).replace(/\s+/g, '');
  // (a²-b²)/(a-b) = a+b ; (a²-b²)/(a+b) = a-b ; (X)/(X) = 1
  let m = limpo.match(/\(([a-z])²-([a-z])²\)\/\(([a-z])([+-])([a-z])\)/i);
  if (m && m[1] === m[3] && m[2] === m[5]) {
    const sinal = m[4] === '-' ? '+' : '-';
    return { tipoCalculo: 'simplificacao', resultadoTexto: m[1] + ' ' + sinal + ' ' + m[2],
      condicao: m[1] + ' ' + m[4] + ' ' + m[2] + ' ≠ 0' };
  }
  m = limpo.match(/\(([^()]+)\)\/\(\1\)/);
  if (m) return { tipoCalculo: 'simplificacao', resultadoTexto: '1', condicao: m[1] + ' ≠ 0' };
  // Fracao numerica: simplifica 6/8
  if (/simplifica/i.test(texto)) {
    m = limpo.match(/(\d+)\/(\d+)/);
    if (m && Number(m[2]) !== 0) {
      const mdc = (x, y) => (y ? mdc(y, x % y) : x);
      const d = mdc(Number(m[1]), Number(m[2]));
      return { tipoCalculo: 'simplificacao', resultadoTexto: (Number(m[1]) / d) + '/' + (Number(m[2]) / d) };
    }
  }
  return null;
}
const FORMULAS_CONHECIDAS = [
  { re: /\b(e\s*=\s*mc|formula de einstein|fórmula de einstein|equivalencia massa|massa-energia)/i,
    texto: 'E = mc²: a energia (E) é a massa (m) vezes a velocidade da luz (c) ao quadrado. É a equivalência massa-energia de Einstein: massa pode virar energia e vice-versa, e como c² é enorme, pouca massa rende muita energia.' }
];

// Fibonacci deterministico (BigInt, zero token, sem fonte): termo N,
// primeiros N termos e termos com ate N digitos. Teto pra nao virar
// parede infinita no WhatsApp.
function extrairFibonacci(texto) {
  const t = normalizarFrase(texto);
  if (!/\bfibonacci\b/.test(t)) return null;
  let m = t.match(/primeiros?\s+(\d+)\s+termos?/) ||
    t.match(/fibonacci\s+ate\s+(?:o\s+)?termo\s+(\d+)/);
  if (m) {
    const n = Number(m[1]);
    if (n > 200) return { tipoCalculo: 'fibonacci', erro: 'Primeiros termos eu listo ate 200 de uma vez. Pede um numero menor ou um termo especifico.' };
    const termos = [];
    let a = 0n; let b = 1n;
    for (let i = 0; i < n; i++) { termos.push(a.toString()); const c = a + b; a = b; b = c; }
    return { tipoCalculo: 'fibonacci', modo: 'primeiros', n, termos };
  }
  m = t.match(/ate\s+(\d+)\s+digitos?/) || t.match(/com\s+(?:ate\s+)?(\d+)\s+digitos?/);
  if (m) {
    const digitos = Number(m[1]);
    if (digitos > 50) return { tipoCalculo: 'fibonacci', erro: 'Ate 50 digitos eu listo os termos. Acima disso pede um termo especifico, tipo Fibonacci de 500.' };
    const termos = [];
    let a = 0n; let b = 1n;
    while (a.toString().length <= digitos) { termos.push(a.toString()); const c = a + b; a = b; b = c; }
    return { tipoCalculo: 'fibonacci', modo: 'digitos', digitos, termos };
  }
  m = t.match(/termo\s+(\d+)/) || t.match(/(\d+)\s*(?:o|º)?\s*termo/) ||
    t.match(/fibonacci\s+(?:de\s+|do\s+)?(\d+)/) || t.match(/f\s*\(\s*(\d+)\s*\)/);
  if (m) {
    const n = Number(m[1]);
    if (n > 10000) return { tipoCalculo: 'fibonacci', erro: 'Termo de Fibonacci eu calculo ate o 10000. Pede um menor.' };
    let a = 0n; let b = 1n;
    for (let i = 0; i < n; i++) { const c = a + b; a = b; b = c; }
    return { tipoCalculo: 'fibonacci', modo: 'termo', n, valor: a.toString() };
  }
  return null;
}

function extrairCalculoDeterministico(textoBruto) {
  // Aspas em volta do pedido inteiro nao sao parte da conta
  // (print: "\"derivada de x^3+2x passo a passo\"" caia no modelo).
  let texto = String(textoBruto || '').trim();
  for (let i = 0; i < 3; i++) {
    const semAspas = texto.replace(/^["'“”‘’«»]+\s*/, '').replace(/\s*["'“”‘’«»]+$/, '').trim();
    if (semAspas === texto) break;
    texto = semAspas;
  }
  // Primeira camada (codigo nosso) primeiro; biblioteca so onde ela
  // nao alcanca (derivada, matriz, limite, sistema, estatistica...).
  const fibonacci = extrairFibonacci(texto);
  if (fibonacci) return fibonacci;
  const conta = extrairContaPura(texto);
  if (conta) return { tipoCalculo: 'conta', ...conta };
  return extrairIntegral(texto) || avancada.extrairCalculoAvancadoPalavraChave(texto) ||
    extrairEquacao(texto) || extrairSimplificacao(texto) ||
    avancada.extrairCalculoAvancado(texto);
}
function respostaMatematica(calculo) {
  if (!calculo) return '';
  if (calculo.tipoCalculo === 'conta') return respostaConta(calculo);
  if (calculo.tipoCalculo === 'fibonacci') {
    if (calculo.erro) return '🧮 ' + calculo.erro;
    if (calculo.modo === 'termo') return '🧮 Fibonacci: F(' + calculo.n + ') = ' + calculo.valor;
    if (calculo.modo === 'primeiros') {
      return '🧮 Primeiros ' + calculo.n + ' termos de Fibonacci: ' + calculo.termos.join(', ');
    }
    return '🧮 Fibonacci com ate ' + calculo.digitos + ' digitos (' + calculo.termos.length +
      ' termos): ' + calculo.termos.join(', ');
  }
  if (calculo.tipoCalculo === 'integral') {
    return '🧮 ∫ de ' + fmtNum(calculo.a) + ' a ' + fmtNum(calculo.b) + ' de (' + calculo.integrando +
      ') dx: primitiva ' + calculo.primitiva + ', avaliada nos limites dá ' + fmtNum(calculo.resultado) + '.';
  }
  if (calculo.tipoCalculo === 'equacao') {
    if (calculo.semRaizReal) return '🧮 ' + calculo.equacao + ' não tem raiz real (Δ = ' + fmtNum(calculo.delta) + ' < 0).';
    const rs = calculo.raizes.map((r) => 'x = ' + fmtNum(r)).join(' ou ');
    return '🧮 ' + calculo.equacao + ' → ' + rs + '.';
  }
  const avancadaTexto = avancada.respostaAvancada(calculo);
  if (avancadaTexto) return avancadaTexto;
  if (calculo.tipoCalculo === 'simplificacao') {
    return '🧮 Simplificando: ' + calculo.resultadoTexto +
      (calculo.condicao ? ' (vale quando ' + calculo.condicao + ')' : '') + '.';
  }
  return '';
}

function respostaConta(conta) {
  return `🧮 ${conta.expressao} = ${formatarNumero(conta.resultado)}`;
}

module.exports = {
  extrairContaPura,
  avaliarExpressao,
  respostaConta,
  extrairCalculoDeterministico,
  respostaMatematica,
  normalizarPedidoMatematica,
  parsePolinomio,
  formatarNumero,
  FORMULAS_CONHECIDAS
};
