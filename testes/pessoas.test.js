// Testes de identidade/mencao e simulacao ponta a ponta com sock falso.
// Numeros todos ficticios. node --test whatsapp/pessoas.test.js
const test = require('node:test');
const assert = require('node:assert');

process.env.DONA_NUMERO = '5511999990002'; // ficticio, so para o teste
process.env.DONA_NOME = 'Luares';

const pessoasUtil = require('../whatsapp/pessoas');
const { lerMensagem, definirInicio } = require('../whatsapp/leitor');
const { enviarTextoUnico } = require('../whatsapp/responder');

definirInicio(Date.now() - 60000);

const LID_MARCELO = '111111111111111@lid';
const PN_MARCELO = '5511999990001@s.whatsapp.net';
const LID_OUTRO = '222222222222222@lid';
const PN_OUTRO = '5511999990003@s.whatsapp.net';

function sockFalso(enviadas, opcoes = {}) {
  return {
    user: { id: '5511999990099@s.whatsapp.net', lid: '999999999999999@lid' },
    signalRepository: {
      lidMapping: {
        getPNForLID: async (lid) => (opcoes.mapaLid && opcoes.mapaLid[lid]) || null
      }
    },
    groupMetadata: async () => ({
      participants: [{ id: LID_OUTRO, lid: LID_OUTRO, phoneNumber: PN_OUTRO }]
    }),
    sendMessage: async (destino, conteudo, opcoesEnvio) => {
      enviadas.push({ destino, conteudo, opcoesEnvio });
      return {};
    }
  };
}

function msgGrupo(texto, extras = {}) {
  return {
    key: {
      remoteJid: 'grupo@g.us',
      id: extras.id || 'm1',
      participant: LID_MARCELO,
      participantAlt: PN_MARCELO
    },
    pushName: 'Marcelo HF',
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: {
      extendedTextMessage: {
        text: texto,
        contextInfo: { mentionedJid: extras.mencionados || [] }
      }
    }
  };
}

test('leitor: nome de exibicao entra, LID cru nao entra no texto', () => {
  const enviadas = [];
  const dados = lerMensagem(sockFalso(enviadas),
    msgGrupo('Jarves, avisa o @222222222222222 que cheguei', { mencionados: [LID_OUTRO] }),
    { paraJanela: true });
  assert.strictEqual(dados.nomeRemetente, 'Marcelo HF');
  assert.doesNotMatch(dados.texto, /222222222222222/);
  assert.doesNotMatch(dados.texto, /111111111111111/);
  const marcelo = pessoasUtil.acharPorNome(dados.pessoas, 'Marcelo HF');
  assert.ok(marcelo.jids.includes(PN_MARCELO)); // participantAlt virou JID de telefone
  assert.ok(marcelo.jids.includes(LID_MARCELO));
});

test('responder: @Nome vira mencao de verdade com JID de telefone', async () => {
  const enviadas = [];
  const dados = lerMensagem(sockFalso(enviadas), msgGrupo('Jarves, oi'), { paraJanela: true });
  await enviarTextoUnico(sockFalso(enviadas), dados.chatId,
    'Entendido, @Marcelo HF. Estou pronto pra ajudar.', null, dados);
  assert.strictEqual(enviadas.length, 1);
  assert.deepStrictEqual(enviadas[0].conteudo.mentions, [PN_MARCELO]);
  assert.match(enviadas[0].conteudo.text, /@5511999990001/); // token da mencao
  assert.doesNotMatch(enviadas[0].conteudo.text, /111111111111111/); // LID nao sai
});

test('responder: LLM cuspindo @<lid> conhecido vira mencao; desconhecido nao sai cru', async () => {
  const enviadas = [];
  const dados = lerMensagem(sockFalso(enviadas),
    msgGrupo('Jarves, oi', { mencionados: [LID_OUTRO] }), { paraJanela: true });
  await enviarTextoUnico(sockFalso(enviadas), dados.chatId,
    'Entendido, @111111111111111. E avisa o @333333333333333 tambem.', null, dados);
  const { text, mentions } = enviadas[0].conteudo;
  assert.deepStrictEqual(mentions, [PN_MARCELO]);
  assert.doesNotMatch(text, /333333333333333/);
  assert.doesNotMatch(text, /111111111111111/);
});

