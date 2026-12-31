// testes/medicina.test.js
// Pasta assuntos/medicina/ (pedido de Lu em 2026-12-29, para
// 2026-12-31): doenca/tratamento/exame/especialidade com fontes
// medicas proprias, separada de saude (saude publica/prevencao).
// Nunca dose sem bula/fonte, sem diagnostico, urgencia orienta
// procurar atendimento. Sem sequestrar as pastas vizinhas.
const test = require('node:test');
const assert = require('node:assert');
const assuntos = require('../assuntos');

const assuntoDe = (t, contexto) => {
  const info = assuntos.detectarAssunto(t, contexto || {});
  return info ? info.assunto : null;
};

test('medicina: doenca, tratamento, exame e especialidade caem nela', () => {
  assert.equal(assuntoDe('qual a dose desse remedio na bula?'), 'medicina');
  assert.equal(assuntoDe('quais os sintomas e o tratamento da diabetes tipo 2?'), 'medicina');
  assert.equal(assuntoDe('o que significa hemoglobina glicada alta no exame?'), 'medicina');
  assert.equal(assuntoDe('qual especialista trata hipertensao, cardiologista ou nefrologista?'), 'medicina');
  assert.equal(assuntoDe('esse antibiotico tem contra-indicacao na gravidez?'), 'medicina');
  assert.equal(assuntoDe('dor no peito e falta de ar pode ser o que?'), 'medicina');
  // Continuacao pelo fio/citada tambem herda a pasta.
  assert.equal(assuntoDe('e o tratamento disso?', { citada: 'falando de asma' }), 'medicina');
});

test('medicina x saude: publica/prevencao segue em saude', () => {
  assert.equal(assuntoDe('quando comeca a campanha de vacinacao contra gripe no SUS?'), 'saude');
  assert.equal(assuntoDe('como prevenir dengue em casa?'), 'saude');
  assert.equal(assuntoDe('o Ministerio da Saude lancou programa de prevencao?'), 'saude');
  assert.equal(assuntoDe('quais vacinas do calendario de vacinacao infantil?'), 'saude');
});

test('medicina: vizinhas nao sao sequestradas', () => {
  assert.equal(assuntoDe('quais racas sao molossos?'), 'ecologia');
  assert.equal(assuntoDe('esse projeto de lei sobre remedio esta em tramitacao?'), 'direito');
  assert.equal(assuntoDe('como instalar esse pacote npm?'), 'tecnologia');
  assert.equal(assuntoDe('o que e fotossintese?'), null);
  assert.equal(assuntoDe('qual a capital do Para?'), 'geografia');
  assert.equal(assuntoDe('quando e o proximo jogo do brasileirao?'), 'esporte');
  assert.equal(assuntoDe('meu cachorro esta com febre, levo no veterinario?'), 'animais-veterinaria');
  assert.equal(assuntoDe('bom dia pessoal'), null);
});

test('medicina: fontes proprias e travas de precisao', () => {
  const med = assuntos.medicina.detectar('tratamento da asma', {});
  assert.ok(med, 'medicina detecta');
  for (const d of ['pubmed.ncbi.nlm.nih.gov', 'scielo.br', 'anvisa.gov.br', 'saude.gov.br']) {
    assert.ok(med.dominios.includes(d), 'dominio ' + d);
  }
  // Sociedade medica brasileira na lista de dominios.
  assert.ok(med.dominios.some((d) => /cardiol|diabetes\.org|sbp\.com|febrasgo|cfm\.org/.test(d)),
    'sociedade medica nos dominios');
  const conferir = med.precisao.conferir.join(' ');
  const naoAfirmar = med.precisao.naoAfirmarSemBase.join(' ');
  assert.ok(conferir.includes('dose'), 'dose so com bula/fonte');
  assert.ok(/urgencia|emergencia/.test(conferir), 'urgencia orienta atendimento');
  assert.ok(conferir.includes('procurar atendimento'), 'orienta procurar atendimento');
  assert.ok(naoAfirmar.includes('diagnostico'), 'sem diagnostico');
  assert.ok(naoAfirmar.includes('dose'), 'nunca dose sem bula');
  const cascata = med.precisao.cascata.join(' ');
  assert.ok(/PubMed/.test(cascata) && /SciELO/.test(cascata) &&
    /sociedades medicas/i.test(cascata) && /Anvisa/.test(cascata) &&
    /Ministerio da Saude/.test(cascata), 'cascata medica completa');
});

test('medicina: buscarPrincipal marca fonte oficial e assunto', async () => {
  const info = assuntos.medicina.detectar('tratamento da asma', {});
  const docs = await assuntos.buscarFontePrincipal(info, {
    buscarNosDominios: async (consulta, dominios) => {
      assert.ok(dominios.includes('pubmed.ncbi.nlm.nih.gov'));
      return [{ titulo: 'PubMed', trecho: 'asma tratamento' }];
    }
  });
  assert.equal(docs.length, 1);
  assert.equal(docs[0].fonteOficial, true);
  assert.equal(docs[0].assunto, 'medicina');
});
