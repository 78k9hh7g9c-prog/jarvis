// Testes das boas-vindas manuais: so com pedido chamando ele e pessoa
// marcada/citada. Conversa comum nao dispara. Sem rede.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DONA_NUMERO = '5511999990002'; // ficticio
process.env.DONA_NOME = 'Luares';
process.env.JARVES_MEMORIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-boasvindas-'));
process.env.GROQ_API_KEY = 'teste';
delete process.env.GROQ_API_KEY_2;
delete process.env.GROQ_API_KEY_3;

const boasVindas = require('../core/conversa/boas-vindas');
const orquestrador = require('../core/orquestrador');
const { lerMensagem } = require('../whatsapp/leitor');

const BOT = '5511999990000@s.whatsapp.net';
const REMETENTE = '5511999990001@s.whatsapp.net';
const DONA = '5511999990002@s.whatsapp.net'; // bate com DONA_NUMERO ficticio acima
const ALVO = '5511999990003@s.whatsapp.net';
const ALVO2 = '5511999990004@s.whatsapp.net';
const GRUPO = '120363000000000000@g.us';

// Cartinha aprovada pela dona (versao corrigida so em pontuacao/fluidez).
const CARTINHA_ESPERADA = `💌 *Seja bem-vindo(a), @pessoa!*

Que bom te ver por aqui. Este é o nosso grupo de SD — um canto pra trocar ideia, aprender de boas, nada de competição de QI. 🙏✨

Pela comunidade, temos vários outros grupos, cada um com seu tema. Dá uma olhada, escolhe os que forem do seu interesse, entra, lança um tema e bom papo! ❤️

Se quiser, pode se apresentar. 🌹😎
E se precisar de mim, é só chamar: “Jarves, ...” que eu apareço. 😁

— Jarves, o agente da casa 🌙`;

function sockFake(enviadas) {
  return {
    user: { id: BOT },
    sendMessage: async (destino, conteudo, opcoes) => {
      enviadas.push({ destino, conteudo, opcoes });
      return {};
    }
  };
}

function msgGrupo(texto, contextInfo, remetente) {
  return {
    key: { remoteJid: GRUPO, id: 'm' + Math.random(), fromMe: false, participant: remetente || REMETENTE },
    pushName: 'Quem Pediu',
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: { extendedTextMessage: { text: texto, contextInfo: contextInfo || {} } }
  };
}

function cartinhas(enviadas) {
  return enviadas.filter((e) => e.conteudo && typeof e.conteudo.text === 'string' &&
    e.conteudo.text.includes('Seja bem-vindo(a)'));
}

test('snapshot: corpo da cartinha identico ao aprovado', () => {
  assert.strictEqual(boasVindas.CARTINHA, CARTINHA_ESPERADA);
  assert.strictEqual(
    boasVindas.montarCartinha('@5511999990003'),
    CARTINHA_ESPERADA.replace('@pessoa', '@5511999990003')
  );
  assert.strictEqual(boasVindas.montarCartinha(''), '');
});

test('detector: variacoes do pedido, sem roubar conversa comum', () => {
  assert.strictEqual(boasVindas.ehPedidoBoasVindas('dá bem-vinda a @participante, jarv'), true);
  assert.strictEqual(boasVindas.ehPedidoBoasVindas('Jarves, dá bem-vindo pra ele'), true);
  assert.strictEqual(boasVindas.ehPedidoBoasVindas('manda as boas-vindas pra ela, jarvis'), true);
  assert.strictEqual(boasVindas.ehPedidoBoasVindas('boas vindas pra @participante, jarv'), true);
  assert.strictEqual(boasVindas.ehPedidoBoasVindas('da bem vinda ai jarves'), true);
  // Conversa comum: sem chamar ele, ou sem pedido.
  assert.strictEqual(boasVindas.ehPedidoBoasVindas('bem-vindo, @participante!'), false);
  assert.strictEqual(boasVindas.ehPedidoBoasVindas('dá bem-vinda a ela aí, gente'), false);
  assert.strictEqual(boasVindas.ehPedidoBoasVindas('Jarves, ela é bem-vinda aqui'), false);
  assert.strictEqual(boasVindas.ehPedidoBoasVindas('não dá bem-vinda pra ele, jarv'), false);
  assert.strictEqual(boasVindas.ehPedidoBoasVindas('Jarves, quanto é 2+2?'), false);
});