test('resolucao LID->telefone: lidMapping, groupMetadata e fallback LID', async () => {
  const pessoaOutro = pessoasUtil.montarPessoas([{ jids: [LID_OUTRO], nome: 'Outra Pessoa' }])[0];

  const viaMapa = await pessoasUtil.resolverJidMencao(
    sockFalso([], { mapaLid: { [LID_OUTRO]: PN_OUTRO } }), pessoaOutro, {});
  assert.strictEqual(viaMapa, PN_OUTRO);

  const viaGrupo = await pessoasUtil.resolverJidMencao(
    sockFalso([]), pessoaOutro, { ehGrupo: true, chatId: 'grupo@g.us' });
  assert.strictEqual(viaGrupo, PN_OUTRO);

  const semResolver = {
    signalRepository: { lidMapping: { getPNForLID: async () => { throw new Error('sem cache'); } } },
    groupMetadata: async () => { throw new Error('sem metadata'); }
  };
  // A ponte PN<->LID ficou no cache: mesmo sem resolver de novo, o
  // telefone conhecido sob o outro formato e reaproveitado.
  const viaCache = await pessoasUtil.resolverJidMencao(
    semResolver, pessoasUtil.montarPessoas([{ jids: [LID_OUTRO], nome: '' }])[0],
    { ehGrupo: true, chatId: 'grupo@g.us' });
  assert.strictEqual(viaCache, PN_OUTRO);

  const pessoaNova = pessoasUtil.montarPessoas([{ jids: ['555555555555555@lid'], nome: 'Nova' }])[0];
  const fallback = await pessoasUtil.resolverJidMencao(
    semResolver, pessoaNova, { ehGrupo: true, chatId: 'grupo@g.us' });
  assert.strictEqual(fallback, '555555555555555@lid'); // marca com o LID, nao quebra
});

test('legenda/continuao: prepararTextoComMencoes sanitiza qualquer saida', async () => {
  const dados = lerMensagem(sockFalso([]), msgGrupo('Jarves, oi'), { paraJanela: true });
  const preparado = await pessoasUtil.prepararTextoComMencoes(
    sockFalso([]), 'Foto pra @Marcelo HF e pro @444444444444444', dados);
  assert.deepStrictEqual(preparado.mentions, [PN_MARCELO]);
  assert.doesNotMatch(preparado.texto, /444444444444444/);
});

