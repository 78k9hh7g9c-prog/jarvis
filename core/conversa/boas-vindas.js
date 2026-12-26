// core/conversa/boas-vindas.js
// Boas-vindas MANUAL: ele nunca recebe quem entra sozinho. So manda a
// cartinha quando chamam ele pedindo, no formato da dona:
// "da bem-vinda a @pessoa, jarv" (variacoes naturais aceitas).
// Qualquer membro pode pedir nesse formato explicito: e so uma
// cartinha, sem trava de dona. A saudacao curta da dona tambem vale:
// "Bem vindo @pessoa (Jarv)" — essa, so ela comanda, porque saudacao
// de terceiro e conversa comum e nao pode disparar cartinha.
//
// A cartinha abaixo e texto da dona (Luares), editado por ela palavra
// por palavra. Nao reescrever, nao corrigir pontuacao e nao trocar
// emoji sem ela pedir. O unico trecho substituido no envio e
// "@pessoa", que vira a mencao real de quem foi marcado.

const { normalizarSeparadores, temNomeBot, NOME_BOT } = require('../texto'); // Nome do bot mora em core/texto.js

const CARTINHA = [
  '💌 *Seja bem-vindo(a), @pessoa!*',
  '',
  'Que bom te ver por aqui. Este é o nosso grupo de SD — um canto pra trocar ideia, aprender de boas, nada de competição de QI. 🙏✨',
  '',
  'Pela comunidade, temos vários outros grupos, cada um com seu tema. Dá uma olhada, escolhe os que forem do seu interesse, entra, lança um tema e bom papo! ❤️',
  '',
  'Se quiser, pode se apresentar. 🌹😎',
  'E se precisar de mim, é só chamar: “Jarves, ...” que eu apareço. 😁',
  '',
  '— Jarves, o agente da casa 🌙'
].join('\n');

// Monta a cartinha trocando "@pessoa" pela(s) mencao(oes) ja prontas
// ("@<numero do JID>", uma ou varias separadas por espaco). O resto do
// texto sai identico ao aprovado.
function montarCartinha(mencoesTexto) {
  const mencao = String(mencoesTexto || '').trim();
  if (!mencao) return '';
  return CARTINHA.replace('@pessoa', mencao);
}

// Chamou ele? Nome jarv* em qualquer posicao, marcacao @ real nele ou
// resposta a fala dele. Sem chamada, "bem-vindo" e conversa comum.
function chamouEle(textoNormalizado, dados) {
  if (temNomeBot(textoNormalizado)) return true;
  if (!dados) return false;
  if (dados.respondeuBot) return true;
  if (dados.ehGrupo === false) return true; // PV: toda mensagem e pra ele
  // Marcacao @ real nele (mentionedJid exato). Nao usa foiMarcado: o
  // fallback de digitos dele casa com qualquer numero do mesmo DDD,
  // inclusive o da pessoa que receberia as boas-vindas.
  const numerosBot = new Set((dados.idsBot || [])
    .map((j) => String(j).split('@')[0].split(':')[0].replace(/\D/g, '')).filter(Boolean));
  return (dados.mencionados || []).some((j) =>
    numerosBot.has(String(j).split('@')[0].split(':')[0].replace(/\D/g, '')));
}

const BOAS_VINDAS = '(?:bem vind[oa]s?|boas vindas)';
// Pedido de verdade: verbo de comando colado nas boas-vindas
// ("da bem-vinda", "manda as boas-vindas", "recebe ela... bem-vinda")
// ou o substantivo "boas-vindas" como pedido ("boas-vindas pra ela").
// "Ela e bem-vinda aqui, jarv" nao e pedido e nao dispara.
const RE_PEDIDO = new RegExp(
  '\\b(?:da|dar|manda|mandar|faz|fazer|recebe|receber|acolhe|acolher)\\b' +
  '(?:\\s+\\S+){0,4}?\\s+' + BOAS_VINDAS + '\\b'
);
const RE_SUBSTANTIVO = /\bboas vindas\b/;
// Saudacao curta da dona: comeca com bem-vindo(a) (seja opcional) e
// fecha com o nome dele entre parenteses — "Bem vindo @pessoa (Jarv)".
// Sem o parenteses e saudacao comum; com outro nome, idem.
const RE_SAUDACAO_DONA = new RegExp(
  '^(?:seja\\s+)?bem vind[oa]s?\\b.*\\(\\s*@?' + NOME_BOT + '\\s*\\)\\s*[!.]*$'
);

function ehSaudacaoCartinha(texto) {
  return RE_SAUDACAO_DONA.test(normalizarSeparadores(texto));
}

// E um pedido manual de boas-vindas dirigido a ele?
function ehPedidoBoasVindas(texto, dados) {
  const t = normalizarSeparadores(texto);
  if (!t) return false;
  // Saudacao curta: so a dona comanda (ehDona de quem enviou, ja
  // verificado no leitor). Terceiro saudando nao dispara nada.
  if (RE_SAUDACAO_DONA.test(t)) return !!(dados && dados.ehDona === true);
  if (!chamouEle(t, dados)) return false;
  // Negacao colada no pedido: "nao da bem-vinda pra ele, jarv".
  if (/\bnao\s+(?:da|dar|manda|mandar|faz|fazer|recebe|receber|acolhe|acolher)\b/.test(t)) return false;
  if (RE_PEDIDO.test(t)) return true;
  if (RE_SUBSTANTIVO.test(t)) return true;
  return false;
}

module.exports = { CARTINHA, montarCartinha, ehPedidoBoasVindas, ehSaudacaoCartinha };
