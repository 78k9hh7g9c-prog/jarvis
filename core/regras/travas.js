// core/regras/travas.js
// Travas deterministicas de permissao e limpeza final. So o que e
// chamado de verdade pelo orquestrador mora aqui.

function podeMexerMemoria(ehDona) {
  return ehDona === true;
}

function podeAgendar(ehDona) {
  return ehDona === true;
}

const segmentos = require('../../linguagens/segmentos');

function limparFinal(texto) {
  if (!texto) return '';
  const t = String(texto).replace(/\r\n/g, '\n').trim();
  // Interior de codigo/LaTeX nao e limpo: so o texto fora dele.
  // trimEnd por segmento comia o respiro antes do protegido
  // ("o toro $M$ com" virava "toroM"): so apara espaco antes de
  // quebra de linha de verdade, nunca o fim do segmento no meio
  // da linha.
  return segmentos.aplicarForaProtegidos(t, (parte) =>
    parte.replace(/\n{3,}/g, '\n\n')
      .replace(/[ \t]+\n/g, '\n')).trim();
}

module.exports = { podeMexerMemoria, podeAgendar, limparFinal };
