// EPUB: extracao (spine/sumario/capitulos), leitura em audio por
// capitulo, resumo de capitulo, DRM e zip malicioso. EPUB sintetico
// montado aqui (ZIP store/deflate), sem fixture binaria no repo.
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('zlib');
const { extrairEpub } = require('../servicos/epub-texto');
const { interpretarConteudo, mensagemFalhaLeitura } = require('../servicos/leitura-link');
const leituraAudio = require('../servicos/leitura-audio');
const { resumirBuffer } = require('../servicos/resumo-estudo');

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

// ZIP minimo: entradas [{nome, dados, metodo?, flags?, tamanhoDeclarado?}]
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
    local.writeUInt16LE(entrada.flags || 0, 6);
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
    central.writeUInt16LE(entrada.flags || 0, 8);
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

const TEXTO_CAP1 = 'A menina acordou cedo na casa da avo e ouviu o sino da igreja ao longe. '.repeat(6);
const TEXTO_CAP2 = 'No rio, o barco de madeira esperava com a rede cheia de peixes prateados. '.repeat(6);

function epubSintetico(opcoes = {}) {
  const entradas = [
    { nome: 'mimetype', dados: 'application/epub+zip' },
    {
      nome: 'META-INF/container.xml',
      dados: '<?xml version="1.0"?><container><rootfiles>' +
        '<rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>' +
        '</rootfiles></container>'
    }
  ];
  if (opcoes.drm) {
    entradas.push({
      nome: 'META-INF/encryption.xml',
      dados: '<encryption><EncryptedData><EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/></EncryptedData></encryption>'
    });
  }
  entradas.push(
    {
      nome: 'OEBPS/content.opf', metodo: 8,
      dados: `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:title>O Rio da Avo</dc:title><dc:creator>Luares Teste</dc:creator>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="capa" href="capa.xhtml" media-type="application/xhtml+xml"/>
<item id="cap1" href="cap1.xhtml" media-type="application/xhtml+xml"/>
<item id="cap2" href="cap2.xhtml" media-type="application/xhtml+xml"/>
</manifest>
<spine><itemref idref="capa"/><itemref idref="cap1"/><itemref idref="cap2"/></spine>
</package>`
    },
    {
      nome: 'OEBPS/nav.xhtml',
      dados: '<html><body><nav epub:type="toc"><ol>' +
        '<li><a href="capa.xhtml">Capa</a></li>' +
        '<li><a href="cap1.xhtml">O sino da manha</a></li>' +
        '<li><a href="cap2.xhtml">Capítulo 2 - O barco</a></li>' +
        '</ol></nav></body></html>'
    },
    { nome: 'OEBPS/capa.xhtml', dados: '<html><body><h1>Capa</h1><p>O Rio da Avo, de Luares Teste, edicao do clube.</p></body></html>' },
    {
      nome: 'OEBPS/cap1.xhtml', metodo: 8,
      dados: '<html><head><title>cap1</title></head><body><h1>O sino da manha</h1><p>' +
        TEXTO_CAP1 + '</p></body></html>'
    },
    {
      nome: 'OEBPS/cap2.xhtml', metodo: 8,
      dados: '<html><body><h1>Capítulo 2 - O barco</h1><p>' + TEXTO_CAP2 + '</p></body></html>'
    }
  );
  return montarZip(entradas);
}

test('epub: extrai capitulos pelo sumario, capa nao vira capitulo 1', () => {
  const epub = extrairEpub(epubSintetico());
  assert.strictEqual(epub.ok, true, JSON.stringify(epub));
  assert.strictEqual(epub.titulo, 'O Rio da Avo');
  assert.deepStrictEqual(epub.capitulos.map((c) => c.numero), [1, 2]);
  assert.ok(epub.texto.includes('Capítulo 1 - O sino da manha'), epub.texto.slice(0, 200));
  assert.ok(epub.texto.includes('Capítulo 2 - O barco'));
  assert.ok(epub.texto.includes('menina acordou cedo'));
  assert.ok(epub.outline.length >= 2);
});

test('epub: interpretarConteudo reconhece mimetype e nome .epub', () => {
  const buf = epubSintetico();
  const porMime = interpretarConteudo(buf, 'application/epub+zip', 'livro.epub');
  assert.strictEqual(porMime.ok, true);
  assert.strictEqual(porMime.tipo, 'epub');
  const porNome = interpretarConteudo(buf, 'application/octet-stream', 'livro.epub');
  assert.strictEqual(porNome.tipo, 'epub');
  assert.strictEqual(porNome.ok, true);
});

test('epub: livro pra leitura em audio, capitulo um localizado', () => {
  const livro = leituraAudio.extrairLivro(epubSintetico(), {
    mimetype: 'application/epub+zip', nomeArquivo: 'rio.epub'
  });
  assert.strictEqual(livro.ok, true, JSON.stringify(livro));
  assert.strictEqual(livro.nome, 'O Rio da Avo');
  assert.strictEqual(livro.formato, 'epub');
  const fatia = leituraAudio.fatiaParaLeitura(livro, 'lê o primeiro capítulo pra gente');
  assert.ok(!fatia.naoLocalizado, JSON.stringify(fatia));
  assert.ok(fatia.trecho.includes('menina acordou'));
  assert.ok(!fatia.trecho.includes('barco de madeira'), 'capitulo 1 nao vaza pro 2');
  const partes = leituraAudio.agruparPaginasParaAudio(livro, fatia.inicio, fatia.fim);
  assert.ok(partes.length >= 1 && partes[0].texto.includes('menina'));
});

test('epub: resumo do capitulo 2 so aquela parte', async () => {
  const res = await resumirBuffer(epubSintetico(), {
    mimetype: 'application/epub+zip', nomeArquivo: 'rio.epub',
    pedido: 'resume o capítulo 2 desse epub'
  });
  assert.strictEqual(res.ok, true, JSON.stringify(res));
  assert.strictEqual(res.origem, 'documento_epub');
  assert.ok(res.promptEstrito.includes('barco de madeira'), res.promptEstrito.slice(0, 300));
  assert.ok(!res.promptEstrito.includes('menina acordou'), 'nao mistura capitulo 1');
});

test('epub: DRM avisa honesto, sem fingir leitura', () => {
  const epub = extrairEpub(epubSintetico({ drm: true }));
  assert.strictEqual(epub.ok, false);
  assert.strictEqual(epub.motivo, 'epub_drm');
  assert.ok(mensagemFalhaLeitura('epub_drm').includes('DRM'));
  const livro = leituraAudio.extrairLivro(epubSintetico({ drm: true }), {
    mimetype: 'application/epub+zip', nomeArquivo: 'rio.epub'
  });
  assert.strictEqual(livro.ok, false);
  assert.strictEqual(livro.motivo, 'epub_drm');
});

test('epub: zip slip e tamanho declarado gigante sao recusados', () => {
  const slip = montarZip([
    { nome: 'mimetype', dados: 'application/epub+zip' },
    { nome: '../fora.xhtml', dados: '<html><body>oi</body></html>' }
  ]);
  assert.strictEqual(extrairEpub(slip).ok, false);
  const bomba = montarZip([
    { nome: 'mimetype', dados: 'application/epub+zip' },
    { nome: 'META-INF/container.xml', dados: '<container/>', tamanhoDeclarado: 500 * 1024 * 1024 }
  ]);
  const res = extrairEpub(bomba);
  assert.strictEqual(res.ok, false);
  assert.strictEqual(extrairEpub(Buffer.from('nao e epub')).motivo, 'epub_invalido');
});
