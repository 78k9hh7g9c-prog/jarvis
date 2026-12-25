// Ajustes apos teste ao vivo: emoji do PV, marcacao por LID comparando
// com participantes do grupo, ticker com typo perguntando (PETR4v) e
// "o que voce mandou no PV?" fora do fluxo de resumo de estudo.
// Identificadores todos ficticios.
const test = require('node:test');
const assert = require('node:assert');

const pessoasUtil = require('../whatsapp/pessoas');
const financeiro = require('../assuntos/financeiro');
const pvMod = require('../core/conversa/pv');

const LID_DAN = '777777777777777@lid';
const PN_DAN = '5511999990010@s.whatsapp.net';
const LID_SEM_NOME = '888888888888888@lid';

test('marcacao: mencionado por LID casa com participante lid+telefone e nome de fala anterior', async () => {
  // Ela ja tinha falado no grupo: nome associado ao telefone.
  pessoasUtil.montarPessoas([{ jids: [PN_DAN], nome: "Dan Vall'Raz" }]);
  const dados = {
    ehGrupo: true,
    chatId: 'grupo@g.us',
    mencionados: [LID_DAN],
    pessoas: pessoasUtil.montarPessoas([{ jids: [LID_DAN], nome: '' }])
  };
  const sock = {
    groupMetadata: async () => ({
      participants: [{ id: LID_DAN, lid: LID_DAN, phoneNumber: PN_DAN }]
    })
  };
  await pessoasUtil.enriquecerComParticipantesGrupo(sock, dados);
  const dan = dados.pessoas[0];
  assert.strictEqual(dan.nome, "Dan Vall'Raz"); // nome sob o outro formato, com apostrofo
  assert.ok(dan.jids.includes(PN_DAN) && dan.jids.includes(LID_DAN));

  // LLM escreveu "@participante": sai mencao de verdade, sem o generico.
  const preparado = await pessoasUtil.prepararTextoComMencoes(sock, 'Oi @participante', dados);
  assert.deepStrictEqual(preparado.mentions, [PN_DAN]);
  assert.doesNotMatch(preparado.texto, /@participante/);
  assert.doesNotMatch(preparado.texto, /777777777777777/);

  // "@Nome" com apostrofo e espaco tambem vira mencao.
  const porNome = await pessoasUtil.prepararTextoComMencoes(sock, "Oi @Dan Vall'Raz, tudo bem?", dados);
  assert.deepStrictEqual(porNome.mentions, [PN_DAN]);
});

test('marcacao sem nome resolvido: menciona pelo LID, nunca "@participante"', async () => {
  const dados = {
    ehGrupo: true,
    chatId: 'grupo@g.us',
    mencionados: [LID_SEM_NOME],
    pessoas: pessoasUtil.montarPessoas([{ jids: [LID_SEM_NOME], nome: '' }])
  };
  const sock = { groupMetadata: async () => ({ participants: [] }) };
  const preparado = await pessoasUtil.prepararTextoComMencoes(sock, 'Oi @participante', dados);
  assert.deepStrictEqual(preparado.mentions, [LID_SEM_NOME]);
  assert.doesNotMatch(preparado.texto, /@participante/);
});

test('financeiro: PETR4v pergunta, nao herda ativo da janela nem vira Chainlink', () => {
  const contexto = 'Jarves: Manda o link do estudo ou cola o texto. ' +
    'Fulano: quanto ta o bitcoin? Jarves: Bitcoin subiu.';
  const r = financeiro.classificar('Jarv quanto ta o PETR4v', { contextoRecente: contexto });
  assert.strictEqual(r.intencao, 'esclarecer-ticker');
  assert.strictEqual(r.esclarecimento.sugestao, 'PETR4');
  assert.strictEqual(r.esclarecimento.pergunta, 'Quis dizer PETR4? 🙄');
  assert.strictEqual(r.ativos.length, 0);

  // "manda o link" na janela nao e Chainlink.
  const semTypo = financeiro.classificar('e hoje?', {
    contextoRecente: 'Jarves: Manda o link do estudo ou cola o texto que voce quer resumir.'
  });
  assert.strictEqual(semTypo.financeiro, false);

  // Token desconhecido: pergunta o codigo, sem inventar ativo.
  const desconhecido = financeiro.classificar('quanto ta o ABC1x?');
  assert.strictEqual(desconhecido.intencao, 'esclarecer-ticker');
  assert.strictEqual(desconhecido.esclarecimento.sugestao, '');
  assert.match(desconhecido.esclarecimento.pergunta, /Qual é o código certo\?/);
});

