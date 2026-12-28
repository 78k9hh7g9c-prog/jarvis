// testes/seguranca-brechas-agenda.test.js
// Brechas 8/9/10 da agenda:
// 8) agenda incompleta solta a conversa: "cancela" e mudanca clara
//    de assunto encerram a pendencia, prazo de 30 minutos (nao 5h),
//    e responder o dado que falta continua completando.
// 9) terceiro so agenda com OK da dona CITANDO o aviso no PV: "sim"
//    solto nao aprova nem recusa; "sim 2" citando continua; dona
//    agendando direto no grupo e aceita pela comparacao exata de
//    dona (ehDona), nome de exibicao nao autoriza.
// 10) aviso a dona mostra o texto COMPLETO que sera postado, em
//    partes se for longo, e nada alem do aprovado e postado.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  criarFluxoAgenda, montarPartesAvisoAprovacao, VALIDADE_DADOS_AGENDA_MS
} = require('../core/fluxos/agenda');

function montar(opcoes = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-agenda-seg-'));
  const enviadas = [];
  const avisosDona = [];
  const deps = {
    caminhoArquivo: path.join(dir, 'agendas.json'),
    responder: async (sock, dados, texto) => { enviadas.push({ chatId: dados.chatId, texto }); },
    salvarTrocaCurta: () => {},
    avisarDonaPV: opcoes.avisarDonaPV || (async (sock, aviso) => { avisosDona.push(aviso); return true; }),
    prepararBaseFactual: async () => ({
      blocoRefinado: 'Fato confirmado na fonte.',
      semBase: false,
      linksPermitidos: ['https://exemplo.org/fonte']
    }),
    assuntosMod: { detectarAssunto: () => null },
    llm: { responder: async () => 'Novidade confirmada sobre o assunto.' },
    errosMod: null,
    enviarTextoUnico: async (sock, destino, texto) => { enviadas.push({ chatId: destino, texto }); }
  };
  if (!opcoes.semEDona) deps.eDona = (dados) => dados.ehDona === true;
  const fluxo = criarFluxoAgenda(deps);
  const sock = { groupMetadata: async () => ({ subject: 'Grupo SD' }) };
  const ctx = (dados) => ({
    sock,
    dados: { chatId: 'grupo@g.us', ehGrupo: true, remetente: 'dona', nomeRemetente: 'Luares', ehDona: true, texto: '', ...dados },
    msgOriginal: {},
    concluirAmpulheta: async () => {}
  });
  const pvDona = (dados) => ctx({ ehGrupo: false, chatId: 'dona@s.whatsapp.net', ...dados });
  const terceiro = (dados) => ctx({ ehDona: false, remetente: 'terceiro', nomeRemetente: 'Ana', ...dados });
  return { fluxo, enviadas, avisosDona, ctx, pvDona, terceiro, dir };
}

// --- Item 8: agenda incompleta solta a conversa ---

test('8: prazo da agenda incompleta e 30 minutos, menor que 5h', () => {
  assert.equal(VALIDADE_DADOS_AGENDA_MS, 30 * 60 * 1000);
  assert.ok(VALIDADE_DADOS_AGENDA_MS < 5 * 60 * 60 * 1000);
});

test('8: "cancela" encerra a pendencia incompleta e nada agenda', async () => {
  const { fluxo, enviadas, pvDona } = montar();
  assert.equal(await fluxo.tratarAgenda(pvDona({ texto: 'Jarve agenda uma menssagem' })), true);
  assert.match(enviadas.at(-1).texto, /Qual o texto exato/);
  assert.match(enviadas.at(-1).texto, /30 minutos/);
  assert.equal(await fluxo.tratarAgenda(pvDona({ texto: 'cancela' })), true);
  assert.match(enviadas.at(-1).texto, /nada ficou agendado/);
  // Dado que faltava, depois do cancela, nao completa pedido nenhum.
  assert.equal(await fluxo.tratarAgenda(pvDona({ texto: 'daqui a 2 minutos' })), false);
  assert.equal(fluxo.carregar().agendas.length, 0);
});

