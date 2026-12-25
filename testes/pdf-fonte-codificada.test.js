// testes/pdf-fonte-codificada.test.js
// PDF com fonte codificada (caso IFBrM 176 paginas): ToUnicode e da
// fonte ativa (Tf), /Differences decodifica, WinAnsi nao vira
// controle, linha de simbolo e descartada e, sem nada legivel, a
// resposta e honesta (pdf_fonte_codificada) sem gastar token.
// Fixtures sinteticas, nenhum documento real.
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('zlib');

const { extrairTextoPdf, extrairPdfDetalhado, interpretarConteudo, mensagemFalhaLeitura, pontuarLegibilidade } = require('../servicos/leitura-link');
const { resumirBuffer } = require('../servicos/resumo-estudo');

function objeto(num, dicionario, streamTexto) {
  if (streamTexto === undefined) return Buffer.from(num + ' 0 obj\n' + dicionario + '\nendobj\n', 'latin1');
  const stream = zlib.deflateSync(Buffer.from(streamTexto, 'latin1'));
  return Buffer.concat([
    Buffer.from(num + ' 0 obj\n' + dicionario + '<</Length ' + stream.length + '/Filter/FlateDecode>>stream\n', 'latin1'),
    stream,
    Buffer.from('\nendstream\nendobj\n', 'latin1')
  ]);
}
function pdf(objetos) {
  return Buffer.concat([Buffer.from('%PDF-1.4\n', 'latin1'), ...objetos, Buffer.from('%%EOF', 'latin1')]);
}
function cmapDe(palavra, extras = '') {
  const linhas = [...palavra].map((ch, i) =>
    '<' + (i + 1).toString(16).padStart(4, '0') + '> <' + ch.charCodeAt(0).toString(16).padStart(4, '0') + '>');
  return '/CIDInit /ProcSet findresource begin\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n' +
    linhas.length + ' beginbfchar\n' + linhas.join('\n') + '\nendbfchar\n' + extras + 'endcmap';
}
const HEX_1234 = '<0001000200030004>';

test('ToUnicode e da fonte ativa: mesmo codigo, duas fontes, dois textos', () => {
  const extras = '1 beginbfrange\n<0005> <0007> [<00660069> <00E7> <00E3>]\nendbfrange\n';
  const doc = pdf([
    objeto(1, '', 'BT /F1 12 Tf 72 720 Td ' + HEX_1234 + ' Tj 0 -20 Td <000500060007> Tj ET\n' +
      'BT /F2 12 Tf 72 680 Td ' + HEX_1234 + ' Tj ET'),
    objeto(2, '<</Type/Font/Subtype/Type0/BaseFont/AAAAAA+FonteUm/Encoding/Identity-H/ToUnicode 4 0 R>>'),
    objeto(3, '<</Type/Font/Subtype/Type0/BaseFont/BBBBBB+FonteDois/Encoding/Identity-H/ToUnicode 5 0 R>>'),
    objeto(4, '', cmapDe('casa', extras)),
    objeto(5, '', cmapDe('bola')),
    objeto(6, '<</Type/Page/Resources<</Font<</F1 2 0 R/F2 3 0 R>>>>>>')
  ]);
  const texto = extrairTextoPdf(doc);
  assert.ok(texto.includes('casa'), texto);
  assert.ok(texto.includes('fiçã'), texto); // ligatura + bfrange em array
  assert.ok(texto.includes('bola'), texto); // mapa da F2, nao o da F1
});

test('/Differences decodifica glifo e WinAnsi nao vira controle', () => {
  const doc = pdf([
    objeto(1, '', 'BT /F1 12 Tf 72 720 Td (\\001\\002\\003\\004\\005) Tj ET\n' +
      'BT /F9 12 Tf 72 680 Td (\\223ola\\224) Tj ET'),
    objeto(2, '<</Type/Font/Subtype/Type1/BaseFont/AAAAAA+FonteTres' +
      '/Encoding<</Type/Encoding/Differences[1/A/aacute/ccedilla/space/fi]>>>>'),
    objeto(6, '<</Type/Page/Resources<</Font<</F1 2 0 R>>>>>>')
  ]);
  const texto = extrairTextoPdf(doc);
  assert.ok(texto.includes('Aáç fi'), texto);
  assert.ok(texto.includes('“ola”'), texto);
});

