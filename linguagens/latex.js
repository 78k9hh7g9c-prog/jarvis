// linguagens/latex.js
// Utilitário rigoroso para detecção e conversão de LaTeX cru para leitura legível no WhatsApp,
// preservando blocos de código (```) intactos.

const INSTRUCAO_LATEX = [
  'Fórmula complicada (integral, derivada, Bhaskara, fração composta, matriz, limite) vai sozinha em bloco $$...$$: ela é desenhada e enviada como imagem, porque o WhatsApp não renderiza LaTeX. Explique em texto fora do bloco e não repita a fórmula em texto.',
  'Fora desse bloco, não utilize sintaxe LaTeX crua com contrabarras. Fórmula simples fica em notação limpa e legível em texto/Unicode (ex.: ℝ, ε, δ, 1/4, (x² - 1)/(x - 1), x ≠ 1, ψ̄, γ^μ), sem imagem.',
  'Você mesmo manda a fórmula desenhada em imagem; nunca sugira copiar o texto pra Canva, Photoshop ou app de texto-para-imagem, nem peça pra pessoa gerar a imagem fora.'
].join(' ');

const MAPA_COMANDOS = [
  [/\\mathbb\{R\}/g, 'ℝ'],
  [/\\mathbb\{N\}/g, 'ℕ'],
  [/\\mathbb\{Z\}/g, 'ℤ'],
  [/\\mathbb\{Q\}/g, 'ℚ'],
  [/\\mathbb\{C\}/g, 'ℂ'],
  [/\\varepsilon\b/g, 'ε'],
  [/\\epsilon\b/g, 'ε'],
  [/\\delta\b/g, 'δ'],
  [/\\alpha\b/g, 'α'],
  [/\\beta\b/g, 'β'],
  [/\\gamma\b/g, 'γ'],
  [/\\zeta\b/g, 'ζ'],
  [/\\eta\b/g, 'η'],
  [/\\theta\b/g, 'θ'],
  [/\\iota\b/g, 'ι'],
  [/\\kappa\b/g, 'κ'],
  [/\\lambda\b/g, 'λ'],
  [/\\mu\b/g, 'μ'],
  [/\\nu\b/g, 'ν'],
  [/\\xi\b/g, 'ξ'],
  [/\\pi\b/g, 'π'],
  [/\\rho\b/g, 'ρ'],
  [/\\sigma\b/g, 'σ'],
  [/\\tau\b/g, 'τ'],
  [/\\upsilon\b/g, 'υ'],
  [/\\phi\b/g, 'φ'],
  [/\\chi\b/g, 'χ'],
  [/\\psi\b/g, 'ψ'],
  [/\\omega\b/g, 'ω'],
  [/\\cdot(?![a-zA-Z])/g, '·'],
  [/\\times(?![a-zA-Z])/g, '×'],
  [/\\div(?![a-zA-Z])/g, '÷'],
  [/\\pm(?![a-zA-Z])/g, '±'],
  [/\\leq\b|\\le\b/g, '≤'],
  [/\\geq\b|\\ge\b/g, '≥'],
  [/\\neq\b|\\ne\b/g, '≠'],
  [/\\approx\b/g, '≈'],
  [/\\equiv\b/g, '≡'],
  [/\\infty\b/g, '∞'],
  [/\\sum\b/g, '∑'],
  [/\\int\b/g, '∫'],
  [/\\wedge\b/g, '∧'],
  [/\\vee\b/g, '∨'],
  [/\\neg\b/g, '¬'],
  [/\\leftrightarrow\b/g, '↔'],
  [/\\rightarrow\b|\\to\b/g, '→'],
  [/\\leftarrow\b/g, '←'],
  [/\\forall\b/g, '∀'],
  [/\\exists\b/g, '∃'],
  [/\\notin\b/g, '∉'],
  [/\\in\b/g, '∈'],
  [/\\subset\b/g, '⊂'],
  [/\\circ\b/g, '∘'],
  [/\\cup\b/g, '∪'],
  [/\\cap\b/g, '∩']
];

function removerBlocosCodigoTemporariamente(texto) {
  const blocos = [];
  const substituido = String(texto || '').replace(/```[\s\S]*?```/g, (bloco) => {
    const token = `@@BLOCO_CODIGO_${blocos.length}@@`;
    blocos.push(bloco);
    return token;
  });
  return { textoSemCodigo: substituido, blocos };
}

function restaurarBlocosCodigo(texto, blocos) {
  let restaurado = String(texto || '');
  blocos.forEach((bloco, idx) => {
    restaurado = restaurado.replace(`@@BLOCO_CODIGO_${idx}@@`, bloco);
  });
  return restaurado;
}

