// core/travas.js
// Travas deterministicas de permissao e limpeza final. So o que e
// chamado de verdade pelo orquestrador mora aqui.

function podeMexerMemoria(ehDona) {
  return ehDona === true;
}

function podeAgendar(ehDona) {
  return ehDona === true;
}

function limparFinal(texto) {
  if (!texto) return '';
  let t = String(texto).trim();
  t = t.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  t = t.split('\n').map((l) => l.trimEnd()).join('\n').trim();
  return t;
}

module.exports = { podeMexerMemoria, podeAgendar, limparFinal };
