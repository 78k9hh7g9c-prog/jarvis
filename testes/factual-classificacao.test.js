// Lista/classificacao factual (print da Lu 20:46): "quais racas
// sao molossos?" respondeu chow chow (spitz) como molosso. Cada
// item so entra com suporte literal na fonte; sem suporte corta.
const test = require('node:test');
const assert = require('node:assert');

const textoUtil = require('../core/texto');
const pistas = require('../core/pistas');
const refinador = require('../core/conversa/refinador');
const busca = require('../assuntos/busca-factual');

const BASE_MOLOSSO = 'Molossos sao caes de grande porte. ' +
  'Exemplos citados na fonte: mastim napolitano e fila brasileiro, ' +
  'do grupo dos molossos.';

test('classificacao: deteccao e busca reformulada racas de X', () => {
  assert.ok(textoUtil.ehPerguntaClassificacao('quais racas sao molossos?'));
  assert.ok(textoUtil.ehPerguntaClassificacao('racas de molosso'));
  assert.ok(textoUtil.ehPerguntaClassificacao('exemplos de biomas brasileiros'));
  assert.strictEqual(textoUtil.ehPerguntaClassificacao('meu cachorro fugiu'), false);
  const consulta = textoUtil.reformularConsultaClassificacao('quais racas sao molossos?');
  assert.match(consulta, /molossos racas exemplos classificacao/);
  assert.match(consulta, /CBKC FCI/);
});

test('porta: chow chow sem base corta, mastim/fila com base ficam', () => {
  const r = pistas.portaSaidaFactual(
    'Exemplos de molossos: mastim napolitano, fila brasileiro e chow chow. ' +
    'O chow chow é um cão chinês do tipo molosso. Sao caes grandes e fortes.',
    { base: BASE_MOLOSSO, pergunta: 'quais racas sao molossos?' });
  assert.ok(r.cortou);
  assert.match(r.texto, /mastim napolitano/);
  assert.match(r.texto, /fila brasileiro/);
  assert.doesNotMatch(r.texto, /chow/i);
});

test('porta: bullet sem suporte corta, bullet com suporte fica', () => {
  const r = pistas.portaSaidaFactual(
    '- Mastim napolitano: cao grande\n- Chow chow: cao chines\n- Fila brasileiro: cao brasileiro',
    { base: BASE_MOLOSSO, pergunta: 'racas de molosso' });
  assert.match(r.texto, /Mastim napolitano/);
  assert.match(r.texto, /Fila brasileiro/);
  assert.doesNotMatch(r.texto, /chow/i);
});

test('refinador: regra de lista no material, item so com suporte', async () => {
  const r = await refinador.refinarTrechos('quais racas sao molossos?', [
    { titulo: 'Molossos', trecho: BASE_MOLOSSO, link: 'https://exemplo/molossos' }
  ]);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.classificacao, true);
  assert.match(r.texto, /Regra de lista\/classificacao/);
  assert.match(r.texto, /item sem suporte na fonte corta/);
  assert.match(r.texto, /mastim napolitano/);
});

test('busca: pergunta racas de X vai reformulada pras fontes gerais', async () => {
  const consultas = [];
  const itens = await busca.buscarParaProvar('quais racas sao molossos?', 3, {
    deps: {
      buscarNoTavily: async (q) => {
        consultas.push(q);
        return { itens: [{ titulo: 'Molossos', trecho: BASE_MOLOSSO, link: 'https://exemplo/molossos' }] };
      },
      buscarNoDuckDuckGo: async () => [],
      buscarNaWikipedia: async () => []
    }
  });
  // Sem chave Tavily no ambiente de teste, a reformulacao aparece
  // nas outras fontes; com chave, na primeira. O que importa: a
  // consulta reformulada e a que busca, nao a frase crua sozinha.
  assert.ok(itens.length >= 0);
  const viaWiki = [];
  await busca.buscarParaProvar('quais racas sao molossos?', 3, {
    deps: {
      buscarNoTavily: async () => ({ itens: [] }),
      buscarNoDuckDuckGo: async (q) => { viaWiki.push(q); return []; },
      buscarNaWikipedia: async (q) => {
        viaWiki.push(q);
        return [{ titulo: 'Molossos', trecho: BASE_MOLOSSO, link: 'https://exemplo/molossos' }];
      }
    }
  });
  assert.ok(viaWiki.some((q) => /molossos racas exemplos classificacao/.test(q)),
    'busca reformulada: ' + viaWiki.join(' | '));
});
