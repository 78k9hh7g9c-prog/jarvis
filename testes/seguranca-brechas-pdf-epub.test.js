// Regressao itens 2 e 3 da varredura de brechas: PDF-bomba e
// EPUB-bomba. Bombas sinteticas pequenas via tetos injetaveis
// (opcoes de extrairPdfDetalhado/decodificarStreamPdf/extrairEpub),
// sem fixture binaria e sem alocar gigabytes no teste.
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('zlib');
const {
  extrairPdfDetalhado, decodificarStreamPdf
} = require('../servicos/pdf-texto');
const { extrairEpub, nomeSeguro } = require('../servicos/epub-texto');

// ---------- helpers PDF ----------

function objetoPdf(num, dicionario, stream) {
  const cab = Buffer.from(num + ' 0 obj\n<<' + dicionario + '>>', 'latin1');
  if (!stream) return Buffer.concat([cab, Buffer.from('\nendobj\n', 'latin1')]);
  return Buffer.concat([
    cab,
    Buffer.from('stream\n', 'latin1'),
    stream,
    Buffer.from('\nendstream\nendobj\n', 'latin1')
  ]);
}
function objetoFlate(num, dicionario, conteudo) {
  const stream = zlib.deflateSync(Buffer.from(conteudo, 'latin1'));
  return objetoPdf(num, dicionario + '/Length ' + stream.length + '/Filter/FlateDecode', stream);
}
function montarPdf(objetos) {
  return Buffer.concat([
    Buffer.from('%PDF-1.4\n', 'latin1'), ...objetos,
    Buffer.from('%%EOF', 'latin1')
  ]);
}
// Livro legitimo em miniatura: arvore /Pages -> /Page -> /Contents.
function pdfComPaginas(nPaginas, objetosExtras = []) {
  const objetos = [...objetosExtras];
  const kids = [];
  for (let i = 1; i <= nPaginas; i++) {
    const numPagina = 10 + i * 2;
    const numConteudo = numPagina + 1;
    kids.push(numPagina + ' 0 R');
    const frase = 'Pagina ' + i + ' do livro com texto legivel para leitura ' +
      'em audio e resumo do capitulo inteiro sem cortar no meio.';
    objetos.push(objetoPdf(numPagina,
      '/Type/Page/Parent 2 0 R/Contents ' + numConteudo + ' 0 R'));
    objetos.push(objetoFlate(numConteudo, '',
      'BT /F1 12 Tf 72 720 Td (' + frase + ') Tj ET'));
  }
  objetos.unshift(
    objetoPdf(1, '/Type/Catalog/Pages 2 0 R'),
    objetoPdf(2, '/Type/Pages/Kids[' + kids.join(' ') + ']/Count ' + nPaginas)
  );
  return montarPdf(objetos);
}
function ascii85(dados) {
  let saida = '';
  for (let i = 0; i < dados.length; i += 4) {
    const pedaco = dados.slice(i, i + 4);
    let valor = 0;
    for (let j = 0; j < 4; j++) valor = valor * 256 + (pedaco[j] || 0);
    const chars = [];
    for (let j = 0; j < 5; j++) { chars.unshift(String.fromCharCode((valor % 85) + 33)); valor = Math.floor(valor / 85); }
    saida += chars.join('').slice(0, pedaco.length + 1);
  }
  return Buffer.from(saida, 'latin1');
}
function bytesPseudoAleatorios(n) {
  // Incompressivel o bastante pra etapa intermediaria ficar grande.
  const saida = Buffer.alloc(n);
  let s = 0x12345678;
  for (let i = 0; i < n; i++) {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    saida[i] = (s >>> 24) & 0xff;
  }
  return saida;
}

// ---------- item 2: PDF-bomba ----------

