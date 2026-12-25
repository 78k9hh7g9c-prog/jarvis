// Item 2 das duplicacoes (2026-12-25): familia normalizar com variantes
// nomeadas em core/texto.js. Caracterizacao: cada variante reproduz
// EXATAMENTE o comportamento que os modulos tinham com a definicao
// local de mesmo nome. Comportamento preservado, nao "corrigido".
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const texto = require('../core/texto');

const FRASE = ' Jarves, manda a letra de Evidências!! ';

test('normalizar (canonica): sem pontuacao, espacos colapsados, trim', () => {
  assert.strictEqual(texto.normalizar(FRASE), 'jarves manda a letra de evidencias');
  assert.strictEqual(texto.normalizar('BEM-VINDA_a  você!!'), 'bem vinda a voce');
  assert.strictEqual(texto.normalizar('um\ttítulo\nnovo'), 'um titulo novo');
});

test('normalizarTexto: pontuacao e espacos internos intactos, so trim', () => {
  // Comportamento antigo de letra/audio/identificar-musica/busca-midia.
  assert.strictEqual(texto.normalizarTexto(FRASE), 'jarves, manda a letra de evidencias!!');
  assert.strictEqual(texto.normalizarTexto('BEM-VINDA_a  você!!'), 'bem-vinda_a  voce!!');
  assert.strictEqual(texto.normalizarTexto('um\ttítulo\nnovo'), 'um\ttitulo\nnovo');
});

test('normalizarFrase: pontuacao intacta, espacos colapsados, trim', () => {
  // Comportamento antigo de pistas e do limpar de whatsapp/chamada.
  assert.strictEqual(texto.normalizarFrase(FRASE), 'jarves, manda a letra de evidencias!!');
  assert.strictEqual(texto.normalizarFrase('BEM-VINDA_a  você!!'), 'bem-vinda_a voce!!');
  assert.strictEqual(texto.normalizarFrase('um\ttítulo\nnovo'), 'um titulo novo');
});

test('normalizarSemCorte: so acento e caixa, sem trim nem colapso', () => {
  // Comportamento antigo de tecnologia/conscienciologia/obra/emoji/citada.
  assert.strictEqual(texto.normalizarSemCorte(FRASE), ' jarves, manda a letra de evidencias!! ');
  assert.strictEqual(texto.normalizarSemCorte('BEM-VINDA_a  você!!'), 'bem-vinda_a  voce!!');
  assert.strictEqual(texto.normalizarSemCorte('The Happy! & Cia\t\n'), 'the happy! & cia\t\n');
});

test('normalizarSeparadores: hifen/underscore viram espaco, resto intacto', () => {
  // Comportamento antigo de core/conversa/boas-vindas (bem-vinda/bem_vinda).
  assert.strictEqual(texto.normalizarSeparadores(FRASE), 'jarves, manda a letra de evidencias!!');
  assert.strictEqual(texto.normalizarSeparadores('BEM-VINDA_a  você!!'), 'bem vinda a voce!!');
  assert.strictEqual(texto.normalizarSeparadores('um\ttítulo\nnovo'), 'um titulo novo');
});

test('variantes: vazio/nulo/indefinido viram string vazia', () => {
  for (const nome of ['normalizar', 'normalizarTexto', 'normalizarFrase', 'normalizarSemCorte', 'normalizarSeparadores']) {
    assert.strictEqual(texto[nome](''), '', nome);
    assert.strictEqual(texto[nome](null), '', nome);
    assert.strictEqual(texto[nome](undefined), '', nome);
  }
});

test('estrutura: nenhuma definicao local de normalizar fora de core/texto.js', () => {
  const raiz = path.join(__dirname, '..');
  const ofensores = [];
  const andar = (dir) => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      if (item.name === 'node_modules' || item.name === '.git' || item.name === 'testes') continue;
      const caminho = path.join(dir, item.name);
      if (item.isDirectory()) andar(caminho);
      else if (item.name.endsWith('.js')) {
        const rel = path.relative(raiz, caminho);
        if (rel === path.join('core', 'texto.js')) continue;
        const fonte = fs.readFileSync(caminho, 'utf8');
        // Definicao local da familia (normalizarNumero/Titulo/Host etc.
        // sao de dominio, com nome proprio, e ficam).
        if (/function normalizar(Texto)?\s*\(/.test(fonte)) ofensores.push(rel);
        // Contorno inline: decomposicao Unicode fora da folha core/texto.js.
        if (/\.normalize\('NFD'\)/.test(fonte)) ofensores.push(rel + ' (NFD inline)');
      }
    }
  };
  andar(raiz);
  assert.deepStrictEqual(ofensores, []);
});
