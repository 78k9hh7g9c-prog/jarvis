// core/contrato.js
// Contrato unico de entrada/saida da conversa. E AQUI que se decide,
// num lugar so: tipo de conteudo, formato e orcamento (tokens de saida,
// caracteres, contexto). Nenhum modulo decide isso por conta propria.
//
// Regra de precedencia (a raiz dos sequestros de contexto):
// intencao explicita da mensagem ATUAL vence qualquer contexto ativo
// (financeiro, obra, assunto factual). Contexto so entra em
// continuacao ambigua ("fala mais", "e o elenco?", "e ainda tem...?").
//
// Tipos: generico | leve | conceito | factual | codigo | matematica | modulo | memoria | continuacao
// - continuacao: continuar a propria explicacao dele (citada antiga,
//   encaminhada da explicacao, fio grupo->PV): citada/fio dizem o
//   assunto; assunto com pasta (assuntos/) confere a fonte principal
//   oficial e corrige detalhe desatualizado, sem recusa de fonte.
// - memoria: meta-conversa sobre a propria memoria/conversa dele
//   ("lembra da conversa de ontem?"): a fonte e a memoria interna
//   (curta/janela das 10/fatos/temas), nunca busca web nem recusa
//   de fonte. Comentario curto citando fala dele e leve/meta.
// - generico: papo obvio, resposta pronta, zero token.
// - leve: opiniao/conselho/criativo, sem fato novo.
// - conceito: conceito estavel (promise, fotossintese, buraco negro):
//   explica sem fonte; nome/data/numero ATUAL nao entra aqui, isso e
//   factual e exige fonte.
// - factual: fato verificavel/atual ou continuacao de assunto ativo:
//   busca primeiro, responde so com base, porta de saida confere.
// - codigo: escrever/corrigir/explicar codigo, teto folgado, bloco
//   protegido de qualquer pos-ajuste.
// - matematica: conta pura e deterministica no codigo (zero token);
//   conta com passo a passo (integral, bhaskara) vai pro modelo com
//   formato de matematica/LaTeX legivel.
// - modulo: financeiro/obra/download/letra/resumo/audio com dono
//   proprio; o contrato so reconhece e nao deixa outro contexto roubar.

const pistas = require('./pistas');
const segmentos = require('../linguagens/segmentos');
const assuntos = require('../assuntos'); // Pastas de assuntos: fonte oficial/precisao por tema

const { normalizar, semVocativo } = pistas;

// Orcamento unico por tipo. Leve normal em faixa confortavel (550),
// codigo/detalhado maior; nada volta a ser textao padrao.
const ORCAMENTOS = {
  generico: { maxTokens: 0, contextoChars: 0 },
  matematica: { maxTokens: 0, contextoChars: 0 },
  'matematica-modelo': { maxTokens: 700, contextoChars: 600 },
  leve: { maxTokens: 550, contextoChars: 600 },
  'leve-detalhado': { maxTokens: 900, contextoChars: 900 },
  conceito: { maxTokens: 550, contextoChars: 800 },
  'conceito-detalhado': { maxTokens: 1200, contextoChars: 1000 },
  codigo: { maxTokens: 900, contextoChars: 1000 },
  'codigo-detalhado': { maxTokens: 1400, contextoChars: 1200 },
  continuacao: { maxTokens: 700, contextoChars: 3000 },
  'continuacao-detalhado': { maxTokens: 1200, contextoChars: 3500 },
  memoria: { maxTokens: 550, contextoChars: 3500 },
  'memoria-detalhado': { maxTokens: 900, contextoChars: 3500 },
  factual: { maxTokens: 450, contextoChars: 3500 },
  'factual-detalhado': { maxTokens: 1200, contextoChars: 3500 },
  modulo: { maxTokens: 0, contextoChars: 0 }
};

function orcamentoPara(tipo, detalhado, matematicaDeterministica) {
  if (tipo === 'matematica') {
    return matematicaDeterministica ? ORCAMENTOS.matematica : ORCAMENTOS['matematica-modelo'];
  }
  const chave = detalhado && ORCAMENTOS[tipo + '-detalhado'] ? tipo + '-detalhado' : tipo;
  return ORCAMENTOS[chave] || ORCAMENTOS.leve;
}