test('8: mudanca clara de assunto solta a pendencia sem responder agenda', async () => {
  const { fluxo, enviadas, pvDona } = montar();
  await fluxo.tratarAgenda(pvDona({ texto: 'agenda mensagem texto "oi, funciona"' }));
  assert.match(enviadas.at(-1).texto, /Pra quando/);
  const antes = enviadas.length;
  assert.equal(await fluxo.tratarAgenda(pvDona({ texto: 'o que voce acha do jogo de ontem?' })), false);
  assert.equal(enviadas.length, antes); // segue a conversa normal, sem sequestrar
  assert.equal(await fluxo.tratarAgenda(pvDona({ texto: 'daqui a 2 minutos' })), false);
  assert.equal(fluxo.carregar().agendas.length, 0);
});

test('8: frase de outro assunto com "amanha" nao completa a agenda velha', async () => {
  const { fluxo, pvDona } = montar();
  await fluxo.tratarAgenda(pvDona({ texto: 'agenda mensagem texto "oi, funciona"' }));
  assert.equal(await fluxo.tratarAgenda(pvDona({
    texto: 'amanha vou viajar pra praia com minha familia'
  })), false);
  assert.equal(await fluxo.tratarAgenda(pvDona({ texto: 'daqui a 2 minutos' })), false);
  assert.equal(fluxo.carregar().agendas.length, 0);
});

test('8: responder o dado que falta continua completando, um item de cada vez', async () => {
  const { fluxo, enviadas, pvDona } = montar();
  await fluxo.tratarAgenda(pvDona({ texto: 'Jarve agenda uma menssagem' }));
  assert.match(enviadas.at(-1).texto, /Qual o texto exato/);
  await fluxo.tratarAgenda(pvDona({ texto: '"oi, funciona"' }));
  assert.match(enviadas.at(-1).texto, /Pra quando/);
  await fluxo.tratarAgenda(pvDona({ texto: 'daqui a 2 minutos' }));
  assert.match(enviadas.at(-1).texto, /Agendado, Lu/);
  const agendas = fluxo.carregar().agendas;
  assert.equal(agendas.length, 1);
  assert.equal(agendas[0].textoLiteral, 'oi, funciona');
});

test('8: tentativa ambigua re-pergunta uma vez e depois solta', async () => {
  const { fluxo, enviadas, pvDona } = montar();
  await fluxo.tratarAgenda(pvDona({ texto: 'agenda mensagem texto "oi, funciona"' }));
  assert.equal(await fluxo.tratarAgenda(pvDona({ texto: 'as 9h' })), true);
  assert.match(enviadas.at(-1).texto, /Pra quando/);
  assert.equal(await fluxo.tratarAgenda(pvDona({ texto: 'as 10h' })), false);
  assert.equal(await fluxo.tratarAgenda(pvDona({ texto: 'daqui a 2 minutos' })), false);
  assert.equal(fluxo.carregar().agendas.length, 0);
});

test('8: depois de 30 minutos o dado nao completa; dentro do prazo completa', async () => {
  const real = Date.now;
  let agora = real();
  Date.now = () => agora;
  try {
    const a = montar();
    await a.fluxo.tratarAgenda(a.pvDona({ texto: 'agenda mensagem texto "oi, funciona"' }));
    agora += 31 * 60 * 1000;
    assert.equal(await a.fluxo.tratarAgenda(a.pvDona({ texto: 'daqui a 2 minutos' })), false);
    assert.equal(a.fluxo.carregar().agendas.length, 0);

    const b = montar();
    await b.fluxo.tratarAgenda(b.pvDona({ texto: 'agenda mensagem texto "oi, funciona"' }));
    agora += 29 * 60 * 1000;
    assert.equal(await b.fluxo.tratarAgenda(b.pvDona({ texto: 'daqui a 2 minutos' })), true);
    assert.equal(b.fluxo.carregar().agendas.length, 1);
  } finally {
    Date.now = real;
  }
});