function detectarLatex(texto) {
  const { textoSemCodigo } = removerBlocosCodigoTemporariamente(texto);
  return (
    /\$\$[\s\S]+?\$\$/.test(textoSemCodigo) ||
    /\\\[[\s\S]+?\\\]/.test(textoSemCodigo) ||
    /\\\([\s\S]+?\\\)/.test(textoSemCodigo) ||
    /\\(frac|sqrt|bar|hat|tilde|vec|mathbb|sum|int|lim|infty|epsilon|varepsilon|delta|alpha|beta|gamma|theta|pi|lambda|mu|nu|psi|omega|wedge|vee|neg|to|rightarrow|leftarrow|leftrightarrow|forall|exists|in|notin|subset|cup|cap|cdot|times|div|pm|leq|geq|neq|approx|equiv)\b/.test(
      textoSemCodigo
    )
  );
}

function converterTrechoLatex(trecho) {
  if (!trecho) return '';
  let t = String(trecho);

  t = t.replace(/\$\$([\s\S]+?)\$\$/g, '\n\n$1\n\n');
  t = t.replace(/\\\[([\s\S]+?)\\\]/g, '\n\n$1\n\n');
  t = t.replace(/\\\(([\s\S]+?)\\\)/g, '$1');
  // Inline $...$ tambem e LaTeX: sai o cifrao, fica a formula legivel
  // (antes vazava "$x^3$" e o pos-ajuste comia o espaco ao redor).
  t = t.replace(/\$([^$\n]+)\$/g, (m, corpo, offset, inteiro) => {
    // Modelo cola a formula na palavra ("de$f(x)$", "em$1$"): restaura
    // o espaco das pontas quando vizinho e letra/numero.
    const antes = offset > 0 ? inteiro[offset - 1] : '';
    const depois = inteiro[offset + m.length] || '';
    return (/[A-Za-zÀ-ÿ0-9]/.test(antes) ? ' ' : '') + corpo +
      (/[A-Za-zÀ-ÿ]/.test(depois) ? ' ' : '');
  });

  // Espacamentos do LaTeX viram espaco de verdade, sem comer o vizinho.
  t = t.replace(/\\[,;:!]/g, ' ');
  t = t.replace(/\\(?:quad|qquad|enspace|thinspace|medspace|thickspace)(?![a-zA-Z])/g, ' ');
  t = t.replace(/~/g, ' ');
  t = t.replace(/\\(?:left|right|bigl|bigr|bigm|Bigl|Bigr|Bigm|biggl|biggr|biggm|Biggl|Biggr|Biggm|big|Big|bigg|Bigg)(?![a-zA-Z])/g, '');
  t = t.replace(/\\(?:text|mathrm|mathbf|mathit|operatorname)\{([^{}]+)\}/g, '$1');
  // Matriz/cases que sobrou no texto: linhas legiveis, sem begin/end cru.
  t = t.replace(/\\begin\{(?:pmatrix|bmatrix|vmatrix|matrix|cases|aligned)\}([\s\S]*?)\\end\{(?:pmatrix|bmatrix|vmatrix|matrix|cases|aligned)\}/g,
    (trecho, corpo) => '[' + corpo.split(/\\\\/).map((linha) =>
      linha.split('&').map((c) => c.trim()).filter(Boolean).join(' ')).filter(Boolean).join('; ') + ']');

  // \frac{d}{dx} legivel sem parenteses redundantes: d/dx.
  t = t.replace(/\\(?:frac|dfrac|tfrac)\{([a-zA-Z])\}\{(d[a-zA-Z])\}/g, '$1/$2');
  for (let i = 0; i < 3; i++) {
    t = t.replace(/\\(?:frac|dfrac|tfrac)\{([^{}]+)\}\{([^{}]+)\}/g, '($1)/($2)');
  }
  t = t.replace(/\\frac([0-9a-zA-Z])([0-9a-zA-Z])/g, '$1/$2');
  t = t.replace(/\\sqrt\{([^{}]+)\}/g, '√($1)');
  t = t.replace(/\\bar\{([^{}]+)\}/g, '$1\u0304');
  t = t.replace(/\\bar\s+([a-zA-Z0-9])/g, '$1\u0304');

  const SUPER = { '0':'⁰','1':'¹','2':'²','3':'³','4':'⁴','5':'⁵','6':'⁶','7':'⁷','8':'⁸','9':'⁹','n':'ⁿ','x':'ˣ','-':'⁻','+':'⁺' };
  const expoente = (e) => /^[0-9nx+\-]+$/.test(e) && e.length <= 3
    ? [...e].map((c) => SUPER[c]).join('') : '^(' + e + ')';
  t = t.replace(/\^\(([0-9nx+\-]+)\)/g, (m, e) => expoente(e));
  t = t.replace(/\^\{([^{}]+)\}/g, (m, e) => expoente(e.trim()));
  t = t.replace(/_\{([^{}]+)\}/g, '_$1');

  for (const [regex, simbolo] of MAPA_COMANDOS) {
    t = t.replace(regex, simbolo);
  }

  // Remove contrabarras de comandos LaTeX restantes sem mexer em quebras de linha
  t = t.replace(/\\([a-zA-Z]+)/g, '$1');
  t = t.replace(/:\./g, ':').replace(/\.:/g, ':');
  // Formula inline SEM $ colada na palavra (print 19:04: "Derivax3",
  // "Deriva2x", "derivada dex3+2x e3x2+2" com expoentes Unicode):
  // restaura o espaco entre palavra e formula. So padroes de formula
  // (x com expoente, coeficiente+x, f(x)); "ax3" de coeficiente e
  // codigo protegido nao sao tocados.
  const SUP = '[\u00b2\u00b3\u00b9\u2070\u2074-\u2079\u207a\u207b\u207f]';
  t = t.replace(new RegExp('([A-Za-z\u00c0-\u00ff]{3,})(x' + SUP + ')', 'g'), '$1 $2');
  t = t.replace(/\b(de|para|com|em|\u00e9)(x[\u00b2\u00b3\u00b9\u2070\u2074-\u2079\u207a\u207b\u207f])/g, '$1 $2');
  t = t.replace(/([A-Za-z\u00c0-\u00ff]{2,}|[\u00c0-\u00ff])([0-9]+x(?=[\u00b2\u00b3\u00b9\u2070\u2074-\u2079\u207a\u207b\u207f+\-=:,.):;\s]|$))/g, '$1 $2');
  t = t.replace(/([A-Za-z\u00c0-\u00ff]{2,})(f\()/g, '$1 $2');
  // Variavel isolada colada na palavra (print 21:26 variedades:
  // "toroM", "maiorR", "esferaN", "setaF", "deU", "emV",
  // "*carta*U⊂ M"): maiuscula solta no fim da palavra e variavel,
  // nao parte dela. CamelCase normal (WhatsApp, iPhone, McDonald)
  // nao casa: a maiuscula la e seguida de minuscula, nao de
  // fronteira/simbolo.
  t = t.replace(/([a-z\u00e0-\u00ff]{2,})([A-Z])(?=[\s.,;:!?)\]\u2282\u2208\u2192=]|$)/g, '$1 $2');
  t = t.replace(/(\*)([A-Z])(?=[\u2282\u2208])/g, '$1 $2');
  // Minuscula solta depois de substantivo matematico ("tubor.",
  // "pontop esta", "pontoq ("): so letras-variavel, nunca o "s"
  // do plural ("pontos", "tubos", "cartas" ficam intactos).
  t = t.replace(/\b(tubo|ponto|raio|vetor|conjunto|aberto|mapa|carta|esfera|toro|funcao|fun\u00e7\u00e3o|variavel|vari\u00e1vel|angulo|\u00e2ngulo)([pqrxyznmktuvfgh])(?=[\s.,;:!?)\]]|$)/g,
    '$1 $2');
  t = t.replace(/[ \t]{2,}/g, ' ');
  t = t.replace(/\n{3,}/g, '\n\n');

  return t.trim();
}

