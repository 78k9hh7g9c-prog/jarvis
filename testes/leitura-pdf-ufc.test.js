// PDF de repositorio que nao responde (caso UFC): pedido como
// navegador, log por fase, 2a tentativa diferente e falha honesta.
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('zlib');
const {
  lerLink, montarHeadersLeitura, mensagemFalhaLeitura,
  TIMEOUT_PADRAO_MS, TIMEOUT_CONEXAO_MS
} = require('../servicos/leitura-link');

const resolver = async () => [{ address: '93.184.216.34', family: 4 }];
const TEXTO = ('A contabilidade nasceu com a civilizacao e evoluiu com ela. ').repeat(6);
function pdfComTexto(texto) {
  const conteudo = 'BT /F1 12 Tf 72 720 Td (' + texto + ') Tj ET';
  const stream = zlib.deflateSync(Buffer.from(conteudo, 'latin1'));
  return Buffer.concat([
    Buffer.from('%PDF-1.4\n1 0 obj<</Length ' + stream.length + '/Filter/FlateDecode>>stream\n', 'latin1'),
    stream,
    Buffer.from('\nendstream endobj\n%%EOF', 'latin1')
  ]);
}

test('headers de navegador e 2a tentativa diferente', () => {
  const h1 = montarHeadersLeitura(1, 1024);
  const h2 = montarHeadersLeitura(2, 1024);
  assert.match(h1['User-Agent'], /Chrome/);
  assert.match(h1.Accept, /application\/pdf/);
  assert.match(h1['Accept-Language'], /pt-BR/);
  assert.notStrictEqual(h2['User-Agent'], h1['User-Agent']);
  assert.strictEqual(h2['Accept-Encoding'], 'identity');
  assert.strictEqual(h2.Range, 'bytes=0-1023');
  assert.strictEqual(TIMEOUT_PADRAO_MS, 120000);
  assert.ok(TIMEOUT_CONEXAO_MS < TIMEOUT_PADRAO_MS);
});

test('timeout esperando headers: retry diferente resolve, log por fase sem query', async () => {
  const contextos = [];
  const logs = [];
  const logOriginal = console.log;
  console.log = (...args) => logs.push(args.join(' '));
  try {
    const leitura = await lerLink('https://repositorio.exemplo/tcc.pdf?token=segredo', {
      resolver,
      transporte: async (url, validacao, contexto) => {
        contextos.push(contexto);
        contexto.logFase('esperando');
        if (contexto.tentativa === 1) {
          return { status: 0, headers: {}, corpo: Buffer.alloc(0), timeout: true, faseFinal: 'esperando', bytes: 0 };
        }
        contexto.logFase('baixando', { status: 206 });
        return { status: 206, headers: { 'content-type': 'application/pdf' }, corpo: pdfComTexto(TEXTO), bytes: 999 };
      }
    });
    assert.strictEqual(leitura.ok, true);
    assert.strictEqual(leitura.tipo, 'pdf');
  } finally {
    console.log = logOriginal;
  }
  assert.strictEqual(contextos.length, 2);
  assert.strictEqual(contextos[0].timeoutMs, 120000);
  assert.strictEqual(contextos[0].timeoutConexaoMs, TIMEOUT_CONEXAO_MS);
  assert.notStrictEqual(contextos[1].headers['User-Agent'], contextos[0].headers['User-Agent']);
  assert.ok(contextos[1].headers.Range);
  const junto = logs.join('\n');
  assert.match(junto, /tentativa=1 fase=conectando/);
  assert.match(junto, /tentativa=1 fase=esperando/);
  assert.match(junto, /parou=esperando/);
  assert.match(junto, /tentativa=2 fase=baixando .*status=206/);
  assert.ok(!junto.includes('segredo'), junto);
  assert.ok(!junto.includes('tcc.pdf'), junto);
});

test('falha final de timeout pede o PDF como documento', async () => {
  let chamadas = 0;
  const leitura = await lerLink('https://repositorio.exemplo/tcc.pdf', {
    resolver,
    transporte: async () => {
      chamadas++;
      return { status: 0, headers: {}, corpo: Buffer.alloc(0), timeout: true, faseFinal: 'esperando' };
    }
  });
  assert.strictEqual(chamadas, 2);
  assert.strictEqual(leitura.motivo, 'timeout');
  assert.match(mensagemFalhaLeitura('timeout'), /documento/);
});
