// core/regras/invariantes.js
// Trava de saida UNICA (brecha 13): identidade falsa, link nao
// confirmado e segredo com cara de chave/token/senha sao barrados
// aqui e so aqui; conversa, agenda, resumo de audio/video, letra e
// continuacao no PV reusam aplicarTravasContexto/aplicarTravaSaidaUnica
// em vez de copiar filtro. Tambem valida falta de base e contradicoes.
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

// Segredo com cara de credencial nunca sai, nem dentro de codigo:
// chave Groq/OpenAI, Bearer, atribuicao de chave/token/senha/.env.
// Placeholder generico em exemplo de codigo tambem cai: custo baixo
// perto de vazar chave de verdade.
function removerSegredos(texto) {
  return String(texto || '')
    .replace(/\bgsk_[A-Za-z0-9_-]{8,}/g, '[segredo removido]')
    .replace(/\bsk-(?:proj-)?[A-Za-z0-9_-]{16,}/g, '[segredo removido]')
    .replace(/\bBearer\s+[A-Za-z0-9._-]{12,}/gi, 'Bearer [segredo removido]')
    .replace(/\b(GROQ_API_KEY(?:_2|_3)?|RAPIDAPI_KEY|CLOUDFLARE[A-Z_]*|API[_-]?KEY|ACCESS[_-]?TOKEN|AUTH[_-]?TOKEN|DONA_NUMERO|DONA_LID|BOT_NUMERO|SENHA|PASSWORD)\s*[:=]\s*["']?[^\s"']+/gi,
      '$1=[segredo removido]');
}

// Aplica regras de contexto (identidade, segredo, links nao
// verificados, falta de base, contradicoes). contexto.linksPermitidos
// lista os links ja confirmados/aprovados daquele fluxo; sem lista,
// link nenhum sai.
function aplicarTravasContexto(texto, contexto = {}) {
  let saida = removerSegredos(String(texto || '').trim());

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
  aplicarTravasContexto,
  // Nome da trava unica pros fluxos fora da conversa (agenda, resumo
  // audio/video, letra, continuacao PV): mesma funcao, sem duplicar.
  aplicarTravaSaidaUnica: aplicarTravasContexto,
  removerSegredos,
  extrairUrls
};