function ehDetalhado(texto) {
  return /\b(detalha|detalhad\w*|aprofund\w*|completo|completa|tudo sobre|passo a passo|bem explicado|explica bem)\b/
    .test(normalizar(texto));
}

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
    .replace(/^\s*(jarv\w*|jarvis|jarves)[,:]?\s+/i, '')
    .replace(/\?+\s*$/, '').trim();
  const norm = normalizar(t);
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
    .replace(/^\s*(jarv\w*[,:\s]+)?["']\s*/i, '')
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
    .replace(/^(jarv\w*[,:\s]+)?(resolve|resolva|calcule|mostrando a conta|equa[çc][ãa]o)[:\s]*/i, '')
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
function extrairCalculoDeterministico(texto) {
  const conta = extrairContaPura(texto);
  if (conta) return { tipoCalculo: 'conta', ...conta };
  return extrairIntegral(texto) || extrairEquacao(texto) || extrairSimplificacao(texto);
}
function respostaMatematica(calculo) {
  if (!calculo) return '';
  if (calculo.tipoCalculo === 'conta') return respostaConta(calculo);
  if (calculo.tipoCalculo === 'integral') {
    return '🧮 ∫ de ' + fmtNum(calculo.a) + ' a ' + fmtNum(calculo.b) + ' de (' + calculo.integrando +
      ') dx: primitiva ' + calculo.primitiva + ', avaliada nos limites dá ' + fmtNum(calculo.resultado) + '.';
  }
  if (calculo.tipoCalculo === 'equacao') {
    if (calculo.semRaizReal) return '🧮 ' + calculo.equacao + ' não tem raiz real (Δ = ' + fmtNum(calculo.delta) + ' < 0).';
    const rs = calculo.raizes.map((r) => 'x = ' + fmtNum(r)).join(' ou ');
    return '🧮 ' + calculo.equacao + ' → ' + rs + '.';
  }
  if (calculo.tipoCalculo === 'simplificacao') {
    return '🧮 Simplificando: ' + calculo.resultadoTexto +
      (calculo.condicao ? ' (vale quando ' + calculo.condicao + ')' : '') + '.';
  }
  return '';
}

function respostaConta(conta) {
  return `🧮 ${conta.expressao} = ${formatarNumero(conta.resultado)}`;
}

// --- Sinais de intencao explicita ---

const RE_MATEMATICA_MODELO = /\b(integral|derivada|bhaskara|equacao|inequacao|logaritmo|fatoracao|simplifica|matriz|probabilidade|geometria|trigonometria|seno|cosseno|tangente|limite|teorema|demonstra|algebra|calculo)\b|[∫∑√]|\bx\s*[²³^]\s*[-+−]|\bresolve\b[^.?!]*=/;
const RE_CODIGO_PEDIDO = /\b(faz|faca|cria|crie|escreve|escreva|monta|implementa|gera|corrige|corrija|conserta|debug|refatora)\b[^.?!]{0,60}\b(funcao|function|codigo|script|programa|classe|metodo|algoritmo|query|sql|regex|componente|api|endpoint)\b|\b(corrige|conserta|o que (ta|esta) errado|erro (de|nesse|neste|no))\b[^.?!]{0,40}\b(codigo|script|funcao)\b|```/;
const RE_CODIGO_TRECHO = /\b(const|let|var|function|return|console\.log|require\(|module\.exports|def\s+\w+\s*\(|class\s+\w+|import\s+\w+\s+from)\b|=>|===|!==/;
const RE_CONCEITO_CODIGO = /\b(promise|async|await|closure|callback|hoisting|escopo|variavel|array|objeto|loop|recursao|pilha|fila|arvore|grafo|hash|cache|api|http|json|banco de dados|servidor|framework|biblioteca)\b/;
const RE_ATUAL = /\b(hoje|agora|atual|atualmente|ultimas?|noticia|aconteceu|preco|cotacao|quanto (custa|vale|esta)|presidente|governador|prefeito|elenco|temporada|episodio|estreia|lancamento|onde assistir|nota|imdb|ranking|populacao|temperatura|previsao)\b/;
const RE_FACTUAL_EXPLICITO = /\b(quem (e|foi|era|sao|criou|inventou|descobriu|escreveu|dirigiu|fundou|ganhou)|quando (foi|aconteceu|nasceu|morreu|comecou|terminou|estreou|lancou)|onde (fica|foi|nasceu|aconteceu)|qual (e|foi|era) (o|a|os|as) (capital|presidente|nome|ano|data)|capital de|historia de|origem de|e verdade que|isso e verdade|confere (isso|pra mim)|pesquisa|busca|procura)\b/;
const RE_CONCEITO = /\b(o que (e|sao|significa)|como funciona|como se faz|para que serve|pra que serve|explica|explicar|definicao de|conceito de|diferenca entre|por que|porque)\b/;
const RE_MODULO = [
  ['financeiro', /\b(dolar|euro|real frente|cambio|moeda|cotacao|bitcoin|cripto|selic|ipca|cdi|ibovespa|bolsa de valores|acao|acoes|petr4|vale3|itub4)\b|\b[A-Z]{4}\d{1,2}\b/],
  ['obra', /\b(sinopse|elenco|temporadas?|episodios?|onde assistir)\b[^.?!]{0,50}\b(serie|filme|anime|manga|livro|novela)\b|\b(sinopse|resenha) (de|do|da|desse|dessa|disso)\b/],
  ['download', /\b(baixa|baixar|download|baixa ai)\b/],
  ['letra', /\b(letra (de|da|do)|manda a letra|traduz a letra)\b/],
  ['resumo', /\b(resume|resumir|resumo) (esse|este|o|a|isso|esse link|o link|o pdf|esse pdf|o documento)\b/],
  ['audio', /\b(transcreve|transcrever|traduz|resume) (esse|este|o) (audio|mp3)\b|que musica e essa\b/]
];
const RE_CONTINUACAO = /^(e|e ai|ainda|mas|entao|fala mais|conta mais|continua|segue|mais|e o|e a|e os|e as|tem|quem|qual|quais|quantos|quantas|quando|onde|como|por que|porque)\b/;
const RE_MEMORIA = /\b(lembra|lembrar|recorda|recordar)\b[^.?!]{0,40}\b(conversa|falamos|falei|falou|disse|dito|assunto|ontem|antes|de mim|da gente)\b|\b(consegue|conseguiria|voce|vc)\s+(lembrar|recordar)\b|\bo que (a gente|nos|eu|voce|vc|tu) (falou|falamos|conversou|conversamos|disse|discutiu|discutimos)\b|\bdo que (a gente|nos) (falou|falamos|conversou|conversamos)\b|\bconversa (de|do|da) (ontem|antes|outro dia)\b|\bqual (foi|era) o assunto\b|\b(sua|tua) memoria\b|\bo que voce (guarda|lembra|recorda)\b|\blembra de mim\b/;
// Comentario avaliativo curto sobre a resposta dele (meta-conversa):
// sem pergunta e sem sinal factual/referencial, e papo leve.
const RE_META_COMENTARIO = /^(olha|opa|eita|boa|boa essa|boa demais|mandou bem|gostei|adorei|verdade|pois e|exatamente|isso ai|isso mesmo|kkk+|haha+|rsrs+|sem textao|textao hein|respondeu sem textao|respondeu curto|respondeu rapido|agora sim|ai sim|perfeito|show|top|massa|legal)\b/;
const RE_REFERENCIAL = /\b(isso|disso|nisso|dele|dela|deles|delas|aquilo|daquilo|nele|nela)\b/;
// Continuacao da propria explicacao: "fale mais do que gostei",
// "queria a continuacao disso", "era um assunto sobre X".
const RE_CONTINUACAO_BASE = /\b(fala|fale|conta|conte) mais\b|\b(queria|quero|manda|me manda) (a )?continuacao\b|\bcontinua (isso|disso|dai|daqui|a explicacao|o assunto)\b|\bcontinuando (isso|disso|o assunto)\b|\bmais (disso|desse assunto|dessa explicacao)\b|\bdo que (eu )?gostei\b|\bera (um )?assunto (sobre|de)\b|\bo assunto era\b|\bera sobre\b/;
const RE_ASSUNTO_NOMEADO = /\bera (um )?assunto (sobre|de)\s+\S|\bo assunto era\s+\S/;
const RE_LEVE = /\b(o que (voce|vc|tu) acha|na sua opiniao|sua opiniao|voce prefere|me aconselha|conselho|o que (eu )?faco|devo|vale a pena eu|inventa|cria (uma? )?(historia|poema|piada|texto|frase|conto)|conta uma piada|me faz rir|estou (triste|cansad|feliz|ansios)|to (triste|cansad|feliz|ansios))\b/;

function montarContrato(tipo, extras = {}) {
  const detalhado = Boolean(extras.detalhado);
  const orcamento = orcamentoPara(tipo, detalhado, extras.matematicaDeterministica);
  return {
    tipo,
    // Compatibilidade com a camada de pistas/memoria (com/sem base).
    pista: tipo === 'factual' || tipo === 'modulo' ? 'factual'
      : tipo === 'generico' ? 'generico' : 'leve',
    formato: extras.formato || 'texto',
    modulo: extras.modulo || null,
    explicito: Boolean(extras.explicito),
    continuacao: Boolean(extras.continuacao),
    incerto: Boolean(extras.incerto),
    detalhado,
    exigeFonte: tipo === 'factual' || (tipo === 'modulo' && ['financeiro', 'obra'].includes(extras.modulo)),
    matematicaDeterministica: Boolean(extras.matematicaDeterministica),
    conta: extras.conta || null,
    respostaPronta: extras.respostaPronta || '',
    motivo: extras.motivo || tipo,
    orcamento
  };
}

// Classifica a mensagem atual. assuntoAtivo/textoCitado so pesam em
// continuacao ambigua; intencao explicita atual sempre vence.
// A pasta do assunto (assuntos/) e detectada a parte e anexada ao
// contrato: tecnico/conscienciologia conferem a fonte principal
// oficial mesmo em conceito/continuacao (citada antiga so diz o
// assunto, nao e verdade; pacote/termo desatualizado se corrige).
function classificarContrato(texto, opcoes = {}) {
  const contrato = classificarContratoInterno(texto, opcoes);
  const fio = opcoes.fioPV || null;
  // Roteamento por codigo na entrada: mensagem atual + citada + fio
  // PV (continuacao herda a pasta do fio) + foto/contexto decidem a
  // pasta antes de busca generica/modelo. Sem pasta: factual geral.
  const fonteOficial = assuntos.detectarAssunto(texto, {
    citada: [opcoes.textoCitado || (fio && fio.citada) || '',
      opcoes.contextoFoto || ''].filter(Boolean).join('\n'),
    assunto: (fio && fio.assunto) ||
      (opcoes.assuntoAtivo && opcoes.assuntoAtivo.assunto) || ''
  });
  // Generico/matematica/modulo com dono proprio nao consultam pasta.
  if (fonteOficial && !['generico', 'matematica', 'modulo', 'memoria'].includes(contrato.tipo)) {
    contrato.fonteOficial = fonteOficial;
  } else {
    contrato.fonteOficial = null;
  }
  return contrato;
}

function classificarContratoInterno(texto, opcoes = {}) {
  const bruto = String(texto || '').trim();
  const t = semVocativo(bruto);
  const detalhado = ehDetalhado(bruto);
  // Janela das 10 e lida sempre (RAM) pra contextualizar/classificar;
  // ela so decide em continuacao ambigua, nunca sequestra explicito.
  const janela = Array.isArray(opcoes.janela) ? opcoes.janela : [];
  const contextoForte = Boolean((opcoes.assuntoAtivo && opcoes.assuntoAtivo.assunto) ||
    String(opcoes.textoCitado || '').trim());
  const temContexto = contextoForte || janela.length > 0;

  // 1) Matematica deterministica (motor local, sem eval): zero token,
  // vence qualquer contexto. Integral polinomial, equacao simples,
  // fracao/simplificacao e aritmetica saem conferidas do codigo.
  const calculo = extrairCalculoDeterministico(bruto);
  if (calculo) {
    return montarContrato('matematica', {
      explicito: true, detalhado: false, matematicaDeterministica: true,
      conta: calculo, formato: 'matematica', motivo: 'calculo-' + calculo.tipoCalculo
    });
  }
  // 1b) Formula estavel conhecida (Einstein): conceito, sem fonte.
  const formula = FORMULAS_CONHECIDAS.find((f) => f.re.test(bruto) || f.re.test(t));
  if (formula) {
    return montarContrato('conceito', {
      explicito: true, detalhado, formato: 'latex', motivo: 'formula-conhecida',
      respostaPronta: formula.texto
    });
  }
  // 2) Codigo explicito (escrever/corrigir/trecho colado).
  if (RE_CODIGO_PEDIDO.test(t) || (RE_CODIGO_TRECHO.test(bruto) &&
      /\b(corrige|conserta|erro|errado|funciona|explica|o que faz)\b/.test(t))) {
    return montarContrato('codigo', { explicito: true, detalhado, formato: 'codigo', motivo: 'pedido-codigo' });
  }
  // 3) Matematica com passo a passo (integral, bhaskara, equacao).
  if (RE_MATEMATICA_MODELO.test(t) || RE_MATEMATICA_MODELO.test(bruto)) {
    return montarContrato('matematica', { explicito: true, detalhado, formato: 'latex', motivo: 'matematica-modelo' });
  }
  // 4) Modulo com dono proprio, nomeado na mensagem atual.
  for (const [modulo, re] of RE_MODULO) {
    if (re.test(t) || re.test(bruto)) {
      return montarContrato('modulo', { explicito: true, detalhado, modulo, motivo: 'modulo-' + modulo });
    }
  }
  // 4b) Memoria/meta-conversa: pergunta sobre a propria conversa/
  // memoria dele. A fonte e a memoria interna, nao a web; nunca
  // recusa de fonte. Antes do fallback factual e da continuacao.
  if (RE_MEMORIA.test(t)) {
    return montarContrato('memoria', { explicito: true, detalhado, motivo: 'memoria-interna' });
  }
  // 4c) Citada DELE + comentario curto avaliativo ("Olha respondeu
  // sem textao", "boa essa"): meta-conversa leve, sem fonte. So
  // vale sem sinal factual/referencial/pergunta de continuacao.
  const palavrasMeta = t.split(/\s+/).filter(Boolean);
  if (opcoes.respondeuBot && palavrasMeta.length <= 8 &&
      !t.includes('?') && !RE_ATUAL.test(t) && !RE_FACTUAL_EXPLICITO.test(t) &&
      !RE_REFERENCIAL.test(t) &&
      !/^(e|e ai|ainda|mas|entao|fala mais|conta mais|continua|tem|e o|e a|e os|e as)\b/.test(t) &&
      RE_META_COMENTARIO.test(t)) {
    return montarContrato('leve', { explicito: true, detalhado: false, motivo: 'meta-conversa' });
  }
  // 5) Papo generico obvio.
  const pistaBase = pistas.classificarPista(bruto, opcoes);
  if (pistaBase.pista === 'generico') {
    return montarContrato('generico', { explicito: true, motivo: 'papo-obvio' });
  }
  // 5b) Identidade dele: verdade do codigo, nao busca.
  if (/\b(quem e voce|quem e vc|como voce e feito|que modelo|seu modelo|voce e (uma? )?(ia|robo|bot)|quem te (criou|fez)|se apresenta|como voce funciona|seu funcionamento|voce mentiu|voce errou)\b/.test(t)) {
    return montarContrato('leve', { explicito: true, detalhado, motivo: 'identidade-propria' });
  }
  // 5b2) Continuacao com base: citada antiga DELE, fio grupo->PV ou
  // encaminhada longa da explicacao dele no PV. A base e a citada/fio/
  // material trazido; nomear o assunto nao e pedir fato novo. Fato
  // atual explicito (preco/hoje/noticia) continua factual abaixo.
  const fioPV = opcoes.fioPV && (opcoes.fioPV.assunto || opcoes.fioPV.citada) ? opcoes.fioPV : null;
  const citadaDele = Boolean(opcoes.respondeuBot && String(opcoes.textoCitado || '').trim());
  const encaminhadaLongaPV = Boolean(opcoes.encaminhada && !opcoes.ehGrupo &&
    bruto.length >= 300);
  const pedeContinuacao = RE_CONTINUACAO_BASE.test(t);
  if (!RE_ATUAL.test(t) && !RE_FACTUAL_EXPLICITO.test(t) && !RE_LEVE.test(t) &&
      ((pedeContinuacao && (citadaDele || fioPV)) ||
       (fioPV && (RE_CONTINUACAO.test(t) || RE_REFERENCIAL.test(t))) ||
       encaminhadaLongaPV)) {
    return montarContrato('continuacao', {
      explicito: true, detalhado, continuacao: true,
      motivo: encaminhadaLongaPV && !pedeContinuacao ? 'encaminhada-base' : 'continuacao-base'
    });
  }
  // Nomear o assunto sem base ("era um assunto sobre Baileys"): e
  // conceito estavel, explica sem fonte em vez de recusar.
  if (RE_ASSUNTO_NOMEADO.test(t) && !RE_ATUAL.test(t)) {
    return montarContrato('conceito', {
      explicito: true, detalhado, formato: 'texto', motivo: 'assunto-nomeado'
    });
  }
  // 5c) Continuacao referencial com contexto forte herda o assunto
  // (Happy!: "e o elenco?"), mesmo citando termo factual.
  if (contextoForte && /^(e|e ai|ainda|mas|entao|fala mais|conta mais|continua|tem|e o|e a|e os|e as)\b/.test(t)) {
    return montarContrato('factual', {
      explicito: false, detalhado, continuacao: true, incerto: true,
      motivo: 'continuacao-contexto'
    });
  }
  // 6) Fato atual/verificavel nomeado: exige fonte.
  if (RE_ATUAL.test(t) || RE_FACTUAL_EXPLICITO.test(t)) {
    return montarContrato('factual', { explicito: true, detalhado, motivo: 'fato-atual' });
  }
  // 7) Conceito estavel: explica sem fonte (promise, fotossintese...).
  if (RE_CONCEITO.test(t) || detalhado) {
    const formato = RE_CONCEITO_CODIGO.test(t) ? 'codigo' : 'texto';
    return montarContrato('conceito', { explicito: true, detalhado, formato, motivo: 'conceito-estavel' });
  }
  // 8) Opiniao/criativo/conselho.
  if (RE_LEVE.test(t) || pistaBase.motivo === 'identidade-propria') {
    return montarContrato('leve', { explicito: true, detalhado, motivo: 'opiniao-criativo' });
  }
  // 9) Continuacao ambigua: so aqui o contexto ativo decide.
  // Citada sozinha NAO torna texto curto continuacao factual: exige
  // sinal de continuacao/referencial ou assunto ativo de verdade.
  if ((temContexto && RE_CONTINUACAO.test(t)) ||
      (opcoes.assuntoAtivo && opcoes.assuntoAtivo.assunto && RE_REFERENCIAL.test(t))) {
    return montarContrato('factual', {
      explicito: false, continuacao: true, incerto: true, detalhado,
      motivo: 'continuacao-contexto'
    });
  }
  // 10) Fallback da camada de pistas (incerto nunca chuta sozinho).
  if (pistaBase.pista === 'factual') {
    return montarContrato('factual', { explicito: false, incerto: pistaBase.incerto, detalhado, motivo: pistaBase.motivo });
  }
  return montarContrato('leve', { explicito: false, incerto: true, detalhado, motivo: pistaBase.motivo });
}

// Instrucao curta por contrato (prompt enxuto: so o que o tipo pede).
function instrucaoContrato(contrato) {
  switch (contrato.tipo) {
    case 'codigo':
      return '\n[Codigo]: entregue o codigo completo e funcionando em bloco ``` (sem linguagem apos as crases), explicacao curta fora do bloco, nenhum emoji dentro do codigo. Nao pare no meio do bloco.';
    case 'conceito':
      return '\n[Conceito]: explique o conceito de forma direta' +
        (contrato.detalhado ? ' e detalhada' : ' e curta') +
        ', sem afirmar fato atual (preco, data recente, elenco, noticia) de cabeca; se a pergunta pedir fato atual, diga que nao confirmou.' +
        (contrato.formato === 'codigo' ? ' Exemplo curto em bloco ``` se ajudar.' : '');
    case 'matematica':
      return '\n[Matematica]: mostre a conta passo a passo em notacao legivel no WhatsApp (sem LaTeX cru com contrabarras), resultado claro no fim.';
    case 'leve':
      return '\n[Conversa leve]: responda curto e direto, sem afirmar fato novo verificavel (nome, data, numero, preco) de cabeca.';
    case 'memoria':
      return '\n[Memoria]: responda SO com a memoria interna acima (trocas guardadas, janela das 10, fatos e temas). ' +
        'Se o periodo/assunto pedido nao estiver nela, diga honestamente que nao tem essa conversa guardada: ' +
        'voce so guarda as trocas em que participou nas ultimas 24h (ate 10 trocas) e le as 10 ultimas mensagens pra se situar. ' +
        'Nunca invente lembranca e nunca responda que nao confirmou na fonte.';
    case 'continuacao':
      return '\n[Continuacao]: continue a explicacao a partir do assunto da base acima (citada antiga, fio do PV ou material encaminhado), ' +
        'sem repetir o que ja foi dito e sem perguntar sobre o que e. ' +
        'A citada antiga pode estar desatualizada: detalhe tecnico/termo exato so vale conferido na fonte oficial do assunto (material acima, se houver). ' +
        'Nao afirme fato atual novo (preco, data recente, noticia) de cabeca; se pedirem fato atual, diga que nao confirmou.';
    case 'factual':
      return '\n[Factual]: responda somente com o material da busca; nome, data ou numero fora do material nao entra.';
    default:
      return '';
  }
}

