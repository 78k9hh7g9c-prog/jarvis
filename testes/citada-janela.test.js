// Regressao (caso real 2026-12-25): brincadeira citando terceiro no
// grupo + "Jarves, nos conte a verdade" — o bot respondeu como se a
// acusacao fosse pra ele. Raiz: a janela das 10 descartava a citada e
// o leve em grupo entrava sem trecho recente. Agora a janela guarda a
// citada (so RAM), o formatador unico renderiza quem citou quem e o
// leve em grupo sempre leva o trecho recente com instrucao de situar.
// Pessoas ficticias (Pessoa A/B), sem numero nenhum.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { criarCurta } = require('../memoria/curta');
const { criarFluxoMemoriaContexto } = require('../core/fluxos/memoria-contexto');
const contratoMod = require('../core/contrato');
const { lerMensagem, definirInicio } = require('../whatsapp/leitor');

definirInicio(Date.now() - 60000);
const GRUPO = 'grupo@g.us';
const PV = 'pessoa-a@s.whatsapp.net';

function montarFluxo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-citada-janela-'));
  const curta = criarCurta(path.join(dir, 'curta.json'));
  const fluxo = criarFluxoMemoriaContexto({
    curta,
    fatos: null,
    temas: null,
    identidade: { notaContextoIdentidade: () => 'nota-identidade' }
  });
  return { curta, fluxo };
}

function contratoDe(dados, curta) {
  const janela = curta.buscarJanela(dados.chatId)
    .filter((m) => !dados.messageId || m.messageId !== dados.messageId);
  return contratoMod.classificarContrato(dados.texto, {
    textoCitado: dados.textoCitado,
    respondeuBot: Boolean(dados.respondeuBot),
    nomeAutorCitado: dados.nomeAutorCitado || '',
    janela,
    fioPV: dados.fioPV || null,
    ehGrupo: Boolean(dados.ehGrupo)
  });
}

function alimentarBrincadeira(curta) {
  curta.alimentarJanela({
    chatId: GRUPO, remetente: 'pessoa-b', nomeRemetente: 'Pessoa B',
    texto: 'Achei brecha, posso ganhar uma', messageId: 'j1',
    foiChamado: false, timestamp: Date.now()
  });
  curta.alimentarJanela({
    chatId: GRUPO, remetente: 'pessoa-a', nomeRemetente: 'Pessoa A',
    texto: 'Amiga, voce e uma hacker. Revele-se.', messageId: 'j2',
    textoCitado: 'Achei brecha, posso ganhar uma',
    nomeAutorCitado: 'Pessoa B', respondeuBot: false,
    foiChamado: false, timestamp: Date.now()
  });
}

test('janela guarda citada/autor/respondeuBot so em RAM, com teto', () => {
  const { curta, fluxo } = montarFluxo();
  alimentarBrincadeira(curta);
  curta.alimentarJanela({
    chatId: GRUPO, remetente: 'pessoa-a', nomeRemetente: 'Pessoa A',
    texto: 'e ai?', messageId: 'j3', textoCitado: 'x'.repeat(900),
    nomeAutorCitado: 'Jarves', respondeuBot: true,
    foiChamado: true, timestamp: Date.now()
  });
  const janela = curta.buscarJanela(GRUPO);
  assert.strictEqual(janela[1].textoCitado, 'Achei brecha, posso ganhar uma');
  assert.strictEqual(janela[1].nomeAutorCitado, 'Pessoa B');
  assert.strictEqual(janela[1].respondeuBot, false);
  assert.strictEqual(janela[2].textoCitado.length, 500);
  assert.strictEqual(janela[2].respondeuBot, true);

  const turnos = fluxo.formatarTurnos(janela, 2000);
  assert.ok(turnos.includes(
    'Pessoa A (citando Pessoa B: "Achei brecha, posso ganhar uma"): ' +
    'Amiga, voce e uma hacker. Revele-se.'), turnos);
  assert.ok(turnos.includes('(citando Jarves: "'), turnos);
});

test('caso do print: leve em grupo leva citada + brincadeira atribuidas', () => {
  const { curta, fluxo } = montarFluxo();
  alimentarBrincadeira(curta);
  const dados = {
    chatId: GRUPO, ehGrupo: true, nomeRemetente: 'Pessoa A',
    texto: 'Jarves, nos conte a verdade. Ajude-nos.',
    textoCitado: '', messageId: 'j9', pessoas: []
  };
  const contrato = contratoDe(dados, curta);
  assert.strictEqual(contrato.tipo, 'leve');
  const { contexto } = fluxo.montarContextoMemoria(dados, contrato);
  assert.ok(contexto.includes('Achei brecha, posso ganhar uma'), contexto);
  assert.ok(contexto.includes('Pessoa A (citando Pessoa B:'), contexto);
  assert.ok(contexto.includes('voce e uma hacker'), contexto);
  assert.match(contexto, /nao acusacao nem pergunta pra voce/);
  assert.match(contexto, /nao assuma que fala sobre voce/);
});