test('pdf-bomba: Flate gigante solto nao estoura e as paginas leem', () => {
  const bomba = objetoFlate(9999, '', 'A'.repeat(5 * 1024 * 1024));
  const doc = pdfComPaginas(362, [bomba]);
  const detalhe = extrairPdfDetalhado(doc, { maxSaidaEtapa: 64 * 1024 });
  assert.strictEqual(detalhe.paginasTexto.length, 362);
  assert.ok(detalhe.texto.includes('Pagina 1 do livro'), detalhe.texto.slice(0, 120));
  assert.ok(detalhe.paginasTexto[361].texto.includes('Pagina 362 do livro'));
  assert.ok(!detalhe.texto.includes('AAAA'));
});

test('pdf-bomba: teto de saida vale durante o inflate, legitimo passa', () => {
  const bomba = zlib.deflateSync(Buffer.alloc(2 * 1024 * 1024, 65));
  assert.strictEqual(
    decodificarStreamPdf('/Filter/FlateDecode', bomba, { maxSaidaEtapa: 65536 }), null);
  const legitimo = zlib.deflateSync(Buffer.from('conteudo de pagina comum', 'latin1'));
  assert.strictEqual(
    decodificarStreamPdf('/Filter/FlateDecode', legitimo, { maxSaidaEtapa: 65536 }).toString(),
    'conteudo de pagina comum');
  // Sem filtro declarado tambem nao infla sem teto.
  assert.strictEqual(decodificarStreamPdf('', bomba, { maxSaidaEtapa: 65536 }), null);
  // Stream cru gigante sem filtro nao e retido.
  assert.strictEqual(
    decodificarStreamPdf('', Buffer.alloc(200000, 65), { maxStreamTexto: 65536 }), null);
});

test('pdf-bomba: filtros encadeados tem teto total da cadeia', () => {
  const original = bytesPseudoAleatorios(60000);
  const encadeado = ascii85(zlib.deflateSync(original));
  const dic = '/Filter[/ASCII85Decode/FlateDecode]';
  // Cada etapa sozinha cabe em 80KB (intermediaria ~75KB, final
  // 60KB), mas a soma produzida passa do teto total de 100KB.
  assert.strictEqual(decodificarStreamPdf(dic, encadeado,
    { maxSaidaEtapa: 80000, maxTotalCadeia: 100000 }), null);
  const ok = decodificarStreamPdf(dic, encadeado,
    { maxSaidaEtapa: 80000, maxTotalCadeia: 200000 });
  assert.ok(ok && ok.equals(original));
  // Flate dentro de Flate expandindo na segunda etapa: solto.
  const duplo = zlib.deflateSync(zlib.deflateSync(Buffer.alloc(500000, 66)));
  assert.strictEqual(decodificarStreamPdf('/Filter[/FlateDecode/FlateDecode]', duplo,
    { maxSaidaEtapa: 65536 }), null);
  // Cadeia absurda de filtros nem comeca.
  const muitos = '/Filter[' + '/FlateDecode'.repeat(20) + ']';
  assert.strictEqual(decodificarStreamPdf(muitos, duplo), null);
});

