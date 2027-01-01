// Testes chamado x citado: tocar no nome nao e chamar.
// Regra aprovada: terceira pessoa clara so reage 🙂, "nao e pra vc" e
// silencio total, e sem vocativo/@/citada dele com pedido nao foi
// chamado — nome solto e ambiguo calam, so janela das 10.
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
  // Terceira pessoa no texto atual continua reagindo (decisao mantida).
  const reacao = classificarChamada({
    texto: 'Melhor foi a reacao do Jarves: 🙂',
    ehGrupo: true
  });
  assert.strictEqual(reacao.nivel, 'terceira-pessoa');
  assert.strictEqual(reacao.reagir, true);
});

test('nome so no citado: silencio total, sem reacao (caso Falou tudo)', () => {
  // Caso real: responder citando mensagem de terceiro que menciona o
  // Jarves, sem nome dele no texto atual, nao e falar com ele nem dele.
  for (const entrada of [
    { texto: 'Falou tudo 👏', textoCitado: 'Seu codigo nao ta disponivel, Jarves. E ai?' },
    { texto: 'Fulano, olha isso aqui', textoCitado: 'o Jarvis mentiu na resposta' },
    { texto: 'concordo com isso', textoCitado: 'o Jarvis fez aquilo ontem' }
  ]) {
    const r = classificarChamada({ ...entrada, ehGrupo: true });
    assert.strictEqual(r.nivel, 'sem-chamada', entrada.texto);
    assert.strictEqual(r.motivo, 'nome-so-no-citado', entrada.texto);
    assert.strictEqual(r.chamado, false, entrada.texto);
    assert.strictEqual(r.reagir, false, entrada.texto);
  }
  // Nome no texto atual + citada continua chamado (responde a citada).
  const nomeCitada = classificarChamada({
    texto: 'Jarves, olha isso aqui',
    textoCitado: 'o Jarvis mentiu na resposta',
    ehGrupo: true
  });
  assert.strictEqual(nomeCitada.nivel, 'chamado');
  assert.strictEqual(nomeCitada.chamado, true);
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

test('chamado de verdade; nome solto/ambiguo sem vocativo cala', () => {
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
  // Nome solto sem vocativo: nao chamaram ele, silencio total.
  const ambiguo = classificarChamada({ texto: 'Jarvis ontem foi engraçado', ehGrupo: true });
  assert.strictEqual(ambiguo.nivel, 'sem-chamada');
  assert.strictEqual(ambiguo.chamado, false);
  assert.strictEqual(ambiguo.reagir, false);

  // Marcacao @ real: pergunta e @ sozinho chamam; falando dele, reage.
  assert.strictEqual(nivel('quanto e isso?', { mencaoReal: true }), 'chamado');
  assert.strictEqual(nivel('', { mencaoReal: true }), 'chamado');
  assert.strictEqual(nivel('o Jarvis mentiu', { mencaoReal: true }), 'terceira-pessoa');

  // Citar fala dele com pergunta/pedido/continuacao chama; citar e
  // soltar legenda curta ("Aqui.", "entendi") nao chama.
  assert.strictEqual(nivel('entendi, mas e o outro?', { respondeuBot: true }), 'chamado');
  assert.strictEqual(nivel('fala mais', { respondeuBot: true }), 'chamado');
  assert.strictEqual(nivel('voce mentiu nisso', { respondeuBot: true }), 'chamado');
  assert.strictEqual(nivel('Aqui.', { respondeuBot: true }), 'sem-chamada');
  assert.strictEqual(nivel('entendi', { respondeuBot: true }), 'sem-chamada');
  // Sem nome em lugar nenhum: nao foi chamado.
  assert.strictEqual(nivel('alguem viu o jogo ontem?'), 'sem-chamada');
  // PV como hoje.
  assert.strictEqual(
    classificarChamada({ texto: 'o Jarvis mentiu', ehGrupo: false }).nivel,
    'chamado'
  );
});

// --- Ponta a ponta: leitor -> (reacao | silencio | orquestrador) ---
test('ponta a ponta: reacao, silencio, resposta e classificacao quebrada', async () => {
  function stub(caminho, exports) {
    const resolvido = require.resolve(caminho);
    require.cache[resolvido] = { id: resolvido, filename: resolvido, loaded: true, exports };
  }
  let trocasSalvas = 0;
  stub('../core/llm', { responder: async () => 'Resposta normal.' });
  (function (s) { stub('../servicos/busca-midia', s); stub('../assuntos/busca-factual', s); })({
    extrairLink: () => '',
    buscarFatos: async () => ({ trechos: [] })
  });
  stub('../memoria/curta', {
    buscarJanela: () => [],
    buscar: () => [],
    adicionarTroca: () => { trocasSalvas++; return { ok: true }; },
    limparGrupo: () => ({ ok: true }),
    limparTudo: () => ({ ok: true })
  });
  stub('../memoria/fatos', {
    buscarDisputaAtiva: () => null,
    buscarFatos: () => [],
    salvarFato: () => ({ ok: false }),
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

  // Nome so no citado, resposta pra outra pessoa (caso "Falou tudo"):
  // silencio total, nem reacao, so janela das 10.
  const e1b = await processar('Falou tudo 👏', 'c1b', {
    citado: { participant: OUTRO, texto: 'Seu codigo nao ta disponivel, Jarves. E ai?' }
  });
  assert.strictEqual(e1b.dados.nivelChamada, 'sem-chamada');
  assert.strictEqual(e1b.dados.soReagir, false);
  assert.strictEqual(e1b.enviadas.length, 0, 'nome so no citado nao reage nem responde');
  assert.strictEqual(trocasSalvas, 0);

  // 2) Nao e pra ele: silencio total, nem reacao.
  const e2 = await processar('Jarvis, de novo: a msg nao e pra vc', 'c2');
  assert.strictEqual(e2.dados.nivelChamada, 'nao-e-pra-ele');
  assert.strictEqual(e2.enviadas.length, 0);
  assert.strictEqual(trocasSalvas, 0);

  // Chamado de verdade responde e salva; nome solto cala sem salvar.
  const e3 = await processar('Jarvis, quanto e 2+2?', 'c3');
  assert.ok(textos(e3.enviadas).length >= 1, 'vocativo com pergunta responde');
  const salvasAntes = trocasSalvas;
  const e4 = await processar('Jarvis ontem foi engraçado', 'c4');
  assert.strictEqual(e4.dados.nivelChamada, 'sem-chamada');
  assert.strictEqual(e4.enviadas.length, 0, 'sem vocativo, silencio total');
  assert.strictEqual(trocasSalvas, salvasAntes, 'sem chamada nao salva troca');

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

  // Pendente sem nome: "sim" so volta para a janela, nao chama ele;
  // continuacao citando o bot com pergunta e chamada.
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

  // Classificacao lancando erro nao ressuscita conversa alheia: nome
  // solto cala, vocativo de verdade continua chamando.
  const dadosFalha = lerMensagem(
    sockFalso([]),
    msgGrupo('o Jarvis mentiu ontem', 'c10'),
    {
      paraJanela: true,
      classificadorChamada: () => { throw new Error('bug forcado'); }
    }
  );
  assert.strictEqual(dadosFalha.foiChamado, false, 'erro na classificacao nao inventa chamada');
  assert.strictEqual(dadosFalha.motivoChamada, 'classificacao-falhou');
  const dadosFalhaVocativo = lerMensagem(
    sockFalso([]),
    msgGrupo('Jarvis, quanto e 2+2?', 'c11'),
    {
      paraJanela: true,
      classificadorChamada: () => { throw new Error('bug forcado'); }
    }
  );
  assert.strictEqual(dadosFalhaVocativo.foiChamado, true, 'vocativo chama mesmo com classificacao quebrada');
});

test('saudacao leve dirigida a ele: so reage 🥰, sem texto (Lu 2026-12-27)', () => {
  const saudacoes = [
    'Jarvis, Jarvis bom dia', 'Jarvis bom dia', 'bom dia Jarvis',
    'Jarvis, bom dia', 'oi Jarvis', 'Jarvis oi', 'Jarves, oi',
    'Jarvis, tudo bem?', 'Jarvis tudo bem', 'e aí Jarvis',
    'Jarvis e aí', 'boa noite Jarvis', 'Jarvis, boa tarde',
    'Jarvis, boa noite, tudo bem?'
  ];
  for (const texto of saudacoes) {
    const r = classificarChamada({ texto, ehGrupo: true });
    assert.strictEqual(r.nivel, 'saudacao-leve', texto);
    assert.strictEqual(r.chamado, false, texto);
    assert.strictEqual(r.reagir, true, texto);
    assert.strictEqual(r.reagirCom, '🥰', texto);
  }
  // @ real ou citar fala dele com saudacao tambem so reage.
  for (const entrada of [
    { texto: 'oi', mencaoReal: true },
    { texto: 'bom dia', respondeuBot: true }
  ]) {
    const r = classificarChamada({ ...entrada, ehGrupo: true });
    assert.strictEqual(r.nivel, 'saudacao-leve', entrada.texto);
    assert.strictEqual(r.reagirCom, '🥰', entrada.texto);
  }
  // Saudacao solta ou nome so no citado: silencio total, sem 🥰.
  for (const entrada of [
    { texto: 'bom dia pessoal' },
    { texto: 'bom dia' },
    { texto: 'oi' },
    { texto: 'bom dia', textoCitado: 'Jarvis mentiu ontem' },
    { texto: 'Jarvis bom dia', encaminhada: true },
    { texto: 'Jarvis bom dia pra Maria' }
  ]) {
    const r = classificarChamada({ ...entrada, ehGrupo: true });
    assert.strictEqual(r.chamado, false, entrada.texto);
    assert.strictEqual(r.reagir, false, entrada.texto);
  }
  // Terceira pessoa continua 🙂, nao 🥰.
  for (const texto of ['o Jarvis bom dia', 'bom dia pro Jarvis', 'Jarvis mentiu']) {
    const r = classificarChamada({ texto, ehGrupo: true });
    assert.strictEqual(r.nivel, 'terceira-pessoa', texto);
    assert.strictEqual(r.reagirCom, '🙂', texto);
  }
  // Saudacao + pedido/pergunta continua chamado de verdade.
  for (const texto of [
    'Jarvis, bom dia, quanto é 2+2?', 'Jarvis bom dia, baixa isso',
    'bom dia Jarvis, baixa isso', 'Jarvis menu'
  ]) {
    assert.strictEqual(nivel(texto), 'chamado', texto);
  }
});

// Lu 2027-01-01: citar qualquer texto (autor qualquer) pedindo
// "lê em áudio" chama ele no grupo; sem citada, nao chama.
test('grupo: citar texto de qualquer autor e pedir le em audio chama', () => {
  for (const texto of ['Lê em audio', 'fala isso em audio', 'responde em audio']) {
    const r = classificarChamada({ texto, textoCitado: 'Texto de outra pessoa.', ehGrupo: true });
    assert.strictEqual(r.chamado, true, texto);
  }
  const semCitada = classificarChamada({ texto: 'Lê em audio', ehGrupo: true });
  assert.strictEqual(semCitada.chamado, false);
  const conversa = classificarChamada({ texto: 'concordo', textoCitado: 'Texto qualquer.', ehGrupo: true });
  assert.strictEqual(conversa.chamado, false);
});


test('grupo: citar video sem legenda e pedir resume em audio chama', () => {
  for (const texto of ['resume em audio', 'explica esse video em audio']) {
    const r = classificarChamada({ texto, textoCitado: '', temVideoCitada: true, ehGrupo: true });
    assert.strictEqual(r.chamado, true, texto);
  }
  const semVideo = classificarChamada({ texto: 'resume em audio', ehGrupo: true });
  assert.strictEqual(semVideo.chamado, false);
});