test('gatilho com marcacao manda cartinha com mencao certa', async () => {
  const enviadas = [];
  const sock = sockFake(enviadas);
  const msg = msgGrupo('dá bem-vinda a @5511999990003, jarv', { mentionedJid: [ALVO] });
  const dados = lerMensagem(sock, msg);
  assert.ok(dados && dados.foiChamado, 'leitor entrega a chamada');
  assert.strictEqual(orquestrador.classificarTipoChamada(dados).tipo, 'boas-vindas');

  await orquestrador.orquestrar(sock, dados, msg);
  const enviadasCartinha = cartinhas(enviadas);
  assert.strictEqual(enviadasCartinha.length, 1);
  assert.strictEqual(enviadasCartinha[0].destino, GRUPO);
  assert.deepStrictEqual(enviadasCartinha[0].conteudo.mentions, [ALVO]);
  assert.strictEqual(
    enviadasCartinha[0].conteudo.text,
    CARTINHA_ESPERADA.replace('@pessoa', '@5511999990003')
  );
});

test('citada sem marcacao: alvo e o autor da citada', async () => {
  const enviadas = [];
  const sock = sockFake(enviadas);
  const msg = msgGrupo('dá bem-vinda pra ela, jarv', {
    participant: ALVO,
    stanzaId: 'citada1',
    quotedMessage: { conversation: 'oi gente, cheguei' }
  });
  const dados = lerMensagem(sock, msg);
  assert.ok(dados && dados.foiChamado);
  await orquestrador.orquestrar(sock, dados, msg);
  const enviadasCartinha = cartinhas(enviadas);
  assert.strictEqual(enviadasCartinha.length, 1);
  assert.deepStrictEqual(enviadasCartinha[0].conteudo.mentions, [ALVO]);
});

test('sem alvo identificavel pergunta quem e, sem cartinha', async () => {
  const enviadas = [];
  const sock = sockFake(enviadas);
  const msg = msgGrupo('dá bem-vinda aí, jarv', {});
  const dados = lerMensagem(sock, msg);
  assert.ok(dados && dados.foiChamado);
  await orquestrador.orquestrar(sock, dados, msg);
  assert.strictEqual(cartinhas(enviadas).length, 0);
  const textos = enviadas.map((e) => e.conteudo && e.conteudo.text).filter(Boolean);
  assert.ok(textos.some((t) => t.includes('Marca a pessoa') && t.includes('🙄')), textos.join(' | '));
});

test('conversa comum nao dispara: bem-vindo sem chamar ele', () => {
  const sock = sockFake([]);
  // Mesmo com o alvo marcado (e o fallback de digitos do leitor
  // achando que marcaram o bot pelo DDD igual), sem chamar ele pelo
  // nome/mencao real nao e pedido de boasVindas.
  for (const texto of ['bem-vindo, @5511999990003!', 'dá bem-vinda a @5511999990003, gente']) {
    const dados = lerMensagem(sock, msgGrupo(texto, { mentionedJid: [ALVO] }));
    assert.ok(dados);
    assert.strictEqual(boasVindas.ehPedidoBoasVindas(dados.texto, dados), false, texto);
  }
});

test('varias pessoas marcadas: uma cartinha marcando todas, bot fora', async () => {
  const enviadas = [];
  const sock = sockFake(enviadas);
  const msg = msgGrupo('dá bem-vinda a @5511999990003 e @5511999990004, jarv', {
    mentionedJid: [ALVO, BOT, ALVO2]
  });
  const dados = lerMensagem(sock, msg);
  assert.ok(dados && dados.foiChamado);
  await orquestrador.orquestrar(sock, dados, msg);
  const enviadasCartinha = cartinhas(enviadas);
  assert.strictEqual(enviadasCartinha.length, 1);
  assert.deepStrictEqual(enviadasCartinha[0].conteudo.mentions, [ALVO, ALVO2]);
  assert.ok(enviadasCartinha[0].conteudo.text.includes('@5511999990003 @5511999990004'));
});

test('PV: cartinha pra propria pessoa que pediu', async () => {
  const enviadas = [];
  const sock = sockFake(enviadas);
  const msg = {
    key: { remoteJid: REMETENTE, id: 'pv1', fromMe: false },
    pushName: 'Quem Pediu',
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: { conversation: 'dá bem-vinda pra mim' }
  };
  const dados = lerMensagem(sock, msg);
  assert.ok(dados);
  await orquestrador.orquestrar(sock, dados, msg);
  const enviadasCartinha = cartinhas(enviadas);
  assert.strictEqual(enviadasCartinha.length, 1);
  assert.deepStrictEqual(enviadasCartinha[0].conteudo.mentions, [REMETENTE]);
});

