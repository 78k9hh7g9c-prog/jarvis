/// linguagens/geral.js
// Domínio padrão para conversas gerais, mantendo limpeza rigorosa de LaTeX cru e formatação WhatsApp.

const { INSTRUCAO_LATEX, converterLatexParaWhatsapp } = require('./latex');
const { ajustarFormatacao } = require('./formatacao');
const { ajustarEmojis } = require('./emoji');

const INSTRUCAO_GERAL = [
  'Responda com clareza, precisão e coerência com o contexto da conversa no WhatsApp.',
  INSTRUCAO_LATEX
].join(' ');

function posAjusteGeral(texto) {
  const comLatex = converterLatexParaWhatsapp(texto);
  const formatado = ajustarFormatacao(comLatex);
  return ajustarEmojis(formatado, 'geral');
}

module.exports = {
  nome: 'geral',
  instrucao: INSTRUCAO_GERAL,
  detectar: () => true,
  posAjuste: posAjusteGeral
};
