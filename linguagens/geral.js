// linguagens/geral.js
// Domínio padrão para conversas gerais, mantendo limpeza rigorosa de LaTeX cru.

const { INSTRUCAO_LATEX, converterLatexParaWhatsapp } = require('./latex');

const INSTRUCAO_GERAL = [
  'Responda com clareza, precisão e coerência com o contexto da conversa no WhatsApp.',
  INSTRUCAO_LATEX
].join(' ');

module.exports = {
  nome: 'geral',
  instrucao: INSTRUCAO_GERAL,
  detectar: () => true,
  posAjuste: converterLatexParaWhatsapp
};
