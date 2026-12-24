// linguagens/geral.js
const latexMod = require('./latex');
const { ajustarFormatacao } = require('./formatacao');
const { ajustarEmojis } = require('./emoji');

const converterLatex =
  typeof latexMod.converterLatexParaWhatsapp === 'function'
    ? latexMod.converterLatexParaWhatsapp
    : typeof latexMod.limparLatex === 'function'
      ? latexMod.limparLatex
      : (texto) => String(texto || '');

const INSTRUCAO_GERAL = [
  'Responda com clareza, precisão e coerência com o contexto da conversa no WhatsApp.',
  latexMod.INSTRUCAO_LATEX || ''
].join(' ').trim();

function posAjusteGeral(texto, pergunta = '') {
  const comLatex = converterLatex(texto);
  const formatado = ajustarFormatacao(comLatex);
  return ajustarEmojis(formatado, 'geral', pergunta);
}

module.exports = {
  nome: 'geral',
  instrucao: INSTRUCAO_GERAL,
  detectar: () => true,
  posAjuste: posAjusteGeral
};
