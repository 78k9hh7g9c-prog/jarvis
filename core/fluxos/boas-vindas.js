// core/fluxos/boas-vindas.js
// Boas-vindas manual: cartinha so para pessoa marcada/citada.

function criarFluxoBoasVindas(deps) {
  const { boasVindas, pessoasUtil, pvMod, salvarTrocaCurta, responder } = deps;
  return { tratarBoasVindas };

// Boas-vindas MANUAL: so quando chamam ele pedindo ("da bem-vinda a
// @pessoa, jarv", qualquer membro) ou na saudacao curta da dona
// ("Bem vindo @pessoa (Jarv)", so ela). Nunca automatico pra
// quem entra, nunca em conversa comum. Alvo: pessoa marcada
// (mentionedJid, LID<->telefone resolvido em pessoas.js); sem marcacao,
// autor da mensagem citada; sem alvo no grupo, pergunta quem e. Varias
// pessoas marcadas: uma cartinha so, marcando todas. No PV, a cartinha
// vai pra propria pessoa que pediu. O envio e direto (sem passar pelo
// prepararTextoComMencoes) pra cartinha sair identica a aprovada,
// trocando so "@pessoa" pela mencao real.
async function tratarBoasVindas(sock, dados, msgOriginal, concluirAmpulheta) {
  if (!boasVindas.ehPedidoBoasVindas(dados.texto, dados)) return false;

  const numerosBot = new Set((dados.idsBot || []).map((j) => pessoasUtil.numeroDoJid(j)).filter(Boolean));
  const ehBot = (jid) => numerosBot.has(pessoasUtil.numeroDoJid(jid));
  const pessoas = dados.pessoas || [];

  const alvos = [];
  const vistos = new Set();
  const adicionarAlvo = (pessoa) => {
    if (!pessoa || !pessoa.jids || !pessoa.jids.length) return;
    const chaveAlvo = pessoa.jidPreferido || pessoa.jids[0];
    if (vistos.has(chaveAlvo)) return;
    vistos.add(chaveAlvo);
    alvos.push(pessoa);
  };

  for (const jid of dados.mencionados || []) {
    if (!jid || ehBot(jid)) continue; // Ele mesmo marcado nao e alvo
    adicionarAlvo(pessoasUtil.acharPorNumero(pessoas, pessoasUtil.numeroDoJid(jid)) ||
      pessoasUtil.montarPessoas([{ jids: [jid], nome: '' }])[0]);
  }
  if (!alvos.length && dados.participanteCitado && !ehBot(dados.participanteCitado)) {
    adicionarAlvo(pessoasUtil.acharPorNumero(pessoas, pessoasUtil.numeroDoJid(dados.participanteCitado)) ||
      pessoasUtil.montarPessoas([{ jids: [dados.participanteCitado], nome: '' }])[0]);
  }
  if (!alvos.length && !dados.ehGrupo) {
    // PV: cartinha pra quem pediu.
    adicionarAlvo(pessoasUtil.acharPorNumero(pessoas, pessoasUtil.numeroDoJid(dados.remetente)) ||
      pessoasUtil.montarPessoas([{ jids: [dados.remetente, dados.remetenteAlt], nome: dados.nomeRemetente }])[0]);
  }

  if (!alvos.length) {
    const pergunta = 'Bem-vinda pra quem? Marca a pessoa aí que eu mando a cartinha.' + pvMod.DEBOCHE;
    salvarTrocaCurta(dados, pergunta);
    await responder(sock, dados, pergunta, msgOriginal);
    await concluirAmpulheta();
    return true;
  }

  const mentions = [];
  for (const pessoa of alvos) {
    const jid = await pessoasUtil.resolverJidMencao(sock, pessoa, dados);
    if (jid && !mentions.includes(jid)) mentions.push(jid);
  }
  const mencoesTexto = mentions.map((jid) => '@' + pessoasUtil.numeroDoJid(jid)).join(' ');
  const cartinha = boasVindas.montarCartinha(mencoesTexto);
  if (!cartinha || !mentions.length) {
    const falha = 'Não consegui marcar a pessoa pra mandar a cartinha. Marca ela de novo aí.' + pvMod.DEBOCHE;
    salvarTrocaCurta(dados, falha);
    await responder(sock, dados, falha, msgOriginal);
    await concluirAmpulheta();
    return true;
  }
  const conteudo = { text: cartinha, mentions };
  if (msgOriginal) await sock.sendMessage(dados.chatId, conteudo, { quoted: msgOriginal });
  else await sock.sendMessage(dados.chatId, conteudo);
  salvarTrocaCurta(dados, cartinha);
  await concluirAmpulheta();
  return true;
}
}

module.exports = { criarFluxoBoasVindas };
