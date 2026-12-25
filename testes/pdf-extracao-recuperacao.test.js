// Recuperacao deterministica de extracao de PDF (item da Lu
// 2026-12-25, PDF parcial com linhas puladas): ObjStm, filtros de
// stream, ActualText/Artifact, kerning TJ, Td/Tm, ligatura,
// MacRoman, Symbol, CMap cidchar, linha mista salva e cmap da
// TrueType embutida. Nada de OCR/modelo: sem mapa, segue simbolo
// pulado e contado. Fixtures sinteticas, nenhum documento real.
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('zlib');

const { extrairTextoPdf, extrairPdfDetalhado } = require('../servicos/leitura-link');

function objeto(num, dicionario, streamBruto) {
  if (streamBruto === undefined) {
    return Buffer.from(num + ' 0 obj\n' + dicionario + '\nendobj\n', 'latin1');
  }
  const dados = Buffer.isBuffer(streamBruto) ? streamBruto : Buffer.from(streamBruto, 'latin1');
  return Buffer.concat([
    Buffer.from(num + ' 0 obj\n' + dicionario + '\nstream\n', 'latin1'),
    dados,
    Buffer.from('\nendstream\nendobj\n', 'latin1')
  ]);
}
function objetoFlate(num, dicionario, streamTexto) {
  const stream = zlib.deflateSync(Buffer.from(streamTexto, 'latin1'));
  return objeto(num, dicionario + '<</Length ' + stream.length + '/Filter/FlateDecode>>', stream);
}
function pdf(objetos) {
  return Buffer.concat([Buffer.from('%PDF-1.5\n', 'latin1'), ...objetos, Buffer.from('%%EOF', 'latin1')]);
}
function cmapDe(palavra) {
  const linhas = [...palavra].map((ch, i) =>
    '<' + (i + 1).toString(16).padStart(4, '0') + '> <' + ch.charCodeAt(0).toString(16).padStart(4, '0') + '>');
  return '1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n' +
    linhas.length + ' beginbfchar\n' + linhas.join('\n') + '\nendbfchar\nendcmap';
}
const BOM = 'A avaliacao da funcionalidade considera os direitos das pessoas. ';

test('ObjStm: dicionario de fonte comprimido nao fica invisivel', () => {
  const fonte = '<</Type/Font/Subtype/Type0/BaseFont/AAAAAA+Fonte/Encoding/Identity-H/ToUnicode 4 0 R>>';
  const pagina = '<</Type/Page/Resources<</Font<</F1 2 0 R>>>>>>';
  const cabecalho = '2 0 6 ' + fonte.length + ' ';
  const objStm = cabecalho + fonte + pagina;
  const doc = pdf([
    objetoFlate(1, '', 'BT /F1 12 Tf 72 720 Td <0001000200030004> Tj ET'),
    objetoFlate(9, '<</Type/ObjStm/N 2/First ' + cabecalho.length + '>>', objStm),
    objetoFlate(4, '', cmapDe('casa'))
  ]);
  assert.ok(extrairTextoPdf(doc).includes('casa'));
});

