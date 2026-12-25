// linguagens/latex.js
// Utilitário rigoroso para detecção e conversão de LaTeX cru para leitura legível no WhatsApp,
// preservando blocos de código (```) intactos.

const INSTRUCAO_LATEX = [
  'Fórmula complicada (integral, derivada, Bhaskara, fração composta, matriz, limite) vai sozinha em bloco $$...$$: ela é desenhada e enviada como imagem, porque o WhatsApp não renderiza LaTeX. Explique em texto fora do bloco e não repita a fórmula em texto.',
  'Fora desse bloco, não utilize sintaxe LaTeX crua com contrabarras. Fórmula simples fica em notação limpa e legível em texto/Unicode (ex.: ℝ, ε, δ, 1/4, (x² - 1)/(x - 1), x ≠ 1, ψ̄, γ^μ), sem imagem.'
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
  [/\\cdot\b/g, '·'],
  [/\\times\b/g, '×'],
  [/\\div\b/g, '÷'],
  [/\\pm\b/g, '±'],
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

  t = t.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '($1)/($2)');
  t = t.replace(/\\frac([0-9a-zA-Z])([0-9a-zA-Z])/g, '$1/$2');
  t = t.replace(/\\sqrt\{([^{}]+)\}/g, '√($1)');
  t = t.replace(/\\bar\{([^{}]+)\}/g, '$1\u0304');
  t = t.replace(/\\bar\s+([a-zA-Z0-9])/g, '$1\u0304');

  t = t.replace(/\^\{([^{}]+)\}/g, '^($1)');
  t = t.replace(/_\{([^{}]+)\}/g, '_$1');

  for (const [regex, simbolo] of MAPA_COMANDOS) {
    t = t.replace(regex, simbolo);
  }

  // Remove contrabarras de comandos LaTeX restantes sem mexer em quebras de linha
  t = t.replace(/\\([a-zA-Z]+)/g, '$1');
  t = t.replace(/[ \t]{2,}/g, ' ');
  t = t.replace(/\n{3,}/g, '\n\n');

  return t.trim();
}

const segmentos = require('./segmentos');

function converterLatexParaWhatsapp(texto) {
  if (!texto) return '';
  return segmentos.aplicarForaCodigo(texto, (trecho) => {
    const convertido = converterTrechoLatex(trecho);
    const antes = /^\s/.test(trecho) && convertido ? ' ' : '';
    const depois = /\s$/.test(trecho) && convertido ? ' ' : '';
    return antes + convertido + depois;
  }).trim();
}

module.exports = {
  nome: 'latex',
  INSTRUCAO_LATEX,
  detectarLatex,
  converterLatexParaWhatsapp,
  posAjuste: converterLatexParaWhatsapp
};
