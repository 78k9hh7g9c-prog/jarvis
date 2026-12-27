const test = require('node:test');
const assert = require('node:assert/strict');
const { revisarResposta, deveRevisar, TETO_TOKENS_REVISAO } = require('../core/revisao');

const RESPOSTA = 'O Amazonas e o maior estado do Brasil, com mais de 1,5 milhao de km2 de area total.';
const BASE = 'IBGE: Amazonas tem 1.559.167 km2, maior unidade federativa do Brasil.';

function llmFalso(saida, registro) {
  return { responder: async (prompt, citada, opcoes) => {
    if (registro) registro.push({ prompt, opcoes });
    if (saida instanceof Error) throw saida;
    return saida;
  } };
}

test('revisao: factual com fonte e conceito com fato novo revisam; resto nao', () => {
  assert.equal(deveRevisar({ tipo: 'factual', base: BASE, resposta: RESPOSTA }), true);
  assert.equal(deveRevisar({ tipo: 'factual', base: '', resposta: RESPOSTA }), false);
  assert.equal(deveRevisar({ tipo: 'conceito', base: '', resposta: RESPOSTA }), true);
  for (const tipo of ['leve', 'generico', 'matematica', 'codigo', 'memoria', 'modulo']) {
    assert.equal(deveRevisar({ tipo, base: BASE, resposta: RESPOSTA }), false, tipo);
  }
  // Hipotese marcada nao gasta revisao.
  assert.equal(deveRevisar({ tipo: 'conceito', base: '',
    resposta: 'Em teoria, isso pode ser um efeito de escala que muda conforme o tamanho do sistema observado.' }), false);
});

test('revisao: OK mantem, CORRIGIR troca, RECUSAR vira recusa honesta', async () => {
  const ok = await revisarResposta({ tipo: 'factual', pergunta: 'maior estado?',
    resposta: RESPOSTA, base: BASE, llm: llmFalso('OK'), recusaFonte: 'RECUSA' });
  assert.equal(ok.texto, RESPOSTA); assert.equal(ok.veredito, 'ok');

  const corr = await revisarResposta({ tipo: 'factual', pergunta: 'maior estado?',
    resposta: 'O Para e o maior estado do Brasil.', base: BASE,
    llm: llmFalso('CORRIGIR: O Amazonas e o maior estado do Brasil, segundo o IBGE.'),
    recusaFonte: 'RECUSA' });
  assert.match(corr.texto, /Amazonas/); assert.equal(corr.veredito, 'corrigiu');

  const rec = await revisarResposta({ tipo: 'factual', pergunta: 'maior estado?',
    resposta: RESPOSTA, base: BASE, llm: llmFalso('RECUSAR'), recusaFonte: 'RECUSA' });
  assert.equal(rec.texto, 'RECUSA'); assert.equal(rec.veredito, 'recusou');
});

test('revisao: falha ou saida invalida nunca bloqueia a original', async () => {
  const erro = await revisarResposta({ tipo: 'factual', pergunta: 'x?',
    resposta: RESPOSTA, base: BASE, llm: llmFalso(new Error('429')),
    recusaFonte: 'RECUSA', log: () => {} });
  assert.equal(erro.texto, RESPOSTA); assert.equal(erro.veredito, 'falhou');

  const invalida = await revisarResposta({ tipo: 'conceito', pergunta: 'x?',
    resposta: RESPOSTA, base: '', llm: llmFalso('acho que ta bom sim'),
    recusaFonte: 'RECUSA', log: () => {} });
  assert.equal(invalida.texto, RESPOSTA); assert.equal(invalida.veredito, 'invalida');
});

test('revisao: teto curto, sem personalidade, regua estreita no prompt', async () => {
  const registro = [];
  await revisarResposta({ tipo: 'factual', pergunta: 'maior estado?',
    resposta: RESPOSTA, base: BASE, llm: llmFalso('OK', registro),
    recusaFonte: 'RECUSA', log: () => {} });
  assert.equal(registro.length, 1);
  assert.equal(registro[0].opcoes.maxTokens, TETO_TOKENS_REVISAO);
  assert.ok(TETO_TOKENS_REVISAO <= 250);
  assert.equal(registro[0].opcoes.semPersonalidade, true);
  assert.match(registro[0].prompt, /Nao barre estilo/);
  assert.match(registro[0].prompt, /contradicao clara/);
});

test('revisao: leve nao chama o modelo', async () => {
  const registro = [];
  const r = await revisarResposta({ tipo: 'leve', pergunta: 'oi',
    resposta: RESPOSTA, base: BASE, llm: llmFalso('OK', registro),
    recusaFonte: 'RECUSA' });
  assert.equal(r.revisou, false); assert.equal(registro.length, 0);
});
