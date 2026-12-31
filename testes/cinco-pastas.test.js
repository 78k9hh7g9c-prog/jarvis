// testes/cinco-pastas.test.js
// Cinco pastas aprovadas por Lu em 2026-12-31: educacao,
// animais-veterinaria, psicologia (caprichada: psiquiatria,
// psicanalise, terapias, neuropsicologia, infantil,
// organizacional, transtornos sem diagnostico, crise/CVV 188),
// servicos-publicos e culinaria. Cada uma com titulos/subtitulos
// de temas, fontes proprias e travas, sem sequestrar vizinhas.
const test = require('node:test');
const assert = require('node:assert');
const assuntos = require('../assuntos');

const assuntoDe = (t, contexto) => {
  const info = assuntos.detectarAssunto(t, contexto || {});
  return info ? info.assunto : null;
};

test('educacao: enem, vestibular, concurso, matricula e bolsa', () => {
  assert.equal(assuntoDe('quando sai o resultado do ENEM e a nota de corte do SISU?'), 'educacao');
  assert.equal(assuntoDe('como funciona a inscricao do vestibular da universidade federal?'), 'educacao');
  assert.equal(assuntoDe('qual o edital do concurso para professor?'), 'educacao');
  assert.equal(assuntoDe('como pedir bolsa do ProUni e financiamento do FIES?'), 'educacao');
  assert.equal(assuntoDe('quando abre a matricula da escola municipal?'), 'educacao');
});

test('animais-veterinaria: pet, raca, cuidado e doenca animal', () => {
  assert.equal(assuntoDe('meu cachorro esta com febre, levo no veterinario?'), 'animais-veterinaria');
  assert.equal(assuntoDe('qual a alimentacao ideal para gato castrado?'), 'animais-veterinaria');
  assert.equal(assuntoDe('quais vacinas o filhote de cachorro precisa tomar?'), 'animais-veterinaria');
  assert.equal(assuntoDe('como cuidar de um papagaio em casa?'), 'animais-veterinaria');
});

test('psicologia: psiquiatria, psicanalise, terapias e transtornos', () => {
  assert.equal(assuntoDe('qual a diferenca entre psicologo e psiquiatra?'), 'psicologia');
  assert.equal(assuntoDe('o que e psicanalise e como funciona a sessao?'), 'psicologia');
  assert.equal(assuntoDe('como funciona a terapia cognitivo-comportamental, a TCC?'), 'psicologia');
  assert.equal(assuntoDe('terapia humanista e terapia sistemica familiar sao diferentes?'), 'psicologia');
  assert.equal(assuntoDe('o que avalia uma avaliacao neuropsicologica?'), 'psicologia');
  assert.equal(assuntoDe('psicologia infantil: como e a terapia com crianca?'), 'psicologia');
  assert.equal(assuntoDe('o que faz a psicologia organizacional no trabalho?'), 'psicologia');
  assert.equal(assuntoDe('quais os sintomas do transtorno de ansiedade generalizada?'), 'psicologia');
  assert.equal(assuntoDe('estou pensando em me machucar, nao aguento mais'), 'psicologia');
});

test('servicos-publicos: inss, fgts, documento e beneficio', () => {
  assert.equal(assuntoDe('como pedir aposentadoria no INSS e qual o prazo?'), 'servicos-publicos');
  assert.equal(assuntoDe('como sacar o FGTS e consultar o saldo?'), 'servicos-publicos');
  assert.equal(assuntoDe('como tirar a carteira de trabalho digital?'), 'servicos-publicos');
  assert.equal(assuntoDe('quem tem direito ao Bolsa Familia e como se cadastrar no CadUnico?'), 'servicos-publicos');
  assert.equal(assuntoDe('como renovar a CNH e pagar a taxa do Detran?'), 'servicos-publicos');
});

test('culinaria: receita, medida e substituicao', () => {
  assert.equal(assuntoDe('me passa uma receita de bolo de cenoura com cobertura?'), 'culinaria');
  assert.equal(assuntoDe('quantas xicaras sao 200 gramas de farinha de trigo?'), 'culinaria');
  assert.equal(assuntoDe('posso substituir manteiga por oleo nessa receita?'), 'culinaria');
  assert.equal(assuntoDe('quanto tempo de forno para frango assado inteiro?'), 'culinaria');
});

test('cinco pastas: vizinhas nao sao sequestradas', () => {
  assert.equal(assuntoDe('quais racas sao molossos?'), 'ecologia');
  assert.equal(assuntoDe('esse projeto de lei sobre remedio esta em tramitacao?'), 'direito');
  assert.equal(assuntoDe('qual a dose desse remedio na bula?'), 'medicina');
  assert.equal(assuntoDe('quando comeca a campanha de vacinacao contra gripe no SUS?'), 'saude');
  assert.equal(assuntoDe('como instalar esse pacote npm?'), 'tecnologia');
  assert.equal(assuntoDe('qual a capital do Para?'), 'geografia');
  assert.equal(assuntoDe('quando e o proximo jogo do brasileirao?'), 'esporte');
  assert.equal(assuntoDe('bom dia pessoal'), null);
});

test('cinco pastas: titulos/subtitulos, fontes e travas', () => {
  for (const nome of ['educacao', 'animaisVeterinaria', 'psicologia', 'servicosPublicos', 'culinaria']) {
    const pasta = assuntos[nome];
    assert.ok(pasta, nome + ' exportada');
    assert.ok(Array.isArray(pasta.TEMAS) && pasta.TEMAS.length >= 4, nome + ' TEMAS');
    for (const tema of pasta.TEMAS) {
      assert.ok(tema.titulo && Array.isArray(tema.subtitulos) && tema.subtitulos.length >= 2,
        nome + ' titulo/subtitulos: ' + tema.titulo);
    }
    assert.ok(pasta.DOMINIOS_OFICIAIS.length >= 3, nome + ' dominios');
    assert.ok(pasta.PRECISAO.cascata.length >= 3, nome + ' cascata');
    assert.ok(pasta.PRECISAO.naoAfirmarSemBase.length >= 2, nome + ' travas');
  }
  const psi = assuntos.psicologia.detectar('como funciona a psicanalise?', {});
  const conferir = psi.precisao.conferir.join(' ');
  const nao = psi.precisao.naoAfirmarSemBase.join(' ');
  assert.ok(/CVV 188/.test(conferir), 'crise orienta CVV 188');
  assert.ok(/autolesao|suicid/.test(conferir), 'crise/autolesao na trava');
  assert.ok(/diagnostico/.test(nao), 'sem diagnostico');
  assert.ok(/prescricao|dose/.test(nao), 'sem prescricao/dose psiquiatrica');
  const temasPsi = JSON.stringify(assuntos.psicologia.TEMAS).toLowerCase();
  for (const t of ['psiquiatria', 'psicanalise', 'cognitivo', 'humanista', 'sistemica', 'neuropsicologia', 'infantil', 'organizacional']) {
    assert.ok(temasPsi.includes(t), 'tema psicologia: ' + t);
  }
});
