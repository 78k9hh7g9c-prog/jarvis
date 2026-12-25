// Resumo de PDF organizado (caso IFBrM 2026-12-25): blocao corrido
// vira paragrafos curtos com linha em branco, cabecalho com acentos e
// emoji de estudo (📚), nao financeiro (💰 de "acao" em "avaliacao").
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('zlib');

const { resumirBuffer, organizarResumo } = require('../servicos/resumo-estudo');
const { ajustarEmojis, categoriaDoTema } = require('../linguagens/emoji');

function pdfComTexto(texto) {
  const escapado = texto.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
    .replace(/\n/g, ') Tj T* (');
  const conteudo = 'BT /F1 12 Tf 72 720 Td (' + escapado + ') Tj ET';
  const stream = zlib.deflateSync(Buffer.from(conteudo, 'latin1'));
  return Buffer.concat([
    Buffer.from('%PDF-1.4\n1 0 obj<</Length ' + stream.length + '/Filter/FlateDecode>>stream\n', 'latin1'),
    stream,
    Buffer.from('\nendstream endobj\n%%EOF', 'latin1')
  ]);
}

const BLOCAO = 'A proposta parte da necessidade de compreender a avaliação biopsicossocial conforme a introdução. ' +
  'Parte-se da concepção da deficiência como questão social e de direitos humanos, abordando desigualdades e indicadores. ' +
  'O texto discorre sobre capacitismo, interseccionalidade, território e participação social no Brasil. ' +
  'Relaciona esses aspectos à Convenção da ONU, à Constituição Federal e à Lei Brasileira de Inclusão. ' +
  'Em seguida explora a avaliação biopsicossocial como meio de acesso a direitos e sua trajetória brasileira. ' +
  'Apresenta a CIF como linguagem da funcionalidade e o Instrumento de Funcionalidade Brasileiro Modificado (IFBrM). ' +
  'O material ainda trata da ética na avaliação e da responsabilidade de quem avalia cada caso concreto.';

test('blocao do modelo sai em paragrafos curtos, conteudo e termos intactos', () => {
  const organizado = organizarResumo(BLOCAO);
  const paragrafos = organizado.split('\n\n');
  assert.ok(paragrafos.length >= 3, organizado);
  for (const p of paragrafos) assert.ok(p.length <= 520, p.length + ': ' + p);
  // Nada some nem muda: mesmas palavras, so linha em branco entrou.
  assert.strictEqual(organizado.replace(/\s+/g, ' '), BLOCAO.replace(/\s+/g, ' '));
  assert.match(organizado, /avaliação biopsicossocial/);
  assert.match(organizado, /\(IFBrM\)/);
});

test('resumo ja organizado (topicos/subtitulo) fica como esta', () => {
  const texto = '*Contexto*\nA avaliação biopsicossocial parte dos direitos humanos.\n\n• Capacitismo\n• Território e participação';
  assert.strictEqual(organizarResumo(texto), texto);
  assert.strictEqual(organizarResumo('Resumo curto de uma frase só.'), 'Resumo curto de uma frase só.');
});

test('PDF grande: aviso acentuado e prompt pede paragrafos, sem desfilar titulos', async () => {
  const secoes = ['Introducao', 'Metodo', 'Resultados', 'Discussao', 'Conclusao'];
  let texto = 'SUMARIO\n' + secoes.map((s, i) => (i + 1) + ' ' + s + ' ........ ' + (i * 30 + 3)).join('\n') + '\n';
  for (const s of secoes) texto += s + '\n' + ('Conteudo detalhado da secao com analise do tema. ').repeat(400) + '\n';
  let promptVisto = '';
  const r = await resumirBuffer(pdfComTexto(texto), {
    mimetype: 'application/pdf', nomeArquivo: 'grande.pdf',
    gerarResumo: async (prompt) => { promptVisto = prompt; return BLOCAO; }
  });
  assert.strictEqual(r.ok, true);
  assert.match(r.aviso, /sumário\/títulos.*então é uma síntese/);
  assert.match(promptVisto, /paragrafos curtos separados por linha em branco/);
  assert.match(promptVisto, /NAO cite cada titulo/);
  assert.ok(r.resumo.split('\n\n').length >= 3, r.resumo);
});

test('emoji do resumo e estudo, nao financeiro; financeiro de verdade segue 💰', () => {
  const resposta = 'Documento grande: resumi pelo sumário/títulos, então é uma síntese da estrutura.\n\n' + BLOCAO;
  const categoria = categoriaDoTema(resposta, 'geral', 'Resume pra mim');
  assert.strictEqual(categoria.nome, 'estudo', JSON.stringify(categoria));
  const saida = ajustarEmojis(resposta, 'geral', 'Resume pra mim');
  assert.ok(saida.startsWith('📚 '), saida.slice(0, 40));
  assert.ok(!saida.includes('💰'), saida.slice(0, 40));
  // "acao" solta e cotacao continuam financeiro.
  assert.strictEqual(categoriaDoTema('texto', 'geral', 'quanto ta a acao e a cotacao').abertura, '💰');
  assert.strictEqual(categoriaDoTema('o ativo subiu e o dolar caiu', 'geral', 'mercado').nome, 'financeiro');
  // "avaliacao"/"relativo" nao disparam financeiro.
  assert.notStrictEqual(categoriaDoTema('a avaliação relativa do caso', 'geral', 'explica').nome, 'financeiro');
  // Recomendacao de praias (ranking/indice generico) e viagem, nao 💰:
  // "acao" dentro de "recomendacao" nao e sinal financeiro.
  const praias = categoriaDoTema(
    'Pelo ranking das fontes, as praias mais bem avaliadas do Brasil sao Fernando de Noronha e Jericoacoara, segundo o indice de recomendacao.',
    'geral', 'Quais são as melhores praias do Brasil?');
  assert.strictEqual(praias.nome, 'viagem', JSON.stringify(praias));
  assert.strictEqual(praias.abertura, '🏖️');
});
