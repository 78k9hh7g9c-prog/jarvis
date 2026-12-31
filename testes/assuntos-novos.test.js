// testes/assuntos-novos.test.js
// Pastas novas (item 3 da analise): saude, noticias, geografia,
// historia, esporte e clima com fonte oficial propria, sem
// sequestrar as pastas vizinhas.
const test = require('node:test');
const assert = require('node:assert');
const assuntos = require('../assuntos');

const assuntoDe = (t) => {
  const info = assuntos.detectarAssunto(t, {});
  return info ? info.assunto : null;
};

test('pastas novas: cada assunto cai na sua pasta', () => {
  assert.equal(assuntoDe('qual a dose desse remedio na bula?'), 'medicina'); // clinico e medicina/ desde 2026-12-31
  assert.equal(assuntoDe('quando comeca a campanha de vacinacao no SUS?'), 'saude');
  assert.equal(assuntoDe('quais as ultimas noticias de hoje?'), 'noticias');
  assert.equal(assuntoDe('qual a capital do Para e quantos habitantes tem?'), 'geografia');
  assert.equal(assuntoDe('quando foi a proclamacao da republica na historia do Brasil?'), 'historia');
  assert.equal(assuntoDe('quando e o proximo jogo do brasileirao?'), 'esporte');
  assert.equal(assuntoDe('vai chover hoje em Recife? previsao do tempo'), 'clima');
});

test('pastas novas: vizinhas nao sao sequestradas', () => {
  assert.equal(assuntoDe('quais racas sao molossos?'), 'ecologia');
  assert.equal(assuntoDe('esse projeto de lei esta em tramitacao?'), 'direito');
  assert.notEqual(assuntoDe('como instalar esse pacote npm?'), 'saude');
  assert.equal(assuntoDe('bom dia pessoal'), null);
});

test('pastas novas: precisao carimbada por assunto', () => {
  const saude = assuntos.saude.detectar('campanha de vacinacao', {});
  assert.ok(saude.precisao.conferir.join(' ').includes('campanha'));
  assert.ok(saude.dominios.includes('saude.gov.br'));
  const clima = assuntos.clima.detectar('vai chover hoje?', {});
  assert.ok(clima.dominios.includes('inmet.gov.br'));
  assert.ok(clima.precisao.conferir.join(' ').includes('perguntar qual cidade'));
  const noticias = assuntos.noticias.detectar('ultimas noticias', {});
  assert.ok(noticias.precisao.conferir.join(' ').includes('data'));
  const geo = assuntos.geografia.detectar('capital do Para', {});
  assert.equal(geo.dominios[0], 'ibge.gov.br');
});

test('pastas novas: buscarPrincipal marca fonte oficial', async () => {
  const info = assuntos.esporte.detectar('proximo jogo do brasileirao', {});
  const docs = await assuntos.buscarFontePrincipal(info, {
    buscarNosDominios: async (consulta, dominios) => {
      assert.ok(dominios.includes('cbf.com.br'));
      return [{ titulo: 'CBF', trecho: 'jogo dia 10' }];
    }
  });
  assert.equal(docs.length, 1);
  assert.equal(docs[0].fonteOficial, true);
  assert.equal(docs[0].assunto, 'esporte');
});