// --- Simulacao ponta a ponta: leitor -> orquestrador -> responder ---
test('ponta a ponta: Luares dona, lua e ambiguo com sock falso', async () => {
  const prompts = [];
  const fatosChamados = [];
  const trocas = [];

  function stub(caminho, exports) {
    const resolvido = require.resolve(caminho);
    require.cache[resolvido] = { id: resolvido, filename: resolvido, loaded: true, exports };
  }
  stub('../core/llm', {
    responder: async (prompt) => {
      prompts.push(prompt);
      return 'Entendido, @Marcelo HF. Pronto pra ajudar.';
    }
  });
  (function (s) { stub('../servicos/busca-midia', s); stub('../assuntos/busca-factual', s); })({
    extrairLink: () => '',
    buscarFatos: async () => ({ trechos: [{ titulo: 'Lua', trecho: 'A lua cheia e a fase em que o disco lunar aparece totalmente iluminado.', link: 'https://exemplo.test/lua' }] })
  });
  stub('../memoria/curta', {
    buscarJanela: () => [],
    buscar: () => [],
    adicionarTroca: (chatId, dados, resposta) => { trocas.push({ dados, resposta }); return { ok: true }; },
    limparGrupo: () => ({ ok: true }),
    limparTudo: () => ({ ok: true })
  });
  stub('../memoria/fatos', {
    buscarDisputaAtiva: () => null,
    buscarFatos: () => [],
    salvarFato: (...args) => { fatosChamados.push(args); return { ok: false }; },
    limparGrupo: () => ({ ok: true }),
    limparTudo: () => ({ ok: true })
  });
  stub('../memoria/temas', {
    buscarResumo: () => '',
    buscarTemas: () => ({}),
    registrarFatoAprovado: () => ({ ok: true }),
    sincronizarComFatos: () => ({ ok: true }),
    limparGrupo: () => ({ ok: true }),
    limparTudo: () => ({ ok: true })
  });
  delete require.cache[require.resolve('../core/orquestrador')];
  const { orquestrar } = require('../core/orquestrador');

  // 0) Citando/marcando SO a Luares, sem chamar o Jarves: nao responde,
  // nao salva troca. Classificar Luares x lua e so contexto, nao chamada.
  const enviadas0 = [];
  const sock0 = sockFalso(enviadas0);
  const msg0 = msgGrupo('Luares, olha isso aqui', { id: 's0', mencionados: ['5511999990002@s.whatsapp.net'] });
  const dados0 = lerMensagem(sock0, msg0, { paraJanela: true });
  assert.strictEqual(dados0.foiChamado, false);
  const trocasAntes = trocas.length;
  await orquestrar(sock0, dados0, msg0);
  assert.strictEqual(enviadas0.length, 0, 'nao respondeu sem ser chamado');
  assert.strictEqual(trocas.length, trocasAntes, 'nao salvou troca na curta');

  // 1) Citando a Luares dona, com o Jarves chamado
  const enviadas1 = [];
  const sock1 = sockFalso(enviadas1);
  const msg1 = msgGrupo('Jarves, a Luares falou que amanhã tem encontro', { id: 's1' });
  const dados1 = lerMensagem(sock1, msg1, { paraJanela: true });
  await orquestrar(sock1, dados1, msg1);
  assert.match(prompts[0], /Luares aqui = a dona/);
  assert.match(prompts[0], /Quem chamou: Marcelo HF/);
  assert.doesNotMatch(prompts[0], /111111111111111/);
  const resposta1 = enviadas1.find((e) => e.conteudo.text && e.conteudo.text.includes('Entendido'));
  assert.ok(resposta1, 'respondeu no grupo');
  assert.deepStrictEqual(resposta1.conteudo.mentions, [PN_MARCELO]);
  assert.doesNotMatch(resposta1.conteudo.text, /111111111111111/);

  // 2) Falando da lua: nota de astro e nenhum fato sobre a dona
  const enviadas2 = [];
  const sock2 = sockFalso(enviadas2);
  const msg2 = msgGrupo('Jarves, a lua está cheia hoje?', { id: 's2' });
  const dados2 = lerMensagem(sock2, msg2, { paraJanela: true });
  const fatosAntes = fatosChamados.length;
  await orquestrar(sock2, dados2, msg2);
  assert.match(prompts[1], /o astro e o clarao dele/);
  assert.strictEqual(fatosChamados.length, fatosAntes);

  // 3) Ambiguo solto: pergunta curta, sem chamar o LLM nem assumir a dona
  const enviadas3 = [];
  const sock3 = sockFalso(enviadas3);
  const msg3 = msgGrupo('Jarves, luares', { id: 's3' });
  const dados3 = lerMensagem(sock3, msg3, { paraJanela: true });
  const promptsAntes = prompts.length;
  await orquestrar(sock3, dados3, msg3);
  assert.strictEqual(prompts.length, promptsAntes);
  const pergunta = enviadas3.find((e) => e.conteudo.text && e.conteudo.text.includes('minha dona, ou da lua'));
  assert.ok(pergunta, 'perguntou em vez de assumir');
});
