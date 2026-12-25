// Trava de tabela/titulo/separador crus no WhatsApp, na dona da
// formatacao (linguagens/formatacao), respeitando codigo protegido.
const test = require('node:test');
const assert = require('node:assert');

const { ajustarFormatacao } = require('../linguagens/formatacao');

test('tabela markdown vira topicos campo: valor, sem | cru', () => {
  const entrada = [
    'Comparando as opcoes:',
    '',
    '| Nome | Preco |',
    '| --- | --- |',
    '| Plano A | R$ 10 |',
    '| Plano B | R$ 20 |'
  ].join('\n');
  const saida = ajustarFormatacao(entrada);
  assert.ok(!saida.includes('|'), saida);
  assert.match(saida, /• \*Nome:\* Plano A — \*Preco:\* R\$ 10/);
  assert.match(saida, /• \*Nome:\* Plano B — \*Preco:\* R\$ 20/);
});

test('titulo #/## vira negrito do WhatsApp e separador --- some', () => {
  const saida = ajustarFormatacao('# Resumo do tema\n\nTexto aqui.\n\n---\n\n## Detalhes\n\nMais texto.');
  assert.ok(!saida.includes('#'), saida);
  assert.ok(!/^---$/m.test(saida), saida);
  assert.match(saida, /\*Resumo do tema\*/);
  assert.match(saida, /\*Detalhes\*/);
  assert.match(saida, /Texto aqui\.\n\n+Mais texto\.|Texto aqui\.[\s\S]*Mais texto\./);
});

test('codigo protegido com | e # dentro fica intacto', () => {
  const entrada = 'Olha o exemplo:\n\n```\n# comentario\nconst x = a | b;\n| nao | e tabela |\n```\n\nE o inline `a | b` tambem.';
  const saida = ajustarFormatacao(entrada);
  assert.match(saida, /# comentario/);
  assert.match(saida, /const x = a \| b;/);
  assert.match(saida, /\| nao \| e tabela \|/);
  assert.match(saida, /`a \| b`/);
});

test('texto comum e letra sem markdown cru nao mudam', () => {
  const letra = 'Evidencias de amor\nnao da pra esconder\nde ninguem';
  assert.strictEqual(ajustarFormatacao(letra), letra);
  assert.strictEqual(ajustarFormatacao('Isso ou aquilo | tanto faz.'), 'Isso ou aquilo | tanto faz.');
});