test('pdf-bomba: RunLength, ASCII85, ASCIIHex e LZW com contador', () => {
  const rlBomba = Buffer.alloc(2000);
  for (let i = 0; i < 1000; i++) { rlBomba[i * 2] = 129; rlBomba[i * 2 + 1] = 65; }
  assert.strictEqual(decodificarStreamPdf('/Filter/RunLengthDecode', rlBomba,
    { maxSaidaEtapa: 10000 }), null);
  assert.strictEqual(decodificarStreamPdf('/Filter/RunLengthDecode',
    Buffer.from([129, 65]), { maxSaidaEtapa: 10000 }).length, 128);

  assert.strictEqual(decodificarStreamPdf('/Filter/ASCII85Decode',
    Buffer.from('z'.repeat(10000), 'latin1'), { maxSaidaEtapa: 10000 }), null);

  const hexBomba = Buffer.from(Buffer.alloc(20000, 67).toString('hex') + '>', 'latin1');
  assert.strictEqual(decodificarStreamPdf('/Filter/ASCIIHexDecode', hexBomba,
    { maxSaidaEtapa: 10000 }), null);
  assert.strictEqual(decodificarStreamPdf('/Filter/ASCIIHexDecode',
    Buffer.from('4f6c61>', 'latin1'), { maxSaidaEtapa: 10000 }).toString(), 'Ola');

  // LZW: codigos 258..420 referenciam a entrada anterior e a saida
  // cresce quadraticamente (~13,5KB de poucos codigos de 9 bits).
  const codigos = [256, 65];
  for (let c = 258; c <= 420; c++) codigos.push(c);
  codigos.push(257);
  let bits = '';
  for (const c of codigos) bits += c.toString(2).padStart(9, '0');
  while (bits.length % 8) bits += '0';
  const lzwBomba = Buffer.alloc(bits.length / 8);
  for (let i = 0; i < lzwBomba.length; i++) {
    lzwBomba[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
  }
  assert.strictEqual(decodificarStreamPdf('/Filter/LZWDecode', lzwBomba,
    { maxSaidaEtapa: 10000 }), null);
});

test('pdf-bomba: predictor com /Columns absurdo nao aloca a linha', () => {
  const dados = zlib.deflateSync(Buffer.from([0, 65, 66, 67]));
  assert.strictEqual(decodificarStreamPdf(
    '/Filter/FlateDecode/DecodeParms<</Predictor 12/Columns 999999999>>', dados), null);
  const legitimo = zlib.deflateSync(Buffer.concat([Buffer.from([0]), Buffer.from('Ola')]));
  assert.strictEqual(decodificarStreamPdf(
    '/Filter/FlateDecode/DecodeParms<</Predictor 12/Columns 3>>', legitimo).toString(), 'Ola');
});

test('pdf-bomba: teto total retido solta stream tardio, nao o livro', () => {
  const detalhe = extrairPdfDetalhado(pdfComPaginas(10), { maxTotalStreams: 400 });
  assert.strictEqual(detalhe.paginasTexto.length, 10);
  assert.ok(detalhe.texto.includes('Pagina 1 do livro'));
  assert.ok(!detalhe.texto.includes('Pagina 10 do livro'));
  assert.strictEqual(detalhe.paginasTexto[9].texto, '');
});

test('pdf legitimo grande: stream comum ate 8MB e ObjStm ate 16MB', () => {
  const noveMb = zlib.deflateSync(Buffer.alloc(9 * 1024 * 1024, 68));
  assert.strictEqual(decodificarStreamPdf('/Filter/FlateDecode', noveMb), null,
    'stream comum acima de 8MB continua solto, como antes');
  const objStm = decodificarStreamPdf('/Type/ObjStm/Filter/FlateDecode', noveMb);
  assert.ok(objStm && objStm.length === 9 * 1024 * 1024);
  const umMb = zlib.deflateSync(Buffer.from('texto de pagina '.repeat(70000), 'latin1'));
  const saida = decodificarStreamPdf('/Filter/FlateDecode', umMb);
  assert.ok(saida && saida.length > 1000000);
});

// ---------- helpers EPUB ----------

const TABELA_CRC = (() => {
  const tabela = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tabela[n] = c >>> 0;
  }
  return tabela;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = TABELA_CRC[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function montarZip(entradas) {
  const locais = [];
  const centrais = [];
  let offset = 0;
  for (const entrada of entradas) {
    const nome = Buffer.from(entrada.nome, 'utf8');
    const dados = Buffer.isBuffer(entrada.dados) ? entrada.dados : Buffer.from(entrada.dados, 'utf8');
    const metodo = entrada.metodo || 0;
    const comprimido = metodo === 8 ? zlib.deflateRawSync(dados) : dados;
    const crc = crc32(dados);
    const tamanho = entrada.tamanhoDeclarado === undefined ? dados.length : entrada.tamanhoDeclarado;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(metodo, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comprimido.length, 18);
    local.writeUInt32LE(tamanho, 22);
    local.writeUInt16LE(nome.length, 26);
    locais.push(local, nome, comprimido);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(metodo, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(comprimido.length, 20);
    central.writeUInt32LE(tamanho, 24);
    central.writeUInt16LE(nome.length, 28);
    central.writeUInt32LE(offset, 42);
    centrais.push(central, nome);
    offset += local.length + nome.length + comprimido.length;
  }
  const diretorio = Buffer.concat(centrais);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0);
  fim.writeUInt16LE(entradas.length, 8);
  fim.writeUInt16LE(entradas.length, 10);
  fim.writeUInt32LE(diretorio.length, 12);
  fim.writeUInt32LE(offset, 16);
  return Buffer.concat([...locais, diretorio, fim]);
}

function capituloXhtml(titulo, texto) {
  return '<html><body><h1>' + titulo + '</h1><p>' + texto + '</p></body></html>';
}
// capitulos: [{id, href, titulo, dados, metodo?, tamanhoDeclarado?}]
function montarEpub({ capitulos, spineIds, manifestoExtra = '', entradasExtras = [] }) {
  const itens = capitulos.map((c) =>
    '<item id="' + c.id + '" href="' + c.href + '" media-type="application/xhtml+xml"/>').join('');
  const spine = (spineIds || capitulos.map((c) => c.id))
    .map((id) => '<itemref idref="' + id + '"/>').join('');
  const nav = capitulos.map((c) =>
    '<li><a href="' + c.href + '">' + c.titulo + '</a></li>').join('');
  return montarZip([
    { nome: 'mimetype', dados: 'application/epub+zip' },
    {
      nome: 'META-INF/container.xml',
      dados: '<?xml version="1.0"?><container><rootfiles>' +
        '<rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>' +
        '</rootfiles></container>'
    },
    {
      nome: 'OEBPS/content.opf', metodo: 8,
      dados: '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0">' +
        '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">' +
        '<dc:title>Livro Teste</dc:title><dc:creator>Autora Teste</dc:creator></metadata>' +
        '<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' +
        itens + manifestoExtra + '</manifest><spine>' + spine + '</spine></package>'
    },
    {
      nome: 'OEBPS/nav.xhtml',
      dados: '<html><body><nav epub:type="toc"><ol>' + nav + '</ol></nav></body></html>'
    },
    ...capitulos.map((c) => ({
      nome: 'OEBPS/' + c.href.replace(/^\.\//, ''),
      dados: c.dados, metodo: c.metodo || 0, tamanhoDeclarado: c.tamanhoDeclarado
    })),
    ...entradasExtras
  ]);
}
const FRASE = 'A menina acordou cedo e ouviu o sino da igreja ao longe na casa da avo. ';

// ---------- item 3: EPUB-bomba ----------

test('epub legitimo continua lendo com tetos padrao e injetados', () => {
  const buf = montarEpub({
    capitulos: [
      { id: 'cap1', href: 'cap1.xhtml', titulo: 'O sino', dados: capituloXhtml('O sino', FRASE.repeat(6)), metodo: 8 },
      { id: 'cap2', href: 'cap2.xhtml', titulo: 'O rio', dados: capituloXhtml('O rio', 'O barco esperava no rio com a rede cheia de peixes. '.repeat(6)), metodo: 8 }
    ]
  });
  for (const opcoes of [undefined, { maxTotalDescomprimido: 1024 * 1024 }]) {
    const epub = extrairEpub(buf, opcoes);
    assert.strictEqual(epub.ok, true, JSON.stringify(epub));
    assert.ok(epub.texto.includes('menina acordou'));
    assert.ok(epub.texto.includes('barco esperava'));
  }
});

test('epub-bomba: declarado mentindo pra baixo, teto vale pelo real', () => {
  const buf = montarEpub({
    capitulos: [{
      id: 'cap1', href: 'cap1.xhtml', titulo: 'Bomba', metodo: 8,
      tamanhoDeclarado: 100, // real: ~480KB descomprimidos
      dados: capituloXhtml('Bomba', 'palavra '.repeat(60000))
    }]
  });
  const epub = extrairEpub(buf, { maxTotalDescomprimido: 50000 });
  assert.strictEqual(epub.ok, false);
  assert.strictEqual(epub.motivo, 'arquivo_grande_demais');
});

test('epub-bomba: store tambem conta o tamanho real gravado', () => {
  const buf = montarEpub({
    capitulos: [{
      id: 'cap1', href: 'cap1.xhtml', titulo: 'Bomba', metodo: 0,
      tamanhoDeclarado: 100, // real gravado: ~200KB
      dados: capituloXhtml('Bomba', 'palavra '.repeat(25000))
    }]
  });
  const epub = extrairEpub(buf, { maxTotalDescomprimido: 50000 });
  assert.strictEqual(epub.ok, false);
  assert.strictEqual(epub.motivo, 'arquivo_grande_demais');
});

test('epub-bomba: soma real de capitulos distintos estoura o total', () => {
  const capitulos = [];
  for (let i = 1; i <= 5; i++) {
    capitulos.push({
      id: 'cap' + i, href: 'cap' + i + '.xhtml', titulo: 'Capitulo ' + i,
      metodo: 8, tamanhoDeclarado: 100, // real: ~40KB cada
      dados: capituloXhtml('Capitulo ' + i, 'palavra '.repeat(5000))
    });
  }
  const epub = extrairEpub(montarEpub({ capitulos }),
    { maxTotalDescomprimido: 120000 });
  assert.strictEqual(epub.ok, false);
  assert.strictEqual(epub.motivo, 'arquivo_grande_demais');
});

test('epub-bomba: entrada sozinha acima do teto pula, resto do livro le', () => {
  const buf = montarEpub({
    capitulos: [
      {
        id: 'cap1', href: 'cap1.xhtml', titulo: 'Bomba', metodo: 8,
        tamanhoDeclarado: 100,
        dados: capituloXhtml('Bomba', 'explosao '.repeat(60000))
      },
      {
        id: 'cap2', href: 'cap2.xhtml', titulo: 'O sino', metodo: 8,
        dados: capituloXhtml('O sino', FRASE.repeat(6))
      }
    ]
  });
  const epub = extrairEpub(buf, { maxEntradaDescomprimida: 65536 });
  assert.strictEqual(epub.ok, true, JSON.stringify(epub));
  assert.ok(epub.texto.includes('menina acordou'));
  assert.ok(!epub.texto.includes('explosao'));
});

test('epub-bomba: capitulo repetido milhares de vezes no spine entra uma vez', () => {
  const buf = montarEpub({
    capitulos: [{
      id: 'cap1', href: 'cap1.xhtml', titulo: 'O sino', metodo: 8,
      dados: capituloXhtml('O sino', FRASE.repeat(6))
    }],
    manifestoExtra: '<item id="cap1alias" href="./cap1.xhtml" media-type="application/xhtml+xml"/>',
    spineIds: [...Array(5000).fill('cap1'), 'cap1alias']
  });
  const epub = extrairEpub(buf);
  assert.strictEqual(epub.ok, true, JSON.stringify(epub));
  assert.strictEqual(epub.capitulos.length, 1);
  assert.strictEqual(epub.texto.split('menina acordou').length - 1, 6,
    'texto do capitulo aparece uma vez so, nao 5001');
});

test('epub-bomba: zip-slip continua barrado', () => {
  assert.strictEqual(nomeSeguro('../fora.xhtml'), false);
  assert.strictEqual(nomeSeguro('/absoluto.xhtml'), false);
  assert.strictEqual(nomeSeguro('OEBPS/../../fora.xhtml'), false);
  assert.strictEqual(nomeSeguro('OEBPS/cap1.xhtml'), true);
  for (const nome of ['../fora.xhtml', '/absoluto.xhtml']) {
    const buf = montarEpub({
      capitulos: [{
        id: 'cap1', href: 'cap1.xhtml', titulo: 'O sino', metodo: 8,
        dados: capituloXhtml('O sino', FRASE.repeat(6))
      }],
      entradasExtras: [{ nome, dados: '<html><body>fora</body></html>' }]
    });
    const epub = extrairEpub(buf);
    assert.strictEqual(epub.ok, false, nome);
    assert.strictEqual(epub.motivo, 'epub_invalido', nome);
  }
});
