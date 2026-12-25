// core/conversa/pv.js
// Continuar no PV de verdade: pedido direto, aceite/recusa de oferta e
// deteccao de oferta no texto do LLM. So manda PV com aceite ou pedido da
// pessoa; oferta sem pendente registrado nao sai (quem registra e o
// orquestrador, no mesmo fluxo em que a oferta e enviada).
// Mensagem pronta do codigo termina com emoji de deboche (pedido da Bun),
// exceto as do fluxo de PV, que terminam com 😅😊 (pedido posterior dela).

const textoUtil = require('../texto'); // Normalizacao unica

const { DEBOCHE, EMOJI_PV, QUER_CONTINUAR } = require('./mensagens'); // Mensagens prontas num lugar so

// Emoji de PV (😅😊) so no PV; mensagem no grupo leva o deboche geral.
const MENSAGENS = {
  confirmacaoGrupo: 'Te chamei no PV.' + DEBOCHE,
  falhaGrupo: 'Não consegui te chamar no PV. Me chama lá no PV que eu continuo contigo.' + DEBOCHE,
  recusaAck: 'Beleza, fica aqui então.' + DEBOCHE,
  jaNoPV: 'Já estamos no PV.' + EMOJI_PV,
  ofertaLonga: 'Ficou longo, é muita coisa para responder aqui. Quer que eu continue aqui ou mando o resto no seu PV?' + DEBOCHE,
  querContinuar: QUER_CONTINUAR
};

// Canonica sem o nome dele: pedido de PV nao depende do vocativo.
function semNomeDoBot(texto) {
  return textoUtil.normalizar(texto)
    .replace(/\bjarv\w*\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Pedido direto: "manda no PV", "continua no privado", "me chama no PV".
function pedidoDiretoPV(texto) {
  const t = semNomeDoBot(texto);
  if (!t) return false;
  return /\b(manda|mandar|mande|continua|continuar|continue|chama|chamar|chame|fala|falar|segue|seguir|responde|responder|vem|vai)\b[^.]{0,25}\b(no|pro|pra o|para o|para|pra)\s+(meu\s+|seu\s+)?(pv|privado)\b/.test(t) ||
    /\bme\s+(chama|manda)\s+(no|pro|pra)\s+(meu\s+)?(pv|privado)\b/.test(t) ||
    /\b(manda|chama)\s+(pra mim|para mim)\s+(no|pro)\s+(meu\s+)?(pv|privado)\b/.test(t);
}

const ACEITES = new Set([
  'sim', 'pode', 'manda', 'pode mandar', 'manda sim', 'pode sim', 'quero',
  'quero sim', 'beleza', 'ok', 'ta bom', 'pode chamar', 'chama', 'no pv',
  'pv', 'privado', 'no privado', 'manda ai', 'pode ir', 'vai', 'bora'
]);

// Aceite curto de oferta de PV. So vale quando ha oferta pendente para
// aquela pessoa naquele chat (quem confere e o orquestrador).
function aceitePV(texto) {
  const t = semNomeDoBot(texto);
  if (!t) return false;
  if (pedidoDiretoPV(texto)) return true;
  return ACEITES.has(t);
}

const RECUSAS = new Set([
  'nao', 'nao precisa', 'deixa', 'deixa quieto', 'melhor nao', 'nao quero',
  'nem precisa', 'de boa', 'fica aqui', 'deixa aqui'
]);

function recusaPV(texto) {
  const t = semNomeDoBot(texto);
  if (!t) return false;
  if (continuaAqui(texto)) return true;
  return RECUSAS.has(t);
}

// Recusou o PV mas quer a continuacao no grupo mesmo.
function continuaAqui(texto) {
  const t = semNomeDoBot(texto);
  return /\b(continua|continuar|segue|seguir|manda|mandar)\b[^.]{0,15}\b(aqui|no grupo|nesse grupo)\b/.test(t) ||
    t === 'aqui' || t === 'aqui mesmo';
}

// Pergunta sobre o PV ja enviado: "o que voce mandou no PV?", "mandou o
// que no privado?". Nao e pedido direto nem resumo de estudo: e conversa
// sobre a continuacao, respondida pelo orquestrador com o registro do envio.
function perguntaSobrePV(texto) {
  const t = semNomeDoBot(texto);
  if (!t) return false;
  return /\b(o que|que|qual)\b[^.?!]{0,30}\b(mandou|enviou|falou|escreveu)\b[^.?!]{0,20}\b(pv|privado)\b/.test(t) ||
    /\b(mandou|enviou)\b[^.?!]{0,15}\b(o que|que)\b[^.?!]{0,20}\b(pv|privado)\b/.test(t) ||
    /\b(que|o que)\b[^.?!]{0,15}\b(era|foi)\b[^.?!]{0,15}\b(pv|privado)\b/.test(t);
}

// Oferta de PV vinda no texto do LLM: "posso continuar essa conversa no
// PV?", "quer que eu mande no privado?" Quem chama registra o pendente,
// para a oferta nunca ser promessa vazia.
function ofertaPVnoTexto(texto) {
  const t = textoUtil.normalizar(texto);
  if (!t) return false;
  return /\b(posso|quer que eu|quer|prefere|deixa eu|deixa)\b[^.]{0,45}\b(continuar|continue|seguir|siga|mandar|mande|chamar|chame|falar|fale)\b[^.]{0,30}\b(pv|privado)\b/.test(t) ||
    /\bcontinuar\s+(essa conversa\s+|a conversa\s+|isso\s+)?(no|pro)\s+(pv|privado)\b/.test(t) ||
    /\bmando o resto no seu (pv|privado)\b/.test(t);
}

module.exports = {
  MENSAGENS,
  DEBOCHE,
  EMOJI_PV,
  pedidoDiretoPV,
  aceitePV,
  recusaPV,
  continuaAqui,
  ofertaPVnoTexto,
  perguntaSobrePV
};