const TEXTO_BOM = 'O estudo analisou a funcionalidade das pessoas com deficiencia durante dois anos de campo. '.repeat(4);
const LIXO_HEX = '<' + '0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20'.repeat(3) + '>';
function pdfMisto() {
  return pdf([
    objeto(1, '', 'BT /F1 12 Tf 72 720 Td (' + TEXTO_BOM + ') Tj ET'),
    objeto(2, '', 'BT /F2 12 Tf 72 720 Td ' + LIXO_HEX + ' Tj 0 -20 Td ' + LIXO_HEX + ' Tj ET'),
    objeto(3, '<</Type/Font/Subtype/Type0/BaseFont/CCCCCC+SemMapa/Encoding/Identity-H>>'),
    objeto(6, '<</Type/Page/Resources<</Font<</F2 3 0 R>>>>>>'),
    objeto(7, '<</Type/Page/Resources<</Font<</F2 3 0 R>>>>>>')
  ]);
}

test('misto: linha de simbolo cai, texto legivel resume com metricas', () => {
  const detalhe = extrairPdfDetalhado(pdfMisto());
  assert.ok(detalhe.texto.includes('funcionalidade'), detalhe.texto);
  assert.ok(!detalhe.texto.includes('�'), detalhe.texto);
  assert.strictEqual(detalhe.modo, 'parcial');
  assert.ok(detalhe.charsLegiveis >= 180);
  assert.ok(detalhe.charsIlegiveis > 0);
  assert.strictEqual(detalhe.paginas, 2);
  const leitura = interpretarConteudo(pdfMisto(), 'application/pdf', 'doc.pdf');
  assert.strictEqual(leitura.ok, true);
  assert.strictEqual(leitura.metricas.modo, 'parcial');
});

test('tudo ilegivel: motivo honesto, sem token, log so com metricas', async () => {
  const doc = pdf([
    objeto(2, '', 'BT /F2 12 Tf 72 720 Td ' + LIXO_HEX + ' Tj 0 -20 Td ' + LIXO_HEX +
      ' Tj 0 -20 Td ' + LIXO_HEX + ' Tj 0 -20 Td ' + LIXO_HEX + ' Tj ET'),
    objeto(3, '<</Type/Font/Subtype/Type0/BaseFont/CCCCCC+SemMapa/Encoding/Identity-H>>'),
    objeto(6, '<</Type/Page/Resources<</Font<</F2 3 0 R>>>>>>')
  ]);
  const logs = [];
  const logOriginal = console.log;
  console.log = (...args) => logs.push(args.join(' '));
  let resultado;
  try {
    resultado = await resumirBuffer(doc, {
      gerarResumo: async () => { throw new Error('nao devia gastar token com simbolo'); }
    });
  } finally {
    console.log = logOriginal;
  }
  assert.strictEqual(resultado.ok, false);
  assert.strictEqual(resultado.motivo, 'pdf_fonte_codificada');
  assert.match(resultado.aviso, /fonte codificada/);
  assert.match(mensagemFalhaLeitura('pdf_fonte_codificada'), /outra versao/);
  assert.ok(logs.some((l) => l.includes('[RESUMO]') && l.includes('modo=ilegivel') &&
    l.includes('paginas=1') && /charsIlegiveis=\d+/.test(l)), logs.join('\n'));
  assert.ok(!logs.join('\n').includes('�'), logs.join('\n'));
});

test('legibilidade: portugues pontua alto, simbolo pontua baixo; PDF normal segue legivel', () => {
  assert.ok(pontuarLegibilidade(TEXTO_BOM).score > 0.85);
  assert.ok(pontuarLegibilidade('�'.repeat(60)).score < 0.2);
  const doc = pdf([objeto(1, '', 'BT /F1 12 Tf 72 720 Td (' + TEXTO_BOM + ') Tj ET')]);
  const detalhe = extrairPdfDetalhado(doc);
  assert.strictEqual(detalhe.modo, 'legivel');
  assert.strictEqual(detalhe.charsIlegiveis, 0);
  assert.ok(detalhe.texto.includes('funcionalidade'));
});
