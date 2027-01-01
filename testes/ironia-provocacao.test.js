const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const pistas = require('../core/pistas');

test('ironia/provocacao atual: deboche curto, sem tarefa explicita', () => {
  for (const frase of [
    'aham, sei', 'claro, gênio', 'que inteligente você, né', 'sabe muito kkk',
    'grande coisa', 'fdp', 'você é muito esperto mesmo', 'parabéns, acertou uma'
  ]) {
    assert.strictEqual(pistas.ehProvocacaoIronica(frase), true, frase);
    const r = pistas.respostaProvocacaoIronica(frase, { ehGrupo: true });
    assert.ok(r.length <= 80, r);
    assert.match(r, /🙄$/);
    assert.doesNotMatch(r, /áudio|audio|música|musica|letra/i);
  }
  for (const frase of [
    'resume esse áudio, gênio', 'traduz a letra dessa música', 'quando foi publicada Harry Potter?',
    'parabéns pelo trabalho', 'que inteligente essa explicação, me explica mais'
  ]) assert.strictEqual(pistas.ehProvocacaoIronica(frase), false, frase);
});

test('orquestrador: provocacao vence pendente de musica e audio citado', () => {
  const orq = fs.readFileSync(path.join(__dirname, '..', 'core', 'orquestrador.js'), 'utf8');
  const iProv = orq.indexOf('ehProvocacaoIronica(dados.texto)');
  assert.ok(iProv > 0);
  assert.ok(iProv < orq.indexOf('tratarPendentesDownload(ctx)'));
  assert.ok(iProv < orq.indexOf('dados.temAudioCitado'));
});
