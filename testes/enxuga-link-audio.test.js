// Enxugar tokens (Lu): verificar link com teto do contrato e
// citada uma vez; resumo/traducao de audio com systemCurto, sem
// carregar a personalidade inteira (~990 tokens por chamada).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ler = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('verificar link: teto do contrato, citada uma vez so', () => {
  const conversa = ler('core/fluxos/conversa.js');
  const trecho = conversa.slice(conversa.indexOf('ehPedidoVerificarLink(dados) && busca'),
    conversa.indexOf('ehPedidoResumoEstudo(dados)'));
  assert.ok(trecho.includes("maxTokens: (contratoAtual.orcamento && contratoAtual.orcamento.maxTokens) || 450"),
    'teto factual do contrato, nunca o padrao 3000');
  assert.ok(!trecho.includes('dados.textoCitado\n          );'),
    'citada nao vai de novo como segundo argumento do llm');
  assert.strictEqual((trecho.match(/Mensagem citada \(afirmacao a conferir\)/g) || []).length, 1);
});

test('audio resumir/traduzir: systemCurto sem personalidade', () => {
  const audio = ler('core/fluxos/audio-musica.js');
  const resumo = audio.slice(audio.indexOf("pedido.acao === 'resumir'"),
    audio.indexOf("} else { // traduzir"));
  const traducao = audio.slice(audio.indexOf('} else { // traduzir'),
    audio.indexOf('salvarTrocaCurta(dados, \'Tradução de áudio pedida\')'));
  for (const trecho of [resumo, traducao]) {
    assert.ok(trecho.includes('systemCurto:'), 'chamada utilitaria enxuta');
    assert.ok(!trecho.includes('instrucaoLinguagem'), 'sem instrucao de linguagem inteira');
  }
  assert.ok(resumo.includes('maxTokens: 700'));
  assert.ok(traducao.includes('maxTokens: 2500'));
  // Emoji/formato seguem deterministicos fora do modelo.
  assert.ok(audio.includes("String(resumo || '').trim() + ' 🙄'"));
  assert.ok(audio.includes('(tradução do áudio, pode ter erro de ouvido) 🙄'));
});

test('economia medida: personalidade fora da chamada de audio', () => {
  const personalidade = ler('core/personalidade.js');
  // A personalidade que nao entra mais: ordem de ~990 tokens.
  assert.ok(personalidade.length > 2000, 'personalidade e o item fixo grande');
  const audio = ler('core/fluxos/audio-musica.js');
  const systems = [...audio.matchAll(/systemCurto: '([^']+)'/g)].map((m) => m[1]);
  assert.strictEqual(systems.length, 2);
  for (const system of systems) {
    assert.ok(system.length < 400, 'instrucao curta de verdade: ' + system.length);
  }
});