test('PV: pergunta sobre o PV; emoji de PV so no PV, grupo com 🙄', () => {
  assert.strictEqual(pvMod.perguntaSobrePV('O que você mandou no PV?'), true);
  assert.strictEqual(pvMod.perguntaSobrePV('mandou o que no privado?'), true);
  assert.strictEqual(pvMod.perguntaSobrePV('manda no PV'), false);
  for (const msg of [pvMod.MENSAGENS.confirmacaoGrupo, pvMod.MENSAGENS.falhaGrupo,
    pvMod.MENSAGENS.recusaAck, pvMod.MENSAGENS.ofertaLonga]) {
    assert.ok(msg.endsWith('🙄'), msg);
    assert.ok(!msg.includes('😅😊'), msg);
  }
  assert.ok(pvMod.MENSAGENS.jaNoPV.endsWith('😅😊'));
  assert.ok(pvMod.MENSAGENS.querContinuar.endsWith('🙄')); // generica, nao e so de PV
});

// --- Ponta a ponta com sock falso ---
test('ponta a ponta: PETR4v pergunta e sim cota; PV nao cai em resumo; oi marca de verdade', async () => {
  function stub(caminho, exports) {
    const resolvido = require.resolve(caminho);
    require.cache[resolvido] = { id: resolvido, filename: resolvido, loaded: true, exports };
  }
  stub('../core/llm', {
    responder: async (prompt) => {
      if (prompt.includes('manda um oi')) return 'Oi @participante';
      return 'Resposta normal.';
    }
  });
  (function (s) { stub('../servicos/busca-midia', s); stub('../assuntos/busca-factual', s); })({ extrairLink: () => '', buscarFatos: async () => ({ trechos: [] }) });
  stub('../assuntos/financeiro', {
    classificar: financeiro.classificar,
    detectarTickerComTypo: financeiro.detectarTickerComTypo,
    FRASE_ESCOPO: financeiro.FRASE_ESCOPO,
    consultar: async (classe) => ({
      resultados: classe.ativos.map((a) => ({ simbolo: a.simbolo })),
      falhas: [], agora: new Date()
    }),
    formatarResposta: (consulta) =>
      consulta.resultados.map((r) => r.simbolo + ': R$ 41,00 (fonte de teste)').join('\n'),
    montarEvidencia: () => ''
  });
  stub('../memoria/curta', {
    buscarJanela: () => [{ remetente: PN_DAN, nome: "Dan Vall'Raz", texto: 'oi gente' }],
    buscar: () => [],
    adicionarTroca: () => ({ ok: true }),
    limparGrupo: () => ({ ok: true }),
    limparTudo: () => ({ ok: true })
  });
  stub('../memoria/fatos', {
    buscarDisputaAtiva: () => null, buscarFatos: () => [],
    salvarFato: () => ({ ok: false }),
    limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
  });
  stub('../memoria/temas', {
    buscarResumo: () => '', buscarTemas: () => ({}),
    registrarFatoAprovado: () => ({ ok: true }),
    sincronizarComFatos: () => ({ ok: true }),
    limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
  });
  delete require.cache[require.resolve('../core/orquestrador')];
  const { orquestrar, ehPedidoResumoEstudo } = require('../core/orquestrador');
  const { lerMensagem, definirInicio } = require('../whatsapp/leitor');
  definirInicio(Date.now() - 60000);

  // Gatilho de resumo apertado.
  assert.strictEqual(ehPedidoResumoEstudo({ texto: 'O que você mandou no PV?', textoCitado: 'Resumo rápido do que rolou até agora' }), false);
  assert.strictEqual(ehPedidoResumoEstudo({ texto: 'Jarves, resume esse texto pra mim' }), true);
  assert.strictEqual(ehPedidoResumoEstudo({ texto: 'resume esse link https://exemplo.com/artigo' }), true);
  assert.strictEqual(ehPedidoResumoEstudo({ texto: 'olha esse link https://exemplo.com' }), false);
  assert.strictEqual(ehPedidoResumoEstudo({ texto: 'tava estudando ontem' }), false);

  const LID_QUEM = '666666666666666@lid';
  const PN_QUEM = '5511999990011@s.whatsapp.net';
  const GRUPO = 'grupo-ajustes@g.us';
  function sockFalso(enviadas) {
    return {
      user: { id: '5511999990099@s.whatsapp.net', lid: '999999999999999@lid' },
      signalRepository: { lidMapping: { getPNForLID: async () => null } },
      groupMetadata: async () => ({
        participants: [{ id: LID_DAN, lid: LID_DAN, phoneNumber: PN_DAN }]
      }),
      sendMessage: async (destino, conteudo) => { enviadas.push({ destino, conteudo }); return {}; }
    };
  }
  async function enviar(texto, id, extras = {}) {
    const enviadas = [];
    const sock = sockFalso(enviadas);
    const msg = {
      key: { remoteJid: GRUPO, id, participant: LID_QUEM, participantAlt: PN_QUEM },
      pushName: 'Quem Chamou',
      messageTimestamp: Math.floor(Date.now() / 1000),
      message: {
        extendedTextMessage: {
          text: texto,
          contextInfo: {
            mentionedJid: extras.mencionados || [],
            ...(extras.citado ? { quotedMessage: { conversation: extras.citado }, participant: '999999999999999@lid', stanzaId: 'citada1' } : {})
          }
        }
      }
    };
    const dados = lerMensagem(sock, msg, { paraJanela: true });
    await orquestrar(sock, dados, msg);
    return enviadas;
  }
  const textos = (e) => e.map((x) => x.conteudo.text || '');

  // 1) PETR4v: pergunta, nao cota nada.
  const e1 = await enviar('Jarv quanto ta o PETR4v', 'a1');
  assert.ok(textos(e1).includes('Quis dizer PETR4? 🙄'), textos(e1).join(' | '));
  assert.ok(!textos(e1).some((t) => /Chainlink|R\$/.test(t)));

  // 2) "sim": cota a PETR4 confirmada.
  const e2 = await enviar('Jarves, sim', 'a2');
  assert.ok(textos(e2).some((t) => t.includes('PETR4: R$ 41,00')), textos(e2).join(' | '));

  // 3) Manda no PV e depois pergunta o que mandou: responde do registro,
  // sem cair no resumo de estudo mesmo citando "Resumo rapido...".
  const e3 = await enviar('Jarves, manda no PV', 'a3');
  assert.ok(textos(e3).includes('Te chamei no PV. 🙄'));
  const pvEnviado = e3.find((x) => x.destino === PN_QUEM);
  assert.ok(pvEnviado, 'PV enviado');
  assert.match(pvEnviado.conteudo.text, /^Continuando daqui: 😅😊/);
  const e4 = await enviar('O que você mandou no PV?', 'a4', { citado: 'Resumo rápido do que rolou até agora' });
  assert.ok(textos(e4).some((t) => t.includes('Mandei a continuação')), textos(e4).join(' | '));
  assert.ok(!textos(e4).some((t) => /link do estudo/.test(t)));

  // 4) "manda um oi pro @Dan" (marcado por LID): oi com mencao real.
  const e5 = await enviar('Jarvis manda um oi pro @777777777777777', 'a5', { mencionados: [LID_DAN] });
  const oi = e5.find((x) => (x.conteudo.text || '').includes('Oi @'));
  assert.ok(oi, textos(e5).join(' | '));
  assert.deepStrictEqual(oi.conteudo.mentions, [PN_DAN]);
  assert.doesNotMatch(oi.conteudo.text, /@participante|777777777777777/);
});
