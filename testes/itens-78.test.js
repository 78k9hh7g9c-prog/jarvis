// Itens 7 e 8 (Lu aprovou 2027-01-01): so quem colocou o livro
// apaga livro/marcador no grupo; lista de agendas pedida no grupo
// nao expoe pedidos -- completa so no PV da dona.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { criarFluxoLeitura } = require('../core/fluxos/leitura');
const { criarFluxoAgenda } = require('../core/fluxos/agenda');
const { criarArmazemJson } = require('../memoria/base');
const textoUtil = require('../core/texto');
const { ehCorrecao, extrairCorrecao } = require('../whatsapp/responder');

function montarLeitura(estadoInicial) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-item7-'));
  const armazem = criarArmazemJson(path.join(dir, 'leitura.json'));
  armazem.salvar(estadoInicial);
  const enviados = [];
  const fluxo = criarFluxoLeitura({
    textoUtil,
    responder: async (sock, dados, texto) => { enviados.push(texto); },
    enviarTextoUnico: async () => {},
    salvarTrocaCurta: () => {},
    pegarMsgDocumentoCitada: () => null,
    pegarDocumentoRecente: () => null,
    baixarBufferDocumento: async () => null,
    logChamada: { marcarErroFatal: () => {} },
    ehCorrecao, extrairCorrecao,
    pessoasUtil: { resolverJidPV: async () => 'pv' },
    gerarAnalise: async () => '',
    armazemLeitura: armazem,
    eDona: (dados) => dados.ehDona === true,
    sintetizar: async () => Buffer.from('OggS')
  });
  const ctx = (extras = {}) => ({
    sock: {},
    dados: { chatId: 'grupo@g.us', ehGrupo: true, foiChamado: true,
      texto: 'Jarves, apaga o livro', remetente: 'autor@s.whatsapp.net', ...extras },
    msgOriginal: {}, concluirAmpulheta: async () => {}
  });
  return { fluxo, enviados, ctx, armazem };
}
const livro = (extra = {}) => ({ 'grupo@g.us': {
  livro: { nome: 'Livro X', paginasTexto: ['a'] }, partes: [], parte: 0, ...extra } });

test('item7: terceiro nao apaga livro de outra pessoa no grupo', async () => {
  const m = montarLeitura(livro({ autorIds: ['autor@s.whatsapp.net'] }));
  await m.fluxo.tratarLeitura(m.ctx({ remetente: 'outro@s.whatsapp.net' }));
  assert.ok(m.armazem.carregar()['grupo@g.us'], 'livro continua guardado');
  assert.match(m.enviados[0], /quem colocou/i);
});

test('item7: autor apaga, inclusive pelo id alternativo exato', async () => {
  const m = montarLeitura(livro({ autorIds: ['autor@s.whatsapp.net', 'autor@lid'] }));
  await m.fluxo.tratarLeitura(m.ctx({ remetente: 'autor@lid' }));
  assert.equal(m.armazem.carregar()['grupo@g.us'], undefined);
});

test('item7: legado sem autor no grupo so a dona apaga; PV nao trava', async () => {
  const m = montarLeitura(livro());
  await m.fluxo.tratarLeitura(m.ctx({ remetente: 'outro@s.whatsapp.net' }));
  assert.ok(m.armazem.carregar()['grupo@g.us']);
  await m.fluxo.tratarLeitura(m.ctx({ ehDona: true, remetente: 'dona@s.whatsapp.net' }));
  assert.equal(m.armazem.carregar()['grupo@g.us'], undefined);
  const pv = montarLeitura({ 'pv@s.whatsapp.net': livro()['grupo@g.us'] });
  await pv.fluxo.tratarLeitura(pv.ctx({ chatId: 'pv@s.whatsapp.net', ehGrupo: false,
    remetente: 'qualquer@s.whatsapp.net' }));
  assert.equal(pv.armazem.carregar()['pv@s.whatsapp.net'], undefined);
});

function montarAgenda() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-item8-'));
  const enviadas = []; const avisosDona = [];
  const fluxo = criarFluxoAgenda({
    caminhoArquivo: path.join(dir, 'agendas.json'),
    responder: async (sock, dados, texto) => { enviadas.push({ chatId: dados.chatId, texto }); },
    salvarTrocaCurta: () => {},
    avisarDonaPV: async (sock, aviso) => { avisosDona.push(aviso); return true; },
    eDona: (dados) => dados.ehDona === true,
    prepararBaseFactual: async () => ({ blocoRefinado: 'x', semBase: false, linksPermitidos: [] }),
    assuntosMod: { detectarAssunto: () => null },
    llm: { responder: async () => 'x' }, errosMod: null,
    enviarTextoUnico: async () => {}
  });
  const sock = { groupMetadata: async () => ({ subject: 'Grupo SD' }) };
  const ctx = (dados) => ({ sock,
    dados: { chatId: 'grupo@g.us', ehGrupo: true, remetente: 'dona', nomeRemetente: 'Luares',
      ehDona: true, texto: '', ...dados },
    msgOriginal: {}, concluirAmpulheta: async () => {} });
  return { fluxo, enviadas, avisosDona, ctx };
}

test('item8: lista pedida no grupo vai completa pro PV da dona, grupo so confirma', async () => {
  const m = montarAgenda();
  await m.fluxo.tratarAgenda(m.ctx({ texto: 'de dois em dois dias posta nesse grupo sobre ecologia secreta' }));
  m.enviadas.length = 0;
  await m.fluxo.tratarAgenda(m.ctx({ texto: 'Jarves, agendas' }));
  assert.equal(m.avisosDona.length, 1);
  assert.match(m.avisosDona[0], /ecologia secreta/);
  assert.doesNotMatch(m.enviadas[0].texto, /ecologia secreta/);
  assert.match(m.enviadas[0].texto, /PV/);
});

test('item8: lista no PV da dona continua direta', async () => {
  const m = montarAgenda();
  await m.fluxo.tratarAgenda(m.ctx({ texto: 'de dois em dois dias posta nesse grupo sobre ecologia' }));
  m.enviadas.length = 0;
  await m.fluxo.tratarAgenda(m.ctx({ texto: 'Jarves, agendas', ehGrupo: false, chatId: 'dona@s.whatsapp.net' }));
  assert.match(m.enviadas[0].texto, /ecologia/);
  assert.equal(m.avisosDona.length, 0);
});
