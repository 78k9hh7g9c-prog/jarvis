// Pedido de capitulo especifico (print da Lu 2026-12-25): citar o
// PDF e pedir "capitulo um" resume SO o capitulo um, com cabecalho
// dizendo isso; capitulo que nao existe avisa honesto sem chamar o
// modelo; pedido geral continua resumindo o documento inteiro.
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('zlib');

const { resumirBuffer, detectarPedidoSecao } = require('../servicos/resumo-estudo');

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

function documento() {
  let texto = 'SUMARIO\n' +
    '1 Introducao ao tema ........ 3\n' +
    '1.1 Contexto inicial ........ 5\n' +
    '2 Metodo aplicado ........ 40\n' +
    '3 Resultados finais ........ 90\n';
  texto += '1 Introducao ao tema\n' +
    'MARCADOR-CAPITULO-UM a avaliacao comeca pelos direitos humanos. '.repeat(120) + '\n';
  texto += '1.1 Contexto inicial\n' +
    'MARCADOR-SUBSECAO-UM contexto historico da proposta. '.repeat(60) + '\n';
  texto += '2 Metodo aplicado\n' +
    'MARCADOR-CAPITULO-DOIS o metodo usa entrevistas e visitas. '.repeat(120) + '\n';
  texto += '3 Resultados finais\n' +
    'MARCADOR-CAPITULO-TRES os resultados mostram avancos claros. '.repeat(120) + '\n';
  return pdfComTexto(texto);
}

test('detectar pedido: extenso, digito, subsecao e tema', () => {
  assert.strictEqual(detectarPedidoSecao('Ve doq se trata o capitulo um fazendo um resumo').numero, '1');
  assert.strictEqual(detectarPedidoSecao('resume o capítulo 2 pra mim').numero, '2');
  assert.strictEqual(detectarPedidoSecao('resumo da seção 1.1').numero, '1.1');
  assert.strictEqual(detectarPedidoSecao('resume a parte sobre etica').tema, 'etica');
  assert.strictEqual(detectarPedidoSecao('Resume pra mim'), null);
});

// Print da Lu 2026-12-25 17:06: "leia o primeiro capitulo" nao era
// reconhecido e a leitura comecou o documento inteiro (45 partes).
test('detectar pedido: ordinal antes e depois do tipo, ate decimo', () => {
  assert.strictEqual(detectarPedidoSecao(
    'Eu quero que você leia o primeiro capítulo desse livro mandando em áudio').numero, '1');
  assert.strictEqual(detectarPedidoSecao('le o segundo capitulo').numero, '2');
  assert.strictEqual(detectarPedidoSecao('le o capitulo terceiro').numero, '3');
  assert.strictEqual(detectarPedidoSecao('resume a quarta secao').numero, '4');
  assert.strictEqual(detectarPedidoSecao('le o decimo capitulo').numero, '10');
  assert.strictEqual(detectarPedidoSecao('le a decima parte').rotulo, 'parte 10');
  // Cardinal antes e artigo, nao numero: nao vira capitulo 1.
  assert.strictEqual(detectarPedidoSecao('le um capitulo qualquer pra gente'), null);
});

for (const pedido of ['Ve doq se trata o capitulo um fazendo um resumo', 'resume o capitulo 1']) {
  test('capitulo um (' + pedido + ') resume so ele, com cabecalho', async () => {
    let promptVisto = '';
    const r = await resumirBuffer(documento(), {
      mimetype: 'application/pdf', nomeArquivo: 'grande.pdf', pedido,
      gerarResumo: async (prompt) => { promptVisto = prompt; return 'Resumo do capitulo um.'; }
    });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.modo, 'secao');
    assert.match(r.aviso, /Resumo do capítulo 1/);
    assert.match(promptVisto, /Resuma SOMENTE o capítulo 1/);
    assert.match(promptVisto, /MARCADOR-CAPITULO-UM/);
    assert.match(promptVisto, /MARCADOR-SUBSECAO-UM/);
    assert.ok(!promptVisto.includes('MARCADOR-CAPITULO-DOIS'), 'vazou capitulo 2');
    assert.ok(!promptVisto.includes('MARCADOR-CAPITULO-TRES'), 'vazou capitulo 3');
  });
}

test('resumo do primeiro capitulo (ordinal antes) resume so ele', async () => {
  let promptVisto = '';
  const r = await resumirBuffer(documento(), {
    mimetype: 'application/pdf', nomeArquivo: 'grande.pdf',
    pedido: 'resume o primeiro capítulo pra mim',
    gerarResumo: async (prompt) => { promptVisto = prompt; return 'Resumo do primeiro.'; }
  });
  assert.strictEqual(r.modo, 'secao');
  assert.match(r.aviso, /Resumo do capítulo 1/);
  assert.match(promptVisto, /MARCADOR-CAPITULO-UM/);
  assert.ok(!promptVisto.includes('MARCADOR-CAPITULO-DOIS'), 'vazou capitulo 2');
});

test('capitulo inexistente avisa honesto e nao chama o modelo', async () => {
  let chamou = false;
  const r = await resumirBuffer(documento(), {
    mimetype: 'application/pdf', nomeArquivo: 'grande.pdf',
    pedido: 'resume o capitulo nove',
    gerarResumo: async () => { chamou = true; return 'inventado'; }
  });
  assert.strictEqual(chamou, false);
  assert.strictEqual(r.resumo, '');
  assert.match(r.aviso, /Não localizei o capítulo 9/);
  assert.match(r.aviso, /Quer que eu resuma o documento todo/);
  const r2 = await resumirBuffer(documento(), {
    mimetype: 'application/pdf', nomeArquivo: 'grande.pdf',
    pedido: 'resume o décimo capítulo',
    gerarResumo: async () => { chamou = true; return 'inventado'; }
  });
  assert.strictEqual(chamou, false);
  assert.match(r2.aviso, /Não localizei o capítulo 10/);
});

test('pedido geral continua resumindo o documento inteiro', async () => {
  let promptVisto = '';
  const r = await resumirBuffer(documento(), {
    mimetype: 'application/pdf', nomeArquivo: 'grande.pdf', pedido: 'Resume pra mim',
    gerarResumo: async (prompt) => { promptVisto = prompt; return 'Sintese geral.'; }
  });
  assert.strictEqual(r.ok, true);
  assert.match(r.aviso, /Documento grande: resumi pelo sumário\/títulos/);
  assert.match(promptVisto, /MAPA INTERNO do documento/);
  assert.ok(!/Resuma SOMENTE/.test(promptVisto));
});
