// Handoff grupo->PV com citada antiga (caso Baileys): so volta pro PV
// o que a pessoa pediu (citada/assunto/pedido/resto), sem janela do
// grupo nem falas de terceiros; PV lembra so desse fio por pessoa.
// Numeros ficticios.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DONA_NUMERO = '5511999990002';
process.env.DONA_NOME = 'Luares';
process.env.JARVES_MEMORIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-handoff-'));

const contrato = require('../core/contrato');
const CITADA = 'Baileys é uma biblioteca Node.js que permite controlar o WhatsApp Web ' +
  'programaticamente. Ela abre uma sessao como se fosse o navegador e oferece APIs ' +
  'para enviar e receber mensagens, ler status e criar grupos.';
const fio = { assunto: 'Baileys', citada: CITADA, pedido: 'poderia continuar no meu privado?' };

test('contrato: continuacao com base, assunto nomeado e fato atual', () => {
  assert.strictEqual(contrato.classificarContrato('Fale mais do que gostei', { fioPV: fio }).tipo, 'continuacao');
  assert.strictEqual(contrato.classificarContrato('Era um assunto sobre Baileys', { fioPV: fio }).tipo, 'continuacao');
  assert.strictEqual(contrato.classificarContrato('Queria a continuação disso', { fioPV: fio }).tipo, 'continuacao');
  assert.strictEqual(contrato.classificarContrato('queria a continuacao disso',
    { respondeuBot: true, textoCitado: CITADA }).tipo, 'continuacao');
  // Sem fio: nomear o assunto e conceito, nao recusa de fonte.
  const semFio = contrato.classificarContrato('Era um assunto sobre Baileys', {});
  assert.strictEqual(semFio.tipo, 'conceito');
  assert.strictEqual(semFio.exigeFonte, false);
  // Encaminhada longa no PV vira base; no grupo nao (silencio sem chamar).
  const longa = CITADA + ' ' + 'detalhe da explicacao. '.repeat(12);
  assert.strictEqual(contrato.classificarContrato(longa,
    { encaminhada: true, ehGrupo: false }).tipo, 'continuacao');
  assert.notStrictEqual(contrato.classificarContrato(longa,
    { encaminhada: true, ehGrupo: true }).tipo, 'continuacao');
  // Fato atual/modulo explicito vence o fio.
  assert.strictEqual(contrato.classificarContrato('qual o preco do dolar hoje?', { fioPV: fio }).tipo, 'modulo');
  assert.strictEqual(contrato.classificarContrato('quem foi Marie Curie?', { fioPV: fio }).tipo, 'factual');
});

