// linguagens/matematica.js
// Domínio rigoroso para matemática, lógica e demonstrações formais no WhatsApp.

const { INSTRUCAO_LATEX, converterLatexParaWhatsapp } = require('./latex');

const INSTRUCAO_MATEMATICA = [
  'Domínio: Matemática e Lógica Rigorosa.',
  INSTRUCAO_LATEX,
  'Mantenha rigor matemático: explicite hipóteses, domínio/restrições, definições aplicáveis (ex.: definição ε-δ, continuidade, derivabilidade ou equivalência lógica), passos justificáveis e conclusão objetiva.',
  'Separe o texto explicativo das expressões/etapas principais com espaçamento e não misture operadores de programação (como ===, &&, ||, const, let, function) na notação matemática.'
].join(' ');

function detectarMatematica(texto) {
  const t = String(texto || '').toLowerCase();
  return (
    /\b(matematica|matemática|equacao|equação|inequacao|inequação|funcao|função\s+(f|g|h)\s*:|continuidade|limite|ε-δ|epsilon-delta|derivada|integral|matriz|logaritmo|seno|cosseno|tangente|euler|bhaskara|fatoracao|fatoração|probabilidade|estatistica|estatística|logica|lógica|proposicao|proposição|tabela verdade|silogismo|teorema|lema|corolario|corolário|demonstracao|demonstração|prova|algebra|álgebra|geometria|calculo|cálculo|lagrangiana)\b/i.test(
      t
    ) || /[±×÷√∑∫∧∨¬→↔∀∃∈∉⊂∪∩ℝℕℤℚℂ]/.test(t)
  );
}