test('8: escolha de qual agenda cancelar tambem solta com mudanca de assunto', async () => {
  const { fluxo, ctx } = montar();
  await fluxo.tratarAgenda(ctx({ texto: 'de dois em dois dias posta nesse grupo sobre ecologia' }));
  await fluxo.tratarAgenda(ctx({ texto: 'toda segunda as 9h posta nesse grupo sobre tecnologia' }));
  await fluxo.tratarAgenda(ctx({ texto: 'cancela a agenda' }));
  assert.equal(await fluxo.tratarAgenda(ctx({ texto: 'qual foi o placar do jogo?' })), false);
  assert.equal(await fluxo.tratarAgenda(ctx({ texto: '2' })), false);
  assert.equal(fluxo.carregar().agendas.length, 2);
});

// --- Item 9: aprovacao citando o aviso ---

test('9: "sim" solto nao aprova; citando o aviso aprova', async () => {
  const { fluxo, enviadas, avisosDona, pvDona, terceiro } = montar();
  await fluxo.tratarAgenda(terceiro({ texto: 'de dois em dois dias posta nesse grupo sobre ecologia' }));
  assert.equal(avisosDona.length, 1);
  assert.equal(await fluxo.tratarAgenda(pvDona({ texto: 'sim' })), true);
  assert.match(enviadas.at(-1).texto, /Nao aprovei nada/);
  assert.equal(fluxo.carregar().agendas.length, 0);
  assert.equal(fluxo.carregar().pendentesAprovacao.length, 1);
  await fluxo.tratarAgenda(pvDona({
    texto: 'sim', textoCitado: avisosDona[0], respondeuBot: true
  }));
  assert.equal(fluxo.carregar().agendas.length, 1);
  assert.equal(fluxo.carregar().pendentesAprovacao.length, 0);
});

