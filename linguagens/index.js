// linguagens/index.js
// Orquestrador da camada de linguagens: prioriza o texto do usuário, usa o texto citado
// apenas como apoio e suporta combinação determinística de domínios.

const matematica = require('./matematica');
const programacao = require('./programacao');
const geral = require('./geral');
const { detectarLatex } = require('./latex');

function detectarDominiosNoTrecho(trecho) {
  const s = String(trecho || '').trim();
  if (!s) return [];

  const ativos = [];
  if (programacao.detectar(s)) ativos.push(programacao);
  if (matematica.detectar(s) || detectarLatex(s)) ativos.push(matematica);

  return ativos;
}

function comporPosAjuste(dominios) {
  return (texto) => {
    let t = String(texto || '');
    for (const dominio of dominios) {
      if (typeof dominio.posAjuste === 'function') {
        t = dominio.posAjuste(t);
      }
    }
    return t;
  };
}

function resolverLinguagem(textoUsuario = '', textoCitado = '') {
  let ativos = detectarDominiosNoTrecho(textoUsuario);

  if (!ativos.length) {
    ativos = detectarDominiosNoTrecho(textoCitado);
  }

  if (!ativos.length) {
    return {
      nome: geral.nome,
      dominios: [geral],
      instrucao: geral.instrucao,
      posAjuste: geral.posAjuste
    };
  }

  if (ativos.length === 1) {
    return {
      nome: ativos[0].nome,
      dominios: ativos,
      instrucao: ativos[0].instrucao,
      posAjuste: ativos[0].posAjuste
    };
  }

  return {
    nome: ativos.map((d) => d.nome).join('+'),
    dominios: ativos,
    instrucao: ativos.map((d) => d.instrucao).join('\n'),
    posAjuste: comporPosAjuste(ativos)
  };
}

module.exports = {
  resolverLinguagem,
  matematica,
  programacao,
  geral
};