test('porta do grupo: vocativo no inicio sem virgula + da/recebe/acolhe chama e manda cartinha', async () => {
  // Caso real 2026-12-25: "Jarvis da bem vinda a @pessoa" era barrado
  // na porta do grupo (verbo fora da lista de pedidos do vocativo),
  // antes de chegar no detector/fluxo de boas-vindas. Nome ficticio.
  const variantes = [
    'Jarvis da bem vinda a @Participante Ficticia',
    'Jarves dá bem-vinda a @Participante Ficticia',
    'jarv da boas-vindas a @Participante Ficticia',
    'Jarvis, da bem vinda a @Participante Ficticia',
    'da bem-vinda a @Participante Ficticia, jarv',
    'Jarvis recebe a @Participante Ficticia com bem-vinda',
    'Jarves acolhe a @Participante Ficticia, bem-vinda pra ela',
    'Jarvis dar bem vinda a @Participante Ficticia',
    'Jarvis receber a @Participante Ficticia de bem-vinda',
    'Jarvis acolher a @Participante Ficticia com boas-vindas'
  ];
  for (const texto of variantes) {
    const enviadas = [];
    const sock = sockFake(enviadas);
    const msg = msgGrupo(texto, { mentionedJid: [ALVO] });
    const dados = lerMensagem(sock, msg);
    assert.ok(dados && dados.foiChamado, texto);
    assert.strictEqual(orquestrador.classificarTipoChamada(dados).tipo, 'boas-vindas', texto);
    await orquestrador.orquestrar(sock, dados, msg);
    const enviadasCartinha = cartinhas(enviadas);
    assert.strictEqual(enviadasCartinha.length, 1, texto);
    assert.deepStrictEqual(enviadasCartinha[0].conteudo.mentions, [ALVO], texto);
  }
});

test('porta do grupo: negativos nao viram boas-vindas automatica', () => {
  const sock = sockFake([]);
  // Sem chamar ele: conversa comum, sem cartinha.
  for (const texto of [
    'bem-vindo, @Participante Ficticia!',
    'da bem vinda a @Participante Ficticia, gente',
    'gente, olha isso aqui'
  ]) {
    const dados = lerMensagem(sock, msgGrupo(texto, { mentionedJid: [ALVO] }), { paraJanela: true });
    assert.ok(dados, texto);
    assert.strictEqual(boasVindas.ehPedidoBoasVindas(dados.texto, dados), false, texto);
  }
  // Chamou, mas nao e pedido: afirmacao e negacao nao disparam.
  for (const texto of [
    'Jarves, ela é bem-vinda aqui',
    'não da bem vinda pra ela, jarv'
  ]) {
    const dados = lerMensagem(sock, msgGrupo(texto, { mentionedJid: [ALVO] }));
    assert.ok(dados && dados.foiChamado, texto);
    assert.strictEqual(boasVindas.ehPedidoBoasVindas(dados.texto, dados), false, texto);
    assert.notStrictEqual(orquestrador.classificarTipoChamada(dados).tipo, 'boas-vindas', texto);
  }
  // Terceira pessoa: falando dele, nao com ele — sem chamada/cartinha.
  const terceira = lerMensagem(
    sock,
    msgGrupo('o Jarvis da bem-vinda pra todo mundo', { mentionedJid: [ALVO] }),
    { paraJanela: true }
  );
  assert.ok(terceira);
  assert.strictEqual(terceira.foiChamado, false);
  // Encaminhada sem chamar: silencio total, so janela.
  const encaminhada = lerMensagem(sock, msgGrupo('da bem vinda a @Participante Ficticia', {
    mentionedJid: [ALVO], isForwarded: true, forwardingScore: 1
  }), { paraJanela: true });
  assert.ok(encaminhada);
  assert.strictEqual(encaminhada.foiChamado, false);
  assert.strictEqual(encaminhada.soReagir, false);
});