test('9: "nao" solto nao recusa e codigo solto nao aprova', async () => {
  const { fluxo, avisosDona, pvDona, terceiro } = montar();
  await fluxo.tratarAgenda(terceiro({ texto: 'toda segunda as 9h posta nesse grupo sobre gatos' }));
  const codigo = avisosDona[0].match(/#(A\d+)/)[1];
  await fluxo.tratarAgenda(pvDona({ texto: 'nao' }));
  assert.equal(fluxo.carregar().pendentesAprovacao.length, 1);
  await fluxo.tratarAgenda(pvDona({ texto: '#' + codigo + ' sim' }));
  assert.equal(fluxo.carregar().agendas.length, 0);
  assert.equal(fluxo.carregar().pendentesAprovacao.length, 1);
  await fluxo.tratarAgenda(pvDona({
    texto: 'nao', textoCitado: avisosDona[0], respondeuBot: true
  }));
  assert.equal(fluxo.carregar().pendentesAprovacao.length, 0);
  assert.equal(fluxo.carregar().agendas.length, 0);
});

test('9: citar mensagem que nao e o aviso (ou a propria) nao aprova', async () => {
  const { fluxo, avisosDona, pvDona, terceiro } = montar();
  await fluxo.tratarAgenda(terceiro({ texto: 'de dois em dois dias posta nesse grupo sobre ecologia' }));
  await fluxo.tratarAgenda(pvDona({
    texto: 'sim', textoCitado: 'conversa qualquer sobre o pedido', respondeuBot: true
  }));
  assert.equal(fluxo.carregar().agendas.length, 0);
  // Aviso colado em mensagem da propria dona nao e o aviso dele.
  await fluxo.tratarAgenda(pvDona({
    texto: 'sim', textoCitado: avisosDona[0], respondeuBot: false
  }));
  assert.equal(fluxo.carregar().agendas.length, 0);
  assert.equal(fluxo.carregar().pendentesAprovacao.length, 1);
});

test('9: varios pedidos, "sim 2" citando o aviso do segundo aprova o segundo', async () => {
  const { fluxo, enviadas, avisosDona, pvDona, terceiro } = montar();
  await fluxo.tratarAgenda(terceiro({ texto: 'de dois em dois dias posta nesse grupo sobre ecologia' }));
  await fluxo.tratarAgenda(terceiro({
    texto: 'toda segunda as 9h posta nesse grupo sobre tecnologia',
    remetente: 'outro', nomeRemetente: 'Beto'
  }));
  assert.equal(avisosDona.length, 2);
  await fluxo.tratarAgenda(pvDona({ texto: 'sim' }));
  assert.match(enviadas.at(-1).texto, /1\. Pedido #A\d+/);
  assert.match(enviadas.at(-1).texto, /2\. Pedido #A\d+/);
  assert.equal(fluxo.carregar().agendas.length, 0);
  await fluxo.tratarAgenda(pvDona({
    texto: 'sim 2', textoCitado: avisosDona[1], respondeuBot: true
  }));
  const agendas = fluxo.carregar().agendas;
  assert.equal(agendas.length, 1);
  assert.equal(agendas[0].assunto, 'tecnologia');
  assert.equal(fluxo.carregar().pendentesAprovacao.length, 1);
});

test('9: varios pedidos, "sim 2" citando a lista aprova o segundo', async () => {
  const { fluxo, enviadas, pvDona, terceiro } = montar();
  await fluxo.tratarAgenda(terceiro({ texto: 'de dois em dois dias posta nesse grupo sobre ecologia' }));
  await fluxo.tratarAgenda(terceiro({
    texto: 'toda segunda as 9h posta nesse grupo sobre tecnologia',
    remetente: 'outro', nomeRemetente: 'Beto'
  }));
  await fluxo.tratarAgenda(pvDona({ texto: 'sim' }));
  const lista = enviadas.at(-1).texto;
  await fluxo.tratarAgenda(pvDona({
    texto: 'sim 2', textoCitado: lista, respondeuBot: true
  }));
  assert.equal(fluxo.carregar().agendas.length, 1);
  assert.equal(fluxo.carregar().agendas[0].assunto, 'tecnologia');
});

test('9: numero que nao bate com o aviso citado nao aprova nenhum', async () => {
  const { fluxo, enviadas, avisosDona, pvDona, terceiro } = montar();
  await fluxo.tratarAgenda(terceiro({ texto: 'de dois em dois dias posta nesse grupo sobre ecologia' }));
  await fluxo.tratarAgenda(terceiro({
    texto: 'toda segunda as 9h posta nesse grupo sobre tecnologia',
    remetente: 'outro', nomeRemetente: 'Beto'
  }));
  await fluxo.tratarAgenda(pvDona({
    texto: 'sim 2', textoCitado: avisosDona[0], respondeuBot: true
  }));
  assert.match(enviadas.at(-1).texto, /Nao aprovei nada/);
  assert.equal(fluxo.carregar().agendas.length, 0);
  assert.equal(fluxo.carregar().pendentesAprovacao.length, 2);
});

test('9: "sim, mas muda o horario" citando nao aprova o original no escuro', async () => {
  const { fluxo, avisosDona, pvDona, terceiro } = montar();
  await fluxo.tratarAgenda(terceiro({ texto: 'toda segunda as 9h posta nesse grupo sobre gatos' }));
  assert.equal(await fluxo.tratarAgenda(pvDona({
    texto: 'sim, mas muda pra 10h', textoCitado: avisosDona[0], respondeuBot: true
  })), false);
  assert.equal(fluxo.carregar().agendas.length, 0);
  assert.equal(fluxo.carregar().pendentesAprovacao.length, 1);
});

test('9: dona agenda direto no grupo; terceiro com nome da dona nao', async () => {
  const { fluxo, avisosDona, ctx, terceiro } = montar();
  await fluxo.tratarAgenda(ctx({ texto: 'de dois em dois dias posta nesse grupo sobre ecologia' }));
  assert.equal(fluxo.carregar().agendas.length, 1);
  assert.equal(avisosDona.length, 0);
  // Mesmo nome de exibicao da dona, sem ser a dona (ehDona falso):
  // vai pra aprovacao, nao agenda direto.
  await fluxo.tratarAgenda(terceiro({
    texto: 'toda segunda as 9h posta nesse grupo sobre gatos',
    nomeRemetente: 'Luares'
  }));
  assert.equal(fluxo.carregar().agendas.length, 1);
  assert.equal(fluxo.carregar().pendentesAprovacao.length, 1);
  assert.equal(avisosDona.length, 1);
});

test('9: sem ehDona injetado, reusa ehDona exato e nome nao autoriza', async () => {
  const { fluxo, ctx } = montar({ semEDona: true });
  await fluxo.tratarAgenda(ctx({
    texto: 'de dois em dois dias posta nesse grupo sobre ecologia',
    remetente: 'qualquer-um', nomeRemetente: 'Luares'
  }));
  assert.equal(fluxo.carregar().agendas.length, 0);
  assert.equal(fluxo.carregar().pendentesAprovacao.length, 1);
});

test('9: terceiro citando o aviso no PV dele nao aprova o proprio pedido', async () => {
  const { fluxo, avisosDona, ctx, terceiro } = montar();
  await fluxo.tratarAgenda(terceiro({ texto: 'de dois em dois dias posta nesse grupo sobre ecologia' }));
  assert.equal(await fluxo.tratarAgenda(ctx({
    texto: 'sim', ehGrupo: false, chatId: 'terceiro@s.whatsapp.net',
    ehDona: false, remetente: 'terceiro', nomeRemetente: 'Ana',
    textoCitado: avisosDona[0], respondeuBot: true
  })), false);
  assert.equal(fluxo.carregar().agendas.length, 0);
});

// --- Item 10: aviso com texto completo ---

test('10: aviso mostra texto literal completo com rodape e postagem e so isso', async () => {
  const { fluxo, enviadas, avisosDona, pvDona, terceiro } = montar();
  const texto = 'comeco do aviso ' + 'palavra '.repeat(90) + 'FIM-DO-TEXTO-123';
  await fluxo.tratarAgenda(terceiro({
    texto: 'agenda mensagem texto "' + texto + '" daqui a 2 minutos posta aqui'
  }));
  assert.equal(avisosDona.length, 1);
  assert.ok(avisosDona[0].includes(texto), 'aviso contem o texto integral');
  assert.ok(avisosDona[0].includes(texto + '\n\n*Mensagem programada*'));
  assert.match(avisosDona[0], /Quem pediu: Ana/);
  assert.match(avisosDona[0], /Onde vai postar: grupo Grupo SD/);
  assert.match(avisosDona[0], /Quando: daqui a 2 minutos/);
  assert.match(avisosDona[0], /citando esta mensagem com "sim"/);
  // Resposta no grupo nao republica o texto ainda nao aprovado.
  assert.ok(!enviadas[0].texto.includes('FIM-DO-TEXTO-123'));
  await fluxo.tratarAgenda(pvDona({
    texto: 'sim', textoCitado: avisosDona[0], respondeuBot: true
  }));
  const agenda = fluxo.carregar().agendas[0];
  const postadas = await fluxo.verificarVencidas({}, agenda.proximaEm + 1000);
  assert.equal(postadas, 1);
  assert.equal(enviadas.at(-1).texto, texto + '\n\n*Mensagem programada*');
  assert.equal(enviadas.at(-1).chatId, 'grupo@g.us');
});

test('10: aviso longo vai em partes, cada uma com o codigo, sem truncar', () => {
  const linhas = Array.from({ length: 120 }, (_, i) => 'linha ' + i + ' ' + 'x'.repeat(40));
  const texto = linhas.join('\n');
  const pendente = {
    id: 'A9', nomePedidoPor: 'Ana', origemEhGrupo: true, chatOrigem: 'grupo@g.us',
    pedido: {
      textoLiteral: texto, assunto: texto, descricaoQuando: 'daqui a 2 minutos',
      proximaEm: Date.now() + 120000, recorrencia: { tipo: 'unica' },
      grupoNomeDestino: 'Grupo SD', chatIdDestino: 'grupo@g.us'
    }
  };
  const partes = montarPartesAvisoAprovacao(pendente, 1000);
  assert.ok(partes.length > 1);
  partes.forEach((parte, i) => {
    assert.ok(parte.length <= 1000, 'parte ' + i + ' dentro do limite');
    assert.ok(parte.includes('(pedido #A9, parte ' + (i + 1) + '/' + partes.length + ')'));
  });
  const junto = partes.join('\n');
  for (const linha of linhas) assert.ok(junto.includes(linha), 'sem perder: ' + linha.slice(0, 12));
  assert.ok(junto.includes('*Mensagem programada*'));
  assert.match(partes.at(-1), /citando esta mensagem com "sim"/);
});

test('10: assunto de pesquisa: aviso mostra assunto completo e que texto final nao existe', async () => {
  const { fluxo, avisosDona, terceiro } = montar();
  await fluxo.tratarAgenda(terceiro({
    texto: 'de dois em dois dias posta nesse grupo sobre ecologia urbana e rios'
  }));
  assert.match(avisosDona[0], /Assunto completo que sera pesquisado, sem corte:/);
  assert.ok(avisosDona[0].includes('ecologia urbana e rios'));
  assert.match(avisosDona[0], /Nao e texto literal/);
  assert.match(avisosDona[0], /texto final ainda nao existe/);
  assert.match(avisosDona[0], /Repete de 2 em 2 dias/);
});

test('10: aviso que nao foi enviado nao deixa pendente aprovavel', async () => {
  const { fluxo, enviadas, terceiro } = montar({ avisarDonaPV: async () => false });
  await fluxo.tratarAgenda(terceiro({ texto: 'de dois em dois dias posta nesse grupo sobre ecologia' }));
  assert.match(enviadas.at(-1).texto, /nao guardei o pedido/);
  assert.equal(fluxo.carregar().pendentesAprovacao.length, 0);
  assert.equal(fluxo.carregar().agendas.length, 0);
});

test('10: pendente antigo sem aviso completo nao e aprovavel', async () => {
  const { fluxo, enviadas, pvDona, dir } = montar();
  fs.writeFileSync(path.join(dir, 'agendas.json'), JSON.stringify({
    agendas: [],
    pendentesAprovacao: [{
      id: 'A1',
      pedido: {
        assunto: 'gatos', textoLiteral: '', descricaoQuando: 'amanha',
        proximaEm: Date.now() + 86400000, recorrencia: { tipo: 'unica' },
        chatIdDestino: 'grupo@g.us', grupoNomeDestino: 'Grupo SD'
      },
      pedidoPor: 'terceiro', nomePedidoPor: 'Ana',
      chatOrigem: 'grupo@g.us', criadoEm: Date.now()
    }],
    gruposConhecidos: {}, seq: 1
  }));
  const avisoAntigo = 'Lu, pediram uma agenda pra mim aprovar contigo. 📅 (pedido #A1)\nresumo truncado';
  await fluxo.tratarAgenda(pvDona({
    texto: 'sim', textoCitado: avisoAntigo, respondeuBot: true
  }));
  assert.match(enviadas.at(-1).texto, /Nao aprovei nada/);
  assert.match(enviadas.at(-1).texto, /sem aviso completo/);
  assert.equal(fluxo.carregar().agendas.length, 0);
  assert.equal(fluxo.carregar().pendentesAprovacao.length, 0);
});
