// Ajuste de tempo do download do arquivo de midia.
// Producao: API respondeu 200 ok, mas baixar o arquivo 1080p estourou ~30s.
// Regra: minimo de 120000 ms; DOWNLOAD_TIMEOUT_MS maior e respeitado.
const test = require('node:test');
const assert = require('node:assert');

const { obterTimeoutArquivoMs, baixarUrlMidia } = require('../servicos/downloads');

test('timeout do arquivo: ausente, menor e invalido usam o minimo de 120000', () => {
  assert.strictEqual(obterTimeoutArquivoMs(undefined), 120000);
  assert.strictEqual(obterTimeoutArquivoMs(''), 120000);
  assert.strictEqual(obterTimeoutArquivoMs('30000'), 120000);
  assert.strictEqual(obterTimeoutArquivoMs('119999'), 120000);
  assert.strictEqual(obterTimeoutArquivoMs('abc'), 120000);
  assert.strictEqual(obterTimeoutArquivoMs('-5'), 120000);
});

test('timeout do arquivo: valor maior que o minimo e respeitado', () => {
  assert.strictEqual(obterTimeoutArquivoMs('120000'), 120000);
  assert.strictEqual(obterTimeoutArquivoMs('180000'), 180000);
});

test('download lento nao aborta antes de 120s mesmo com env em 30000', async () => {
  const envAntes = process.env.DOWNLOAD_TIMEOUT_MS;
  const fetchAntes = global.fetch;
  const timeoutAntes = AbortSignal.timeout;
  const temposPedidos = [];
  process.env.DOWNLOAD_TIMEOUT_MS = '30000'; // Painel com 30s nao pode encurtar
  // Registra o tempo pedido sem esperar de verdade: sinal que nunca aborta.
  AbortSignal.timeout = (ms) => {
    temposPedidos.push(ms);
    return new AbortController().signal;
  };
  global.fetch = async () => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    arrayBuffer: async () => new ArrayBuffer(4)
  });
  try {
    const resp = await baixarUrlMidia('https://93.184.216.34/video.mp4');
    assert.strictEqual(resp.status, 200);
    assert.deepStrictEqual(temposPedidos, [120000]);
  } finally {
    if (envAntes === undefined) delete process.env.DOWNLOAD_TIMEOUT_MS;
    else process.env.DOWNLOAD_TIMEOUT_MS = envAntes;
    global.fetch = fetchAntes;
    AbortSignal.timeout = timeoutAntes;
  }
});
