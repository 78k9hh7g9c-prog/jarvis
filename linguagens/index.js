// linguagens/index.js
// Orquestrador da camada de linguagens: prioriza o texto do usuário, usa o texto citado
// apenas como apoio e suporta combinação determinística de domínios.

const matematica = require('./matematica');
const programacao = require('./programacao');
const geral = require('./geral');
const { detectarLatex } = require('./latex');
const { ajustarFormatacao } = require('./formatacao');
const { ajustarEmojis } = require('./emoji');

function detectarDominiosNoTrecho(trecho) {
  const s = String(trecho || '').trim();
  if (!s) return [];

  const ativos = [];
  if (programacao.detectar(s)) ativos.push(programacao);
  if (matematica.detectar(s) || detectarLatex(s)) ativos.push(matematica);

  return ativos;
}

function comporPosAjuste(dominios, nomeCombinado) {
  return (texto) => {
    let t = String(texto || '');
    for (const dominio of dominios) {
      if (typeof dominio.posAjuste === 'function') {
        t = dominio.posAjuste(t);
      }
    }
    t = ajustarFormatacao(t);
    return ajustarEmojis(t, nomeCombinado);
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
    const unico = ativos[0];
    return {
      nome: unico.nome,
      dominios: ativos,
      instrucao: unico.instrucao,
      posAjuste: (texto) => {
        const base = typeof unico.posAjuste === 'function' ? unico.posAjuste(texto) : texto;
        return ajustarEmojis(ajustarFormatacao(base), unico.nome);
      }
    };
  }

  const nomeCombinado = ativos.map((d) => d.nome).join('+');
  return {
    nome: nomeCombinado,
    dominios: ativos,
    instrucao: ativos.map((d) => d.instrucao).join('\n'),
    posAjuste: comporPosAjuste(ativos, nomeCombinado)
  };
}

module.exports = {
  resolverLinguagem,
  matematica,
  programacao,
  geral
};
