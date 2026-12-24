// Testes chamado x citado: tocar no nome nao e chamar.
// Regra aprovada: terceira pessoa clara so reage 🙂, "nao e pra vc" e
// silencio total, ambiguo erra falando. Numeros/nomes ficticios.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DONA_NUMERO = '5511999990002'; // ficticio
process.env.DONA_NOME = 'Luares';
process.env.JARVES_MEMORIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-chamada-'));

const { classificarChamada } = require('../whatsapp/chamada');

function nivel(texto, extras = {}) {
  return classificarChamada({ texto, ehGrupo: true, ...extras }).nivel;
}

test('terceira pessoa clara: citado, reage, nao responde texto', () => {
  const frases = [
    'o Jarvis mentiu ontem',
    'vc ja chamou o Jarvis de mentiroso, nao vai ser vc tb',
    'pergunta pro Jarvis depois',
    'ontem o jarvis caiu de novo',
    'Fulano, o Jarvis fez aquilo',
    'esse Jarvis ai e melhor que o outro bot'
  ];
  for (const frase of frases) {
    const r = classificarChamada({ texto: frase, ehGrupo: true });
    assert.strictEqual(r.nivel, 'terceira-pessoa', frase);
    assert.strictEqual(r.chamado, false, frase);
    assert.strictEqual(r.reagir, true, frase);
  }
  // Nome so dentro do texto citado, mensagem atual pra outra pessoa.
  const citado = classificarChamada({
    texto: 'Fulano, olha isso aqui',
    textoCitado: 'o Jarvis mentiu na resposta',
    ehGrupo: true
  });
  assert.strictEqual(citado.nivel, 'terceira-pessoa');
  assert.strictEqual(citado.reagir, true);
});

test('nao e pra ele: silencio total, sem reacao', () => {
  const frases = [
    'Jarvis, de novo: a msg nao e pra vc. Ta ruim o entendimento ai, moco...',
    'Jarvis, nao te chamei',
    'so citei seu nome, Jarvis',
    'nao era pra vc responder, Jarvis',
    'ninguem te chamou, Jarvis'
  ];
  for (const frase of frases) {
    const r = classificarChamada({ texto: frase, ehGrupo: true });
    assert.strictEqual(r.nivel, 'nao-e-pra-ele', frase);
    assert.strictEqual(r.chamado, false, frase);
    assert.strictEqual(r.reagir, false, frase);
  }
});

test('chamado de verdade e ambiguo errando falando', () => {
  const chamados = [
    'Jarvis, quanto e 2+2?',
    'Jarves baixa isso pra mim',
    'oi Jarvis, me explica isso',
    'Jarvis, voce errou nisso', // afirmacao dirigida: fluxo critico existente
    'Jarvis voce errou nisso',
    'Jarvis',
    'Jarvis?'
  ];
  for (const frase of chamados) {
    assert.strictEqual(nivel(frase), 'chamado', frase);
  }
  // Ambiguo: nao da pra ter certeza, responde mesmo assim.
  const ambiguo = classificarChamada({ texto: 'Jarvis ontem foi engraçado', ehGrupo: true });
  assert.strictEqual(ambiguo.nivel, 'ambiguo');
  assert.strictEqual(ambiguo.chamado, true);
  assert.strictEqual(ambiguo.reagir, false);

  // Marcacao @ real: pergunta e @ sozinho chamam; falando dele, reage.
  assert.strictEqual(nivel('quanto e isso?', { mencaoReal: true }), 'chamado');
  assert.strictEqual(nivel('', { mencaoReal: true }), 'chamado');
  assert.strictEqual(nivel('o Jarvis mentiu', { mencaoReal: true }), 'terceira-pessoa');

  // Resposta a fala dele continua a conversa, mesmo sem pergunta.
  assert.strictEqual(nivel('entendi, mas e o outro?', { respondeuBot: true }), 'chamado');
  // Sem nome em lugar nenhum: nao foi chamado.
  assert.strictEqual(nivel('alguem viu o jogo ontem?'), 'sem-chamada');
  // PV como hoje.
  assert.strictEqual(
    classificarChamada({ texto: 'o Jarvis mentiu', ehGrupo: false }).nivel,
    'chamado'
  );
});