function ascii85(dados) {
  let saida = '<~';
  for (let i = 0; i < dados.length; i += 4) {
    const grupo = dados.slice(i, i + 4);
    if (grupo.length === 4 && grupo.every((b) => b === 0)) { saida += 'z'; continue; }
    let valor = 0;
    for (let j = 0; j < 4; j++) valor = valor * 256 + (grupo[j] || 0);
    const chars = [];
    for (let j = 0; j < 5; j++) { chars.unshift(String.fromCharCode(33 + (valor % 85))); valor = Math.floor(valor / 85); }
    saida += chars.slice(0, grupo.length + 1).join('');
  }
  return saida + '~>';
}
function lzwLiterais(dados) {
  const codigos = [256, ...dados, 257];
  let bits = '';
  for (const c of codigos) bits += c.toString(2).padStart(9, '0');
  while (bits.length % 8) bits += '0';
  const bytes = [];
  for (let i = 0; i < bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

test('filtros em cadeia: ASCII85+Flate, ASCIIHex, RunLength, LZW, predictor', () => {
  const conteudo = 'BT /F1 12 Tf 72 720 Td (' + BOM.repeat(3) + ') Tj ET';
  const flate = zlib.deflateSync(Buffer.from(conteudo, 'latin1'));
  const casos = [
    objeto(1, '<</Filter[/ASCII85Decode/FlateDecode]>>', ascii85(flate)),
    objeto(1, '<</Filter/ASCIIHexDecode>>', Buffer.from(conteudo, 'latin1').toString('hex') + '>'),
    objeto(1, '<</Filter/RunLengthDecode>>',
      Buffer.concat([Buffer.from([conteudo.length - 1]), Buffer.from(conteudo, 'latin1'), Buffer.from([128])])),
    objeto(1, '<</Filter/LZWDecode>>', lzwLiterais(Buffer.from(conteudo, 'latin1'))),
    objeto(1, '<</Filter/FlateDecode/DecodeParms<</Predictor 12/Columns ' + conteudo.length + '>>>>',
      zlib.deflateSync(Buffer.concat([Buffer.from([0]), Buffer.from(conteudo, 'latin1')])))
  ];
  for (const caso of casos) {
    assert.ok(extrairTextoPdf(pdf([caso])).includes('funcionalidade'));
  }
});

test('ActualText substitui glifo, Artifact nao entra, Properties resolve', () => {
  const conteudo =
    '/Artifact BMC BT /F1 12 Tf (Pagina 12 cabecalho repetido) Tj ET EMC\n' +
    'BT /F1 12 Tf /Span <</ActualText (avaliacao biopsicossocial)>> BDC ' +
    '<01020304> Tj EMC 0 -20 Td (' + BOM.repeat(3) + ') Tj ET\n' +
    'BT /F1 12 Tf /Span /P1 BDC <05060708> Tj EMC ET';
  const doc = pdf([
    objetoFlate(1, '', conteudo),
    objeto(6, '<</Type/Page/Resources<</Properties<</P1<</ActualText (texto declarado)>> >> >> >>')
  ]);
  const texto = extrairTextoPdf(doc);
  assert.ok(texto.includes('avaliacao biopsicossocial'), texto);
  assert.ok(texto.includes('texto declarado'), texto);
  assert.ok(!texto.includes('cabecalho repetido'), texto);
});

test('kerning TJ e posicionamento Td/Tm nao quebram nem grudam palavra', () => {
  const conteudo =
    'BT /F1 12 Tf 72 720 Td [(ava) -60 (liacao) -320 (da) -320 (funcionalidade)] TJ ET\n' +
    'BT /F1 12 Tf 72 700 Td (primeira) Tj 30 0 Td (linha) Tj 0 -20 Td (segunda linha do texto) Tj ET\n' +
    'BT /F1 12 Tf 1 0 0 1 72 660 Tm (terceira) Tj 1 0 0 1 150 660 Tm (parte) Tj ' +
    '1 0 0 1 72 640 Tm (quarta linha completa aqui) Tj ET';
  const texto = extrairTextoPdf(pdf([objetoFlate(1, '', conteudo)]));
  assert.ok(texto.includes('avaliacao da funcionalidade'), texto);
  assert.ok(texto.includes('primeira linha'), texto);
  assert.ok(texto.includes('segunda linha do texto'), texto);
  assert.ok(texto.includes('terceira parte'), texto);
  assert.ok(texto.includes('quarta linha completa aqui'), texto);
});

test('ligatura vira letras, MacRoman e Symbol decodificam', () => {
  const doc = pdf([
    objetoFlate(1, '',
      'BT /F1 12 Tf 72 720 Td (a \\001gura \\001cou pronta para avaliacao completa) Tj ET\n' +
      'BT /F2 12 Tf 72 700 Td (caf\\216 com leite e pao de queijo mineiro) Tj ET\n' +
      'BT /F3 12 Tf 72 680 Td (abg) Tj ET'),
    objeto(8, '<</Type/Font/Subtype/Type1/BaseFont/FonteLig/Encoding<</Type/Encoding/Differences[1/uniFB01/uniFB02]>>>>'),
    objeto(2, '<</Type/Font/Subtype/Type1/BaseFont/FonteMac/Encoding/MacRomanEncoding>>'),
    objeto(3, '<</Type/Font/Subtype/Type1/BaseFont/Symbol>>'),
    objeto(6, '<</Type/Page/Resources<</Font<</F1 8 0 R/F2 2 0 R/F3 3 0 R>>>>>>')
  ]);
  const texto = extrairTextoPdf(doc);
  assert.ok(texto.includes('a figura ficou pronta'), texto);
  assert.ok(texto.includes('café com leite'), texto);
  assert.ok(texto.includes('αβγ'), texto);
});

test('CMap cidchar, codigo 1 byte x 2 bytes e .notdef sem mapa', () => {
  const cmap = '2 begincodespacerange\n<00> <FF>\n<0000> <FFFF>\nendcodespacerange\n' +
    '3 begincidchar\n<41> <0058>\n<0041> <0059>\n<0042> <0000>\nendcidchar\nendcmap';
  const doc = pdf([
    objetoFlate(1, '', 'BT /F1 12 Tf 72 720 Td <41> Tj ( ) Tj <0041> Tj ( ) Tj <0042> Tj ET'),
    objeto(2, '<</Type/Font/Subtype/Type0/BaseFont/AAAAAA+Fonte/Encoding/Identity-H/ToUnicode 4 0 R>>'),
    objetoFlate(4, '', cmap),
    objeto(6, '<</Type/Page/Resources<</Font<</F1 2 0 R>>>>>>')
  ]);
  const detalhe = extrairPdfDetalhado(doc);
  assert.ok(detalhe.texto.includes('X Y'), detalhe.texto);
  assert.ok(!detalhe.texto.includes('�'), detalhe.texto);
  assert.ok(detalhe.charsIlegiveis >= 1);
});

test('linha mista salva trecho legivel e hifen de quebra junta palavra', () => {
  const conteudo = 'BT /F1 12 Tf 72 720 Td (' + BOM.repeat(2) + ') Tj <0102030405060708090a0b0c> Tj ET\n' +
    'BT /F1 12 Tf 72 680 Td (A avalia-) Tj 0 -20 Td (cao continuou no estudo de campo) Tj ET';
  const doc = pdf([
    objetoFlate(1, '', conteudo),
    objeto(3, '<</Type/Font/Subtype/Type0/BaseFont/CCCCCC+SemMapa/Encoding/Identity-H>>'),
    objeto(6, '<</Type/Page/Resources<</Font<</F1 3 0 R>>>>>>')
  ]);
  const detalhe = extrairPdfDetalhado(doc);
  assert.ok(detalhe.texto.includes('funcionalidade'), detalhe.texto);
  assert.ok(detalhe.texto.includes('A avaliacao continuou'), detalhe.texto);
  assert.ok(detalhe.charsIlegiveis > 0);
});

// TTF minima: so a tabela cmap formato 4 (unicode -> GID por delta).
function ttfComCmap(pares) {
  const segmentos = [...pares].sort((a, b) => a[0] - b[0]);
  const segCount = segmentos.length + 1;
  const sub = Buffer.alloc(16 + segCount * 8);
  sub.writeUInt16BE(4, 0);
  sub.writeUInt16BE(sub.length, 2);
  sub.writeUInt16BE(segCount * 2, 6);
  const fimOff = 14, iniOff = fimOff + 2 * segCount + 2;
  const deltaOff = iniOff + 2 * segCount, rangeOff = deltaOff + 2 * segCount;
  segmentos.forEach(([unicode, gid], i) => {
    sub.writeUInt16BE(unicode, fimOff + 2 * i);
    sub.writeUInt16BE(unicode, iniOff + 2 * i);
    sub.writeInt16BE(gid - unicode, deltaOff + 2 * i);
    sub.writeUInt16BE(0, rangeOff + 2 * i);
  });
  const ultimo = segCount - 1;
  sub.writeUInt16BE(0xFFFF, fimOff + 2 * ultimo);
  sub.writeUInt16BE(0xFFFF, iniOff + 2 * ultimo);
  sub.writeInt16BE(1, deltaOff + 2 * ultimo);
  const cmap = Buffer.alloc(12 + sub.length);
  cmap.writeUInt16BE(0, 0); cmap.writeUInt16BE(1, 2);
  cmap.writeUInt16BE(3, 4); cmap.writeUInt16BE(1, 6);
  cmap.writeUInt32BE(12, 8);
  sub.copy(cmap, 12);
  const cabecalho = Buffer.alloc(12 + 16);
  cabecalho.writeUInt32BE(0x00010000, 0);
  cabecalho.writeUInt16BE(1, 4);
  cabecalho.write('cmap', 12, 'latin1');
  cabecalho.writeUInt32BE(cabecalho.length, 20);
  cabecalho.writeUInt32BE(cmap.length, 24);
  return Buffer.concat([cabecalho, cmap]);
}

test('sem ToUnicode: cmap da TrueType embutida recupera via CIDToGIDMap', () => {
  // GIDs: c=10, a=11, s=12. CIDToGIDMap permuta: CID 1->12(s),
  // 2->11(a), 3->10(c), 4->11(a) => "saca" nao, conteudo pede
  // <0003 0002 0001 0002> = c a s a.
  const ttf = ttfComCmap([[0x63, 10], [0x61, 11], [0x73, 12]]);
  const cidGid = Buffer.from([0, 0, 0, 12, 0, 11, 0, 10]);
  const doc = pdf([
    objetoFlate(1, '', 'BT /F1 12 Tf 72 720 Td <0003000200010002> Tj ET'),
    objeto(2, '<</Type/Font/Subtype/Type0/BaseFont/AAAAAA+Fonte/Encoding/Identity-H/DescendantFonts[3 0 R]>>'),
    objeto(3, '<</Type/Font/Subtype/CIDFontType2/BaseFont/AAAAAA+Fonte/FontDescriptor 4 0 R/CIDToGIDMap 5 0 R>>'),
    objeto(4, '<</Type/FontDescriptor/FontName/AAAAAA+Fonte/FontFile2 6 0 R>>'),
    objeto(5, '<</Length ' + cidGid.length + '>>', cidGid),
    objeto(6, '<</Length ' + ttf.length + '>>', ttf),
    objeto(7, '<</Type/Page/Resources<</Font<</F1 2 0 R>>>>>>')
  ]);
  assert.ok(extrairTextoPdf(doc).includes('casa'));
});
