// Item 7 das duplicacoes: comTeto unico (fallback null x [] por
// chamador) e limparHtml unico forte em apis/fontes/auxiliares.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { comTeto, limparHtml } = require('../apis/fontes/auxiliares');
const fontesObra = require('../assuntos/entretenimento/fontes');

test('comTeto: resolve rapido passa, timeout e erro devolvem o fallback', async () => {
  assert.deepStrictEqual(await comTeto(Promise.resolve([1]), 1000, []), [1]);
  assert.strictEqual(await comTeto(new Promise(() => {}), 20, null), null);
  assert.deepStrictEqual(await comTeto(new Promise(() => {}), 20, []), []);
  assert.strictEqual(await comTeto(Promise.reject(new Error('x')), 1000, null), null);
  assert.deepStrictEqual(await comTeto(Promise.reject(new Error('x')), 1000, []), []);
  assert.strictEqual(await comTeto('valor direto', 1000, null), 'valor direto');
});

test('limparHtml forte: script/style fora, tags fora, entidades decodificadas', () => {
  assert.strictEqual(
    limparHtml('<p>Tom &amp; Jerry &quot;show&quot; &#39;ok&#39; &lt;3&gt;</p><script>alert(1)</script><style>.a{}</style>'),
    'Tom & Jerry "show" \'ok\' <3>');
  assert.strictEqual(limparHtml('<b>Sinopse</b>   da\n<i>obra</i>'), 'Sinopse da obra');
  assert.strictEqual(limparHtml(''), '');
  assert.strictEqual(limparHtml(null), '');
  // Obra reexporta a mesma funcao unica.
  assert.strictEqual(fontesObra.limparHtml, limparHtml);
});

test('estrutura: nenhuma copia local de comTeto/limparHtml fora de auxiliares', () => {
  const raiz = path.join(__dirname, '..');
  const arquivos = [];
  const andar = (dir) => {
    for (const nome of fs.readdirSync(dir)) {
      if (nome === 'node_modules' || nome === 'testes' || nome.startsWith('.')) continue;
      const caminho = path.join(dir, nome);
      if (fs.statSync(caminho).isDirectory()) andar(caminho);
      else if (nome.endsWith('.js')) arquivos.push(caminho);
    }
  };
  andar(raiz);
  for (const caminho of arquivos) {
    const rel = path.relative(raiz, caminho);
    if (rel === path.join('apis', 'fontes', 'auxiliares.js')) continue;
    const fonte = fs.readFileSync(caminho, 'utf8');
    assert.ok(!/function limparHtml|const limparHtml\s*=/.test(fonte), rel + ' redefine limparHtml');
    assert.ok(!/const comTeto\s*=|function comTeto/.test(fonte), rel + ' redefine comTeto');
  }
});
