// Pastas idiomas e religiao-filosofia (Lu 2027-01-01): caprichadas,
// fontes proprias, crenca atribuida (nao fato) e Conscienciologia
// continua na pasta propria dela.
const test = require('node:test');
const assert = require('node:assert');
const assuntos = require('../assuntos');

const assuntoDe = (t) => {
  const info = assuntos.detectarAssunto(t, {});
  return info ? info.assunto : null;
};

test('idiomas: traducao, gramatica e pronuncia caem na pasta', () => {
  assert.equal(assuntoDe('como se diz saudade em ingles?'), 'idiomas');
  assert.equal(assuntoDe('traduz essa frase para espanhol'), 'idiomas');
  assert.equal(assuntoDe('qual a conjugacao do verbo ir no preterito? gramatica'), 'idiomas');
  assert.equal(assuntoDe('como e a pronuncia de thorough em ingles?'), 'idiomas');
  assert.ok(assuntos.idiomas.TEMAS.length >= 5);
  assert.ok(assuntos.idiomas.TEMAS.every((t) => t.titulo && t.subtitulos.length >= 2));
  const info = assuntos.idiomas.detectar('como se diz saudade em ingles?', {});
  assert.ok(info.dominios.some((d) => d.includes('cambridge')));
  assert.ok(info.precisao.conferir.join(' ').includes('contexto'));
});

test('religiao-filosofia: tradicoes e filosofia com crenca atribuida', () => {
  assert.equal(assuntoDe('o que o espiritismo diz sobre reencarnacao?'), 'religiao-filosofia');
  assert.equal(assuntoDe('qual a diferenca entre catolicismo e protestantismo?'), 'religiao-filosofia');
  assert.equal(assuntoDe('o que e metafisica na filosofia de Aristoteles?'), 'religiao-filosofia');
  assert.equal(assuntoDe('como funciona o candomble e os orixas?'), 'religiao-filosofia');
  assert.ok(assuntos.religiaoFilosofia.TEMAS.length >= 6);
  assert.ok(assuntos.religiaoFilosofia.TEMAS.every((t) => t.titulo && t.subtitulos.length >= 2));
  const info = assuntos.religiaoFilosofia.detectar('o que o espiritismo diz sobre reencarnacao?', {});
  assert.ok(info.precisao.conferir.join(' ').includes('segundo'));
  assert.ok(info.precisao.naoAfirmarSemBase.join(' ').includes('sobrenatural'));
});

test('vizinhas nao sao sequestradas', () => {
  assert.equal(assuntoDe('o que e projeciologia na conscienciologia?'), 'conscienciologia');
  assert.equal(assuntoDe('como instalar esse pacote npm?'), 'tecnologia');
  assert.notEqual(assuntoDe('quando sai o resultado do ENEM?'), 'idiomas');
  assert.equal(assuntoDe('musica deus e eu'), null);
});