test('saudacao curta da dona: detector so com ehDona e parenteses dele', () => {
  const dona = { ehGrupo: true, ehDona: true, mencionados: [ALVO], idsBot: [BOT] };
  assert.strictEqual(boasVindas.ehPedidoBoasVindas('Bem vindo @participante (Jarv)', dona), true);
  assert.strictEqual(boasVindas.ehPedidoBoasVindas('Bem-vinda, @participante! (Jarves)', dona), true);
  assert.strictEqual(boasVindas.ehPedidoBoasVindas('seja bem-vindos @participante (jarvis)', dona), true);
  assert.strictEqual(boasVindas.ehPedidoBoasVindas('Bem vindo (Jarv)', dona), true);
  // Terceiro saudando nao comanda; sem parenteses ou com outro nome, idem.
  assert.strictEqual(boasVindas.ehPedidoBoasVindas('Bem vindo @participante (Jarv)',
    { ...dona, ehDona: false }), false);
  assert.strictEqual(boasVindas.ehPedidoBoasVindas('Bem vindo @participante (Jarv)',
    { ehGrupo: true, mencionados: [ALVO], idsBot: [BOT] }), false);
  assert.strictEqual(boasVindas.ehPedidoBoasVindas('Bem vindo @participante', dona), false);
  assert.strictEqual(boasVindas.ehPedidoBoasVindas('Bem vindo @participante (gente)', dona), false);
  assert.strictEqual(boasVindas.ehPedidoBoasVindas('ela é bem-vinda aqui (Jarv)', dona), false);
});

test('grupo: dona manda "Bem vindo @pessoa (Jarv)" e sai a cartinha marcando', async () => {
  for (const texto of [
    'Bem vindo @5511999990003 (Jarv)',
    'Bem-vinda @5511999990003 (Jarves)'
  ]) {
    const enviadas = [];
    const sock = sockFake(enviadas);
    const msg = msgGrupo(texto, { mentionedJid: [ALVO] }, DONA);
    const dados = lerMensagem(sock, msg);
    assert.ok(dados && dados.foiChamado && dados.ehDona, texto);
    assert.strictEqual(orquestrador.classificarTipoChamada(dados).tipo, 'boas-vindas', texto);
    await orquestrador.orquestrar(sock, dados, msg);
    const enviadasCartinha = cartinhas(enviadas);
    assert.strictEqual(enviadasCartinha.length, 1, texto);
    assert.deepStrictEqual(enviadasCartinha[0].conteudo.mentions, [ALVO], texto);
  }
});

test('grupo: terceiro com a mesma saudacao fica em silencio total', () => {
  const sock = sockFake([]);
  const msg = msgGrupo('Bem vindo @5511999990003 (Jarv)', { mentionedJid: [ALVO] });
  assert.strictEqual(lerMensagem(sock, msg), null);
  const janela = lerMensagem(sock, msg, { paraJanela: true });
  assert.ok(janela);
  assert.strictEqual(janela.foiChamado, false);
  assert.strictEqual(janela.soReagir, false);
  assert.strictEqual(boasVindas.ehPedidoBoasVindas(janela.texto, janela), false);
});

test('grupo: dona sem marcar ninguem pergunta quem e, sem cartinha', async () => {
  const enviadas = [];
  const sock = sockFake(enviadas);
  const msg = msgGrupo('Bem vindo (Jarv)', {}, DONA);
  const dados = lerMensagem(sock, msg);
  assert.ok(dados && dados.foiChamado && dados.ehDona);
  await orquestrador.orquestrar(sock, dados, msg);
  assert.strictEqual(cartinhas(enviadas).length, 0);
  const textos = enviadas.map((e) => e.conteudo && e.conteudo.text).filter(Boolean);
  assert.ok(textos.some((t) => t.includes('Marca a pessoa')), textos.join(' | '));
});

test('PV: dona manda a saudacao curta e recebe a cartinha', async () => {
  const enviadas = [];
  const sock = sockFake(enviadas);
  const msg = {
    key: { remoteJid: DONA, id: 'pv-dona', fromMe: false },
    pushName: 'Luares',
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: { conversation: 'Bem vinda (Jarv)' }
  };
  const dados = lerMensagem(sock, msg);
  assert.ok(dados && dados.ehDona);
  await orquestrador.orquestrar(sock, dados, msg);
  const enviadasCartinha = cartinhas(enviadas);
  assert.strictEqual(enviadasCartinha.length, 1);
  assert.deepStrictEqual(enviadasCartinha[0].conteudo.mentions, [DONA]);
});