// --- Completude da saida ---

const FIM_CONECTOR = /\b(e|ou|mas|que|de|da|do|das|dos|em|no|na|nos|nas|para|pra|com|sem|se|como|quando|onde|porque|pois|entre|a|o|as|os|um|uma|ao|aos|if|else|return|const|let|var|function)\s*$/i;

function balanco(texto, abre, fecha) {
  let n = 0;
  for (const ch of String(texto)) {
    if (ch === abre) n++;
    else if (ch === fecha) n--;
  }
  return n;
}

// Saida incompleta: cerca aberta, bloco com chave/parentese aberto,
// frase cortada em conector ou sem pontuacao final apos texto longo,
// ou o modelo avisou que parou por teto (finishReason length).
function validarCompletude(texto, opcoes = {}) {
  const t = String(texto || '').trim();
  if (!t) return { completa: false, motivo: 'vazia' };
  if (opcoes.finishReason === 'length') return { completa: false, motivo: 'teto-tokens' };
  const segs = segmentos.dividirSegmentos(t);
  const codigoAberto = segs.some((s) => s.tipo === 'codigo' && !s.fechado);
  if (codigoAberto) return { completa: false, motivo: 'cerca-aberta' };
  for (const s of segs) {
    if (s.tipo !== 'codigo') continue;
    if (balanco(s.conteudo, '{', '}') > 0 || balanco(s.conteudo, '(', ')') > 0 ||
        balanco(s.conteudo, '[', ']') > 0) {
      return { completa: false, motivo: 'bloco-aberto' };
    }
  }
  const fora = segmentos.textoForaProtegidos(t).trim();
  if ((fora.match(/`/g) || []).length % 2 === 1) {
    return { completa: false, motivo: 'crase-aberta' };
  }
  const ultimoTrecho = fora.split(/\n\s*\n/).filter(Boolean).pop() || '';
  if (FIM_CONECTOR.test(ultimoTrecho)) return { completa: false, motivo: 'frase-cortada' };
  if (t.length > 280 && fora && !/[.!?…:;)\]}`"”']\s*$/.test(fora) &&
      !t.endsWith('```')) {
    return { completa: false, motivo: 'sem-fecho' };
  }
  return { completa: true, motivo: 'ok' };
}

// Junta continuacao do modelo sem duplicar o comeco nem quebrar bloco.
function mesclarContinuacao(original, continuacao) {
  const a = String(original || '').trimEnd();
  const b = String(continuacao || '').trim();
  if (!b) return a;
  if (!a) return b;
  // Continuacao que repete a ultima linha: corta a repeticao.
  const ultimaLinha = a.split('\n').filter((l) => l.trim()).pop() || '';
  let resto = b;
  if (ultimaLinha && resto.startsWith(ultimaLinha.trim())) {
    resto = resto.slice(ultimaLinha.trim().length).trimStart();
  }
  if (!resto) return a;
  const separador = /[\s({[,;:]$/.test(a) || /^[)\]}.,;:!?]/.test(resto) ? '' : ' ';
  return a + separador + resto;
}

// Ultimo recurso: apara a cauda incompleta ate a ultima frase/bloco
// completo. Nunca corta dentro de bloco protegido fechado.
function apararIncompleto(texto) {
  const t = String(texto || '').trim();
  const segs = segmentos.dividirSegmentos(t);
  const ultimo = segs[segs.length - 1];
  if (ultimo && ultimo.tipo === 'codigo' && !ultimo.fechado) {
    const semUltimo = segmentos.remontar(segs.slice(0, -1)).trim();
    if (semUltimo.length >= 40) return semUltimo;
    return segmentos.normalizarCercas(t);
  }
  const fora = t;
  const corte = Math.max(
    fora.lastIndexOf('. '), fora.lastIndexOf('! '), fora.lastIndexOf('? '),
    fora.lastIndexOf('.\n'), fora.lastIndexOf('```')
  );
  if (corte > 20) {
    const aparado = fora.slice(0, corte + (fora.startsWith('```', corte) ? 3 : 1)).trim();
    if (validarCompletude(aparado).completa) return aparado;
  }
  return t;
}

// Pipeline unico de saida, nesta ordem e so nesta:
// normalizar cercas -> porta factual (fora dos protegidos) ->
// invariantes -> posAjuste linguagens/emoji (uma vez, texto final).
function aplicarContratoSaida(texto, opcoes = {}) {
  let saida = segmentos.normalizarCercas(String(texto || '').trim());
  let porta = null;
  if (opcoes.exigeFonte && opcoes.base) {
    porta = pistas.portaSaidaFactual(saida, {
      base: opcoes.base,
      pergunta: opcoes.pergunta || '',
      citada: opcoes.citada || ''
    });
    saida = porta.texto;
  }
  if (typeof opcoes.invariantes === 'function') {
    saida = opcoes.invariantes(saida);
  }
  const ehProntaFinal = typeof opcoes.prontaFinal === 'function' && opcoes.prontaFinal(saida);
  if (!ehProntaFinal && typeof opcoes.posAjuste === 'function') {
    saida = opcoes.posAjuste(saida);
  }
  saida = segmentos.normalizarCercas(saida);
  return { texto: saida, porta };
}

const RESPOSTA_MEMORIA_VAZIA = 'Não tenho essa conversa guardada aqui. Só guardo as trocas comigo das últimas 24h (até 10 trocas) e leio as 10 últimas mensagens pra me situar; conversa em que não participei não fica. 🙄';

module.exports = {
  ORCAMENTOS,
  RESPOSTA_MEMORIA_VAZIA,
  classificarContrato,
  instrucaoContrato,
  extrairContaPura,
  avaliarExpressao,
  respostaConta,
  extrairCalculoDeterministico,
  respostaMatematica,
  normalizarPedidoMatematica,
  parsePolinomio,
  formatarNumero,
  validarCompletude,
  mesclarContinuacao,
  apararIncompleto,
  aplicarContratoSaida,
  ehDetalhado
};