test('leve em grupo sem incerteza tambem leva trecho recente', () => {
  const { curta, fluxo } = montarFluxo();
  alimentarBrincadeira(curta);
  const dados = {
    chatId: GRUPO, ehGrupo: true, nomeRemetente: 'Pessoa A',
    texto: 'Jarves, me conta uma piada engracada sobre gatos',
    textoCitado: '', messageId: 'j10', pessoas: []
  };
  const contrato = contratoDe(dados, curta);
  assert.strictEqual(contrato.tipo, 'leve');
  assert.strictEqual(contrato.incerto, false);
  const { contexto } = fluxo.montarContextoMemoria(dados, contrato);
  assert.ok(contexto.includes('Trecho recente do grupo'), contexto);
  assert.ok(contexto.includes('Achei brecha'), contexto);
});

test('negativos: generico e conceito sem janela; citada atual intacta', () => {
  const { curta, fluxo } = montarFluxo();
  alimentarBrincadeira(curta);

  const oi = {
    chatId: GRUPO, ehGrupo: true, nomeRemetente: 'Pessoa A',
    texto: 'oi', textoCitado: '', messageId: 'j11', pessoas: []
  };
  const contratoOi = contratoDe(oi, curta);
  assert.strictEqual(contratoOi.tipo, 'generico');
  assert.strictEqual(contratoOi.orcamento.maxTokens, 0);
  assert.ok(!fluxo.montarContextoMemoria(oi, contratoOi).contexto.includes('Achei brecha'));

  const promise = {
    chatId: GRUPO, ehGrupo: true, nomeRemetente: 'Pessoa A',
    texto: 'Jarves, o que e uma promise em JavaScript?',
    textoCitado: '', messageId: 'j12', pessoas: []
  };
  const contratoPromise = contratoDe(promise, curta);
  assert.strictEqual(contratoPromise.tipo, 'conceito');
  assert.ok(!fluxo.montarContextoMemoria(promise, contratoPromise).contexto.includes('Achei brecha'));

  const comCitada = {
    chatId: GRUPO, ehGrupo: true, nomeRemetente: 'Pessoa A',
    texto: 'Jarves, o que voce acha disso?',
    textoCitado: 'texto citado atual integral', nomeAutorCitado: 'Pessoa B',
    messageId: 'j13', pessoas: []
  };
  const { contexto } = fluxo.montarContextoMemoria(comCitada, contratoDe(comCitada, curta));
  assert.ok(contexto.includes('Mensagem citada integral'), contexto);
  assert.ok(contexto.includes('texto citado atual integral'), contexto);
});

test('fio grupo->PV sem janela do grupo; grupo sem chamar cala no leitor', () => {
  const { curta, fluxo } = montarFluxo();
  alimentarBrincadeira(curta);
  const dadosPV = {
    chatId: PV, ehGrupo: false, nomeRemetente: 'Pessoa A',
    texto: 'fale mais do que gostei', textoCitado: '', messageId: 'j14',
    pessoas: [],
    fioPV: { assunto: 'Baileys', citada: 'explicacao antiga dele', pedido: 'continua no privado' }
  };
  const contrato = contratoDe(dadosPV, curta);
  assert.strictEqual(contrato.tipo, 'continuacao');
  const { contexto } = fluxo.montarContextoMemoria(dadosPV, contrato);
  assert.ok(contexto.includes('explicacao antiga dele'), contexto);
  assert.ok(!contexto.includes('Achei brecha'), contexto);
  assert.ok(!contexto.includes('hacker'), contexto);

  const sock = { user: { id: 'bot@s.whatsapp.net' } };
  const semChamar = lerMensagem(sock, {
    key: { remoteJid: GRUPO, id: 'j15', participant: PV },
    pushName: 'Pessoa A',
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: {
      extendedTextMessage: {
        text: 'Amiga, voce e uma hacker. Revele-se.',
        contextInfo: {
          mentionedJid: [], participant: 'pessoa-b@s.whatsapp.net',
          stanzaId: 'j1',
          quotedMessage: { conversation: 'Achei brecha, posso ganhar uma' }
        }
      }
    }
  }, { paraJanela: true });
  assert.strictEqual(semChamar.foiChamado, false);
  assert.strictEqual(semChamar.textoCitado, 'Achei brecha, posso ganhar uma');

  curta.alimentarJanela(semChamar);
  const janela = curta.buscarJanela(GRUPO);
  const ultima = janela[janela.length - 1];
  assert.strictEqual(ultima.textoCitado, 'Achei brecha, posso ganhar uma');
  assert.strictEqual(ultima.foiChamado, false);
});
