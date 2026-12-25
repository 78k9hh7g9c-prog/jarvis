// testes/detalhado-unico.test.js
// Item 3 das duplicacoes: definicao unica de pedido detalhado
// (core/pistas.js), regra da Lu: "explica" sozinho e pergunta comum
// sao normais; detalhado so explicito de continuar/aprofundar
// (detalhado/completo/fala mais/continua/explica bem) ou explicar
// frase que ele ja falou, citando a fala dele. Orcamento (contrato)
// e teto do grupo (leitor -> tamanhoDesejado) consultam a mesma
// decisao e concordam nos dois sentidos.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const pistas = require('../core/pistas');
const contrato = require('../core/contrato');
const { lerMensagem, definirInicio } = require('../whatsapp/leitor');

definirInicio(Date.now() - 60000);
const BOT = '5511999990099@s.whatsapp.net';
const PESSOA = '5511999990001@s.whatsapp.net';
const OUTRO = '5511999990003@s.whatsapp.net';
const sock = { user: { id: BOT, lid: '999999999999999@lid' } };

function lerGrupo(texto, id, citado) {
  const contextInfo = { mentionedJid: [] };
  if (citado) {
    contextInfo.participant = citado.participant;
    contextInfo.stanzaId = 'citada-' + id;
    contextInfo.quotedMessage = { conversation: citado.texto };
  }
  return lerMensagem(sock, {
    key: { remoteJid: 'grupo-detalhado@g.us', id, participant: PESSOA },
    pushName: 'Pessoa Ficticia',
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: { extendedTextMessage: { text: texto, contextInfo } }
  }, { paraJanela: true });
}

test('detalhado unico: explica sozinho e pergunta comum sao normais', () => {
  for (const texto of ['Explica', 'Jarves, explica isso', 'Jarves, o que é fotossíntese?',
    'Jarves, explica a estrutura disso', 'Jarves, quem foi Marie Curie?']) {
    assert.strictEqual(pistas.ehDetalhado(texto), false, texto);
    assert.strictEqual(pistas.classificarPista(texto).detalhado, false, texto);
    assert.strictEqual(contrato.classificarContrato(texto).detalhado, false, texto);
  }
  // Orcamento base, sem o teto detalhado.
  assert.strictEqual(contrato.classificarContrato('Jarves, explica fotossíntese').orcamento.maxTokens, 550);
  // Teto do grupo normal (nao e longo).
  assert.notStrictEqual(lerGrupo('Jarves, explica isso', 'n1').tamanhoDesejado, 'longo');
});

test('detalhado unico: explicito de continuar/aprofundar e detalhado', () => {
  for (const texto of ['Jarves, explica bem fotossíntese', 'Jarves, explica detalhado fotossíntese',
    'Jarves, fala mais', 'Jarves, continua', 'continua', 'Jarves, quero completo',
    'Jarves, passo a passo', 'Jarves, aprofundando isso']) {
    assert.strictEqual(pistas.ehDetalhado(texto), true, texto);
    assert.strictEqual(contrato.classificarContrato(texto).detalhado, true, texto);
    assert.strictEqual(lerGrupo(texto, 'd-' + texto.length).tamanhoDesejado, 'longo', texto);
  }
  // Fotossintese detalhado continua conceito com orcamento maior.
  const foto = contrato.classificarContrato('Jarves, explica detalhado fotossíntese');
  assert.strictEqual(foto.tipo, 'conceito');
  assert.strictEqual(foto.orcamento.maxTokens, 1200);
  assert.strictEqual(contrato.classificarContrato('Jarves, explica bem fotossíntese').orcamento.maxTokens, 1200);
});

test('detalhado unico: explicar frase dele citada e detalhado; de terceiro, normal', () => {
  const dele = { texto: 'A fotossíntese converte luz em energia química.', participant: BOT };
  const terceiro = { texto: 'A fotossíntese converte luz em energia química.', participant: OUTRO };

  assert.strictEqual(pistas.ehDetalhado('explica isso', { respondeuBot: true }), true);
  assert.strictEqual(pistas.ehDetalhado('explica isso', { respondeuBot: false }), false);
  assert.strictEqual(contrato.classificarContrato('Jarves, explica isso',
    { respondeuBot: true, textoCitado: dele.texto }).detalhado, true);
  assert.strictEqual(contrato.classificarContrato('Jarves, explica isso',
    { respondeuBot: false, textoCitado: terceiro.texto }).detalhado, false);

  // Leitor repassa respondeuBot: teto do grupo concorda.
  assert.strictEqual(lerGrupo('Jarves, explica isso', 'c1', dele).tamanhoDesejado, 'longo');
  assert.notStrictEqual(lerGrupo('Jarves, explica isso', 'c2', terceiro).tamanhoDesejado, 'longo');
});

test('detalhado unico: sinais proprios do leitor preservados (sinopse/capitulo)', () => {
  assert.strictEqual(lerGrupo('Jarves, faz sinopse dessa série', 's1').tamanhoDesejado, 'longo');
  assert.strictEqual(lerGrupo('Jarves, lê o primeiro capítulo', 's2').tamanhoDesejado, 'longo');
  assert.strictEqual(lerGrupo('Jarves, resume bem resumido', 's3').tamanhoDesejado, 'curto');
});

test('detalhado unico: uma definicao so, sem regex propria nos outros lugares', () => {
  assert.strictEqual(contrato.ehDetalhado, pistas.ehDetalhado, 'contrato reexporta a mesma funcao');
  const raiz = path.join(__dirname, '..');
  for (const arquivo of ['core/contrato.js', 'whatsapp/leitor.js']) {
    const fonte = fs.readFileSync(path.join(raiz, arquivo), 'utf8');
    assert.doesNotMatch(fonte, /function ehDetalhado/, arquivo + ' nao redefine');
  }
  const leitor = fs.readFileSync(path.join(raiz, 'whatsapp/leitor.js'), 'utf8');
  assert.doesNotMatch(leitor, /includes\('detalhad|includes\('explica bem|includes\('completo/,
    'leitor nao tem lista propria de detalhado');
});