const segmentos = require('./segmentos');

// Sugestao de gerar a imagem fora (Canva/Photoshop/app) nunca sai:
// ele mesmo manda a formula desenhada. So corta o paragrafo que
// manda copiar/colar pra fora, nao conversa sobre o app em si.
function removerSugestaoAppExterno(texto) {
  return String(texto || '').split(/\n\s*\n/).filter((paragrafo) =>
    !(/canva|photoshop|texto-para-imagem|gerador de imagens? de texto/i.test(paragrafo) &&
      /copi|cole|colar|gerar|gere|app/i.test(paragrafo))).join('\n\n');
}

function converterLatexParaWhatsapp(texto) {
  if (!texto) return '';
  const convertido = segmentos.aplicarForaCodigo(texto, (trecho) => {
    const limpo = converterTrechoLatex(trecho);
    if (!limpo) return '';
    // Preserva o respiro exato das pontas do trecho: "de $x^3$ e"
    // nao pode virar "dex^3e" nem perder a quebra de paragrafo.
    const antes = (trecho.match(/^\s+/) || [''])[0];
    const depois = (trecho.match(/\s+$/) || [''])[0];
    return antes + limpo + depois;
  }).trim();
  return removerSugestaoAppExterno(convertido).trim();
}

module.exports = {
  nome: 'latex',
  INSTRUCAO_LATEX,
  detectarLatex,
  converterLatexParaWhatsapp,
  removerSugestaoAppExterno,
  posAjuste: converterLatexParaWhatsapp
};