// --- Ponta a ponta: leitor -> (reacao | silencio | orquestrador) ---
test('ponta a ponta: reacao, silencio, resposta e fail-open', async () => {
  function stub(caminho, exports) {
    const resolvido = require.resolve(caminho);
    require.cache[resolvido] = { id: resolvido, filename: resolvido, loaded: true, exports };
  }
  let trocasSalvas = 0;
  stub('../core/llm', { responder: async () => 'Resposta normal.' });
  stub('../apis/busca', {
    extrairLink: () => '',
    buscarFatos: async () => ({ trechos: [] })
  });
  stub('../ferramentas/memoria/curta', {
    buscarJanela: () => [],
    buscar: () => [],
    adicionarTroca: () => { trocasSalvas++; return { ok: true }; },
    limparGrupo: () => ({ ok: true }),
    limparTudo: () => ({ ok: true })
  });
  stub('../ferramentas/memoria/fatos', {
    buscarDisputaAtiva: () => null,
    buscarFatos: () => [],
    salvarFato: () => ({ ok: false }),
    limparGrupo: () => ({ ok: true }),
    limparTudo: () => ({ ok: true })
  });
  stub('../ferramentas/memoria/temas', {
    buscarResumo: () => '',
    buscarTemas: () => ({}),
    registrarFatoAprovado: () => ({ ok: true }),
    sincronizarComFatos: () => ({ ok: true }),
    limparGrupo: () => ({ ok: true }),
    limparTudo: () => ({ ok: true })
  });
  delete require.cache[require.resolve('../core/orquestrador')];
  const { orquestrar } = require('../core/orquestrador');
  const { lerMensagem, definirInicio } = require('../whatsapp/leitor');
  definirInicio(Date.now() - 60000);

  const GRUPO = 'grupo@g.us';
  const BOT = '5511999990099@s.whatsapp.net';
  const PESSOA = '5511999990001@s.whatsapp.net';
  const OUTRO = '5511999990003@s.whatsapp.net';

  function sockFalso(enviadas) {
    return {
      user: { id: BOT, lid: '999999999999999@lid' },
      signalRepository: { lidMapping: { getPNForLID: async () => null } },
      groupMetadata: async () => ({ participants: [] }),
      sendMessage: async (destino, conteudo) => {
        enviadas.push({ destino, conteudo });
        return {};
      }
    };
  }
  function msgGrupo(texto, id, extras = {}) {
    const contextInfo = { mentionedJid: extras.mencionados || [] };
    if (extras.citado) {
      contextInfo.participant = extras.citado.participant;
      contextInfo.stanzaId = 'citada-' + id;
      contextInfo.quotedMessage = { conversation: extras.citado.texto };
    }
    return {
      key: { remoteJid: GRUPO, id, participant: extras.participant || PESSOA },
      pushName: extras.pushName || 'Pessoa Ficticia',
      messageTimestamp: Math.floor(Date.now() / 1000),
      message: { extendedTextMessage: { text: texto, contextInfo } }
    };
  }
  // Replica o portao do index.js: janela sempre, depois reage, cala
  // ou orquestra.
  async function processar(texto, id, extras = {}) {
    const enviadas = [];
    const sock = sockFalso(enviadas);
    const msg = msgGrupo(texto, id, extras);
    const dados = lerMensagem(sock, msg, { paraJanela: true });
    assert.ok(dados, 'leitor devolve dados para a janela');
    if (dados.ehGrupo && !dados.foiChamado && !dados.soReagir) {
      return { enviadas, dados };
    }
    if (dados.soReagir) {
      await sock.sendMessage(dados.chatId, {
        react: { text: dados.reagirCom, key: { remoteJid: dados.chatId, id: dados.messageId, fromMe: false, participant: dados.participant } }
      });
      return { enviadas, dados };
    }
    await orquestrar(sock, dados, msg);
    return { enviadas, dados };
  }
  const reacoes = (e) => e.filter((x) => x.conteudo.react).map((x) => x.conteudo.react.text);
  const textos = (e) => e.filter((x) => x.conteudo.text).map((x) => x.conteudo.text);

  // 1) Terceira pessoa: so reacao 🙂, nenhum texto, nada salvo na curta.
  const e1 = await processar('o Jarvis mentiu ontem', 'c1');
  assert.strictEqual(e1.dados.nivelChamada, 'terceira-pessoa');
  assert.deepStrictEqual(reacoes(e1.enviadas), ['🙂']);
  assert.strictEqual(textos(e1.enviadas).length, 0);
  assert.strictEqual(trocasSalvas, 0, 'citado nao salva troca na curta');

  // Nome so no citado, resposta pra outra pessoa: idem.
  const e1b = await processar('Fulano, olha isso aqui', 'c1b', {
    citado: { participant: OUTRO, texto: 'o Jarvis mentiu na resposta' }
  });
  assert.deepStrictEqual(reacoes(e1b.enviadas), ['🙂']);
  assert.strictEqual(textos(e1b.enviadas).length, 0);
  assert.strictEqual(trocasSalvas, 0);

  // 2) Nao e pra ele: silencio total, nem reacao.
  const e2 = await processar('Jarvis, de novo: a msg nao e pra vc', 'c2');
  assert.strictEqual(e2.dados.nivelChamada, 'nao-e-pra-ele');
  assert.strictEqual(e2.enviadas.length, 0);
  assert.strictEqual(trocasSalvas, 0);

  // Chamado de verdade e ambiguo: responde texto e salva a troca.
  const e3 = await processar('Jarvis, quanto e 2+2?', 'c3');
  assert.ok(textos(e3.enviadas).length >= 1, 'vocativo com pergunta responde');
  const e4 = await processar('Jarvis ontem foi engraçado', 'c4');
  assert.strictEqual(e4.dados.nivelChamada, 'ambiguo');
  assert.ok(textos(e4.enviadas).length >= 1, 'ambiguo erra falando');
  assert.ok(trocasSalvas >= 2, 'conversa dele salva na curta');

  // Afirmacao dirigida chega ao fluxo normal (pensamento critico).
  const e5 = await processar('Jarvis, voce errou nisso', 'c5');
  assert.ok(textos(e5.enviadas).length >= 1, 'afirmacao dirigida responde');

  // So o nome, sem pergunta: comportamento atual preservado (🫶).
  const e6 = await processar('Jarvis', 'c6');
  assert.deepStrictEqual(reacoes(e6.enviadas), ['🫶']);
  assert.strictEqual(textos(e6.enviadas).length, 0);

  // @ sem texto: comportamento atual preservado (foiChamado).
  const dadosMencao = lerMensagem(
    sockFalso([]),
    msgGrupo('@5511999990099', 'c7', { mencionados: [BOT] }),
    { paraJanela: true }
  );
  assert.strictEqual(dadosMencao.foiChamado, true);
  assert.strictEqual(dadosMencao.nivelChamada, 'chamado');

  // Pendente sem nome: "sim" volta para a janela (index confere a
  // oferta de PV) e continuacao citando o bot e chamada.
  const dadosSim = lerMensagem(sockFalso([]), msgGrupo('sim', 'c8'), { paraJanela: true });
  assert.ok(dadosSim, 'aceite pendente nao some no leitor');
  assert.strictEqual(dadosSim.foiChamado, false);
  const dadosContinuacao = lerMensagem(
    sockFalso([]),
    msgGrupo('entendi, mas e o outro?', 'c9', {
      citado: { participant: BOT, texto: 'resposta anterior do bot' }
    }),
    { paraJanela: true }
  );
  assert.strictEqual(dadosContinuacao.foiChamado, true);

  // Fail-open: classificacao lancando erro volta ao comportamento
  // antigo (ouviu o nome, responde) em vez de travar calado.
  const dadosFalha = lerMensagem(
    sockFalso([]),
    msgGrupo('o Jarvis mentiu ontem', 'c10'),
    {
      paraJanela: true,
      classificadorChamada: () => { throw new Error('bug forcado'); }
    }
  );
  assert.strictEqual(dadosFalha.foiChamado, true, 'erro na classificacao nao deixa ele mudo');
  assert.strictEqual(dadosFalha.motivoChamada, 'classificacao-falhou');
});