test('e2e: citada antiga -> PV sem janela, fio lembra, privacidade', async () => {
  function stub(caminho, exports) {
    const resolvido = require.resolve(caminho);
    require.cache[resolvido] = { id: resolvido, filename: resolvido, loaded: true, exports };
  }
  const prompts = [];
  let buscas = 0;
  stub('../core/llm', {
    responderMeta: async (prompt) => {
      prompts.push(prompt);
      if (/Baileys/.test(prompt)) {
        return { texto: 'Continuando o Baileys: a sessao fica salva e os eventos chegam por WebSocket.', finishReason: 'stop' };
      }
      return { texto: 'Resposta normal.', finishReason: 'stop' };
    },
    responder: async () => 'Resposta normal.'
  });
  (function (s) { stub('../servicos/busca-midia', s); stub('../assuntos/busca-factual', s); })({
    extrairLink: () => '',
    buscarFatos: async () => { buscas++; return { trechos: [] }; }
  });
  const janelaGrupo = [
    { quem: 'pessoa', nome: 'Terceiro', texto: 'MARCA_JANELA deuses das florestas', messageId: 'j1' },
    { quem: 'pessoa', nome: 'Outra', texto: 'MARCA_JANELA transcender essencial', messageId: 'j2' }
  ];
  const trocasSalvas = [];
  stub('../memoria/curta', {
    buscarJanela: (chatId) => (String(chatId).endsWith('@g.us') ? janelaGrupo : []),
    buscar: () => [],
    adicionarTroca: (chatId, dados, resposta) => { trocasSalvas.push({ chatId, resposta }); return { ok: true }; },
    limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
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
  const orq = require('../core/orquestrador');
  const { lerMensagem, definirInicio } = require('../whatsapp/leitor');
  definirInicio(Date.now() - 60000);

  const GRUPO = 'grupo-handoff@g.us';
  const PN = '5511999990011@s.whatsapp.net';
  const PN_OUTRA = '5511999990012@s.whatsapp.net';
  let seq = 0;
  async function enviar(texto, extras = {}) {
    const enviadas = [];
    const sock = {
      user: { id: '5511999990099@s.whatsapp.net', lid: '999999999999999@lid' },
      signalRepository: { lidMapping: { getPNForLID: async () => null } },
      groupMetadata: async () => ({ participants: [] }),
      sendPresenceUpdate: async () => {},
      sendMessage: async (destino, conteudo) => { enviadas.push({ destino, texto: conteudo.text || '' }); return {}; }
    };
    const contextInfo = {};
    if (extras.citado) {
      contextInfo.quotedMessage = { conversation: extras.citado };
      contextInfo.participant = '999999999999999@lid';
      contextInfo.stanzaId = 'cit-antiga';
    }
    if (extras.encaminhada) contextInfo.isForwarded = true;
    const msg = {
      key: {
        remoteJid: extras.grupo ? GRUPO : (extras.pv || PN),
        id: 'h' + (++seq),
        participant: '666666666666666@lid',
        participantAlt: PN
      },
      pushName: 'Quem Pediu',
      messageTimestamp: Math.floor(Date.now() / 1000),
      message: { extendedTextMessage: { text: texto, contextInfo } }
    };
    const dados = lerMensagem(sock, msg, { paraJanela: true });
    if (dados && !dados.soReagir) await orq.orquestrar(sock, dados, msg);
    return enviadas.filter((e) => e.texto);
  }

  // 1) Grupo: cita explicacao antiga dele e pede continuar no privado.
  const e1 = await enviar('Bom dia! Achei sensacional a explicação poderia continuar no meu privado?',
    { grupo: true, citado: CITADA });
  const pv1 = e1.filter((e) => e.destino === PN);
  assert.strictEqual(pv1.length, 1, 'chamou no PV da pessoa');
  assert.match(pv1[0].texto, /^Continuando daqui: 😅😊/);
  assert.match(pv1[0].texto, /Baileys/);
  assert.ok(!pv1[0].texto.includes('MARCA_JANELA'), 'sem janela/falas de terceiros no PV');
  assert.ok(e1.some((e) => e.destino === GRUPO && e.texto === 'Te chamei no PV. 🙄'));
  assert.ok(prompts.some((p) => p.includes(CITADA.slice(0, 60))), 'citada antiga virou base');
  assert.ok(!prompts.some((p) => p.includes('MARCA_JANELA')), 'janela nao entrou no prompt');
  assert.ok(trocasSalvas.some((t) => t.chatId === PN), 'troca curta registrada no PV');
  assert.ok(orq.pegarFioPV({ chatId: PN, ehGrupo: false }), 'fio registrado no PV');
  assert.strictEqual(orq.pegarFioPV({ chatId: PN_OUTRA, ehGrupo: false }), null, 'outra pessoa sem fio');

  // 2) No PV: "Fale mais do que gostei" continua do fio, sem perguntar.
  const antes = prompts.length;
  const e2 = await enviar('Fale mais do que gostei');
  assert.ok(e2.some((e) => /Baileys/.test(e.texto)), 'continuou no assunto');
  assert.ok(!e2.some((e) => /sobre o que exatamente/i.test(e.texto)));
  assert.ok(prompts.slice(antes).some((p) => p.includes('Fio da continuacao')));

  // 3) "Era um assunto sobre Baileys": sem recusa; assunto tecnico
  // confere a fonte principal oficial (assuntos/tecnologia).
  const buscasAntes = buscas;
  const e3 = await enviar('Era um assunto sobre Baileys');
  assert.ok(!e3.some((e) => /Não confirmei isso na fonte/.test(e.texto)), 'sem recusa');
  assert.ok(e3.some((e) => /Baileys/.test(e.texto)));
  assert.ok(buscas > buscasAntes, 'conferiu fonte oficial do assunto');

  // 4) Encaminhada da explicacao dele no PV vira base e continua.
  const longa = CITADA + ' Como funciona: usa o protocolo do WhatsApp Web por WebSocket. ' +
    'Instalacao e uso tipico seguem o mesmo fluxo de eventos. '.repeat(3);
  const e4 = await enviar(longa, { encaminhada: true });
  assert.ok(e4.some((e) => /Baileys/.test(e.texto)), 'continuou da encaminhada');
  assert.ok(!e4.some((e) => /Não confirmei isso na fonte/.test(e.texto)));

  // 5) Privacidade: outra pessoa no PV nao herda o fio.
  const e5 = await enviar('Fale mais do que gostei', { pv: PN_OUTRA });
  assert.ok(!prompts.slice(-1).some((p) => p.includes('Fio da continuacao')),
    'fio nao vazou pra outra pessoa');
  assert.ok(e5.length >= 0);
});
