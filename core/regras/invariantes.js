// core/regras/invariantes.js
// Trava final da cadeia: valida formato, linguagem especial, links, falta de base e contradicoes.
// Emoji e negrito nao moram aqui: ficam em linguagens/emoji e
// linguagens/formatacao, chamados pelo pipeline vivo (fluxos/conversa).
// As listas INVARIANTES/NON_GOALS que moravam aqui e em fora-de-escopo
// foram apagadas no item 6 das duplicacoes: regra com comportamento
// vivo virou teste (testes/invariantes-non-goals.test.js).

const identidade = require('./identidade');
const segmentos = require('../../linguagens/segmentos'); // Trava de identidade: nao inventa modelo/empresa

// Extrai URLs presentes na resposta para checagem contra links verificados da busca
function extrairUrls(texto) {
  const matches = String(texto || '').match(/https?:\/\/[^\s)\]]+/gi) || [];
  return matches.map((u) => u.replace(/[.,;]+$/, ''));
}

// Aplica regras de contexto (falta de base, contradicoes e links nao verificados)
function aplicarTravasContexto(texto, contexto = {}) {
  let saida = String(texto || '').trim();

  // Identidade falsa em primeira pessoa ("sou baseado no GPT-4", "fui
  // criado pela OpenAI") nunca chega ao grupo: troca pela resposta
  // pronta e verdadeira. Falar SOBRE esses modelos e normal.
  // Checagens olham so fora de codigo/LaTeX protegido.
  const foraProtegido = segmentos.textoForaProtegidos(saida);
  if (identidade.afirmacaoFalsaIdentidade(foraProtegido)) {
    return identidade.respostaIdentidade();
  }
  // No fluxo de acusacao com fala citada, "nao lembro" e proibido.
  if (contexto && contexto.acusacaoComCitacao && identidade.temNaoLembro(foraProtegido)) {
    saida = segmentos.aplicarForaProtegidos(saida, (parte) =>
      parte.replace(/n[aã]o lembro[^.!?]*/gi, 'conferi a fala citada')).trim();
  }
  const semBase = Boolean(contexto.semBase);
  const contradicoes = Array.isArray(contexto.contradicoes) ? contexto.contradicoes : [];
  const linksPermitidos = Array.isArray(contexto.linksPermitidos) ? contexto.linksPermitidos.filter(Boolean) : [];

  const urlsNaResposta = extrairUrls(segmentos.textoForaProtegidos(saida));
  for (const url of urlsNaResposta) {
    const permitido = linksPermitidos.some((l) => url.startsWith(l) || l.startsWith(url));
    if (!permitido) {
      saida = segmentos.aplicarForaProtegidos(saida, (parte) =>
        parte.split(url).join('[link nao confirmado]')).trim();
    }
  }

  if (semBase && !/nao ha base|sem base|nao encontrei base|nao consegui confirmar|nao consegui acessar|nao consegui ler|nao consigo resumir|nao vou afirmar|nao sei/i.test(saida)) {
    const avisoSemBase = 'Nao ha base suficiente no material consultado para confirmar isso com seguranca.';
    saida = saida ? saida + '\n\n' + avisoSemBase : avisoSemBase;
  }

  if (contradicoes.length && !/contradic|diverg|conflit|choque/i.test(saida)) {
    const avisoContradicao = 'Ha contradicoes entre os trechos encontrados: ' + contradicoes.join(' ');
    saida = saida ? saida + '\n\n' + avisoContradicao : avisoContradicao;
  }

  return saida;
}

module.exports = {
  aplicarTravasContexto
};
