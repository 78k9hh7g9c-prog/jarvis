// Brechas 4 e 5: SSRF no download de midia (validar e baixar amarrado
// ao IP validado, redirect revalidado, sem DNS rebinding) e teto de
// tamanho durante o download em fluxo (content-length + contador,
// abortando ao passar) em downloads/foto/audio/imagem/voz.
// Tudo local/mockado, sem rede externa.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const zlib = require('zlib');
const { Readable } = require('stream');

const {
  juntarComTeto, conferirContentLength, ehArquivoGrandeDemais
} = require('../servicos/download-limitado');
const downloads = require('../servicos/downloads');
const foto = require('../servicos/foto');
const audioMod = require('../servicos/audio');
const { criarFluxoAudioMusica } = require('../core/fluxos/audio-musica');
const imagemApi = require('../apis/imagem');
const vozApi = require('../apis/voz');

const IP_PUBLICO = '93.184.216.34';

// --- Helper unico de teto em fluxo ---

test('juntarComTeto: stream aborta ao passar e nao consome o resto', async () => {
  let produzidos = 0;
  async function* fonte() {
    for (let i = 0; i < 100; i++) {
      produzidos++;
      yield Buffer.alloc(10, i);
    }
  }
  await assert.rejects(juntarComTeto(fonte(), 25),
    (e) => ehArquivoGrandeDemais(e) && e.limiteBytes === 25);
  assert.ok(produzidos <= 4, 'produziu ' + produzidos + ' pedacos, devia parar no teto');
});

test('juntarComTeto: dentro do teto junta; buffer e base64 grandes rejeitam', async () => {
  const ok = await juntarComTeto(Readable.from([Buffer.from('ab'), Buffer.from('cd')]), 4);
  assert.strictEqual(ok.toString(), 'abcd');
  await assert.rejects(juntarComTeto(Buffer.alloc(11), 10), ehArquivoGrandeDemais);
  await assert.rejects(
    juntarComTeto(Buffer.alloc(11).toString('base64'), 10), ehArquivoGrandeDemais);
  assert.strictEqual(await juntarComTeto(null, 10), null);
});

test('conferirContentLength: declarado maior que o teto nem comeca', () => {
  assert.throws(() => conferirContentLength({ 'content-length': '101' }, 100),
    ehArquivoGrandeDemais);
  assert.throws(
    () => conferirContentLength(new Headers({ 'content-length': '101' }), 100),
    ehArquivoGrandeDemais);
  assert.strictEqual(conferirContentLength({ 'content-length': '100' }, 100), 100);
  assert.strictEqual(conferirContentLength({}, 100), null);
  assert.strictEqual(conferirContentLength({ 'content-length': 'abc' }, 100), null);
});

test('limite do arquivo de midia: padrao 100 MB, env positivo respeitado', () => {
  assert.strictEqual(downloads.obterLimiteArquivoBytes(undefined), 100 * 1024 * 1024);
  assert.strictEqual(downloads.obterLimiteArquivoBytes('abc'), 100 * 1024 * 1024);
  assert.strictEqual(downloads.obterLimiteArquivoBytes('-5'), 100 * 1024 * 1024);
  assert.strictEqual(downloads.obterLimiteArquivoBytes('1048576'), 1048576);
});

// --- Item 4: SSRF / rebinding / redirect revalidado ---

test('baixarUrlMidia: transporte recebe os IPs validados (sem resolver de novo)', async () => {
  let resolucoes = 0;
  const resolver = async () => { resolucoes++; return [{ address: IP_PUBLICO, family: 4 }]; };
  let validacaoRecebida = null;
  const resp = await downloads.baixarUrlMidia('https://cdn.exemplo.com/video.mp4', {
    resolver,
    transporte: async (urlObj, validacao, opcoes) => {
      validacaoRecebida = validacao;
      assert.strictEqual(urlObj.hostname, 'cdn.exemplo.com');
      assert.strictEqual(opcoes.limiteBytes, 100 * 1024 * 1024);
      return { status: 200, headers: { 'content-type': 'video/mp4' }, buffer: Buffer.from('ok') };
    }
  });
  assert.strictEqual(resp.ok, true);
  assert.strictEqual(resp.buffer.toString(), 'ok');
  assert.strictEqual(resp.headers.get('content-type'), 'video/mp4');
  assert.strictEqual(resolucoes, 1); // Validou uma vez; baixar nao resolve de novo
  assert.deepStrictEqual(validacaoRecebida.enderecos,
    [{ address: IP_PUBLICO, family: 4 }]);
});

test('baixarUrlMidia: redirect pra rede interna e bloqueado sem baixar', async () => {
  const resolver = async (host) => host === 'cdn.exemplo.com'
    ? [{ address: IP_PUBLICO, family: 4 }]
    : [{ address: '169.254.169.254', family: 4 }]; // metadata de nuvem
  let chamadas = 0;
  await assert.rejects(
    downloads.baixarUrlMidia('https://cdn.exemplo.com/video.mp4', {
      resolver,
      transporte: async () => {
        chamadas++;
        return { status: 302, headers: { location: 'http://metadata.exemplo.com/latest' }, buffer: Buffer.alloc(0) };
      }
    }),
    /URL de midia bloqueada \(dns_para_rede_interna\)/);
  assert.strictEqual(chamadas, 1); // Segundo salto nem requisitou
});

test('baixarUrlMidia: redirect publico revalida e baixa do novo destino', async () => {
  const hostsResolvidos = [];
  const resolver = async (host) => {
    hostsResolvidos.push(host);
    return [{ address: IP_PUBLICO, family: 4 }];
  };
  const resp = await downloads.baixarUrlMidia('https://a.exemplo.com/x.mp4', {
    resolver,
    transporte: async (urlObj) => urlObj.hostname === 'a.exemplo.com'
      ? { status: 301, headers: { location: 'https://b.exemplo.com/y.mp4' }, buffer: Buffer.alloc(0) }
      : { status: 200, headers: {}, buffer: Buffer.from('final') }
  });
  assert.strictEqual(resp.buffer.toString(), 'final');
  assert.deepStrictEqual(hostsResolvidos, ['a.exemplo.com', 'b.exemplo.com']);
  assert.strictEqual(resp.urlFinal, 'https://b.exemplo.com/y.mp4');
});

test('baixarUrlMidia: host interno direto e bloqueado antes do transporte', async () => {
  let chamadas = 0;
  await assert.rejects(
    downloads.baixarUrlMidia('http://127.0.0.1:8080/admin', {
      transporte: async () => { chamadas++; return { status: 200, headers: {}, buffer: Buffer.alloc(0) }; }
    }),
    /URL de midia bloqueada/);
  assert.strictEqual(chamadas, 0);
});

// Servidor local pra provar a conexao amarrada e o teto em fluxo de
// verdade (http/https.get com lookup fixo, igual leitura-link).
async function comServidor(handler, fn) {
  const servidor = http.createServer(handler);
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  try {
    return await fn(servidor.address().port);
  } finally {
    servidor.closeAllConnections();
    await new Promise((r) => servidor.close(r));
  }
}

test('requisitarMidiaUmaVez: conecta no IP validado mantendo o Host', async () => {
  let hostVisto = '';
  await comServidor((req, res) => {
    hostVisto = req.headers.host;
    res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': '2' });
    res.end('ok');
  }, async (porta) => {
    // Nome que nao resolveria pra ca: so o lookup fixo leva ao servidor.
    const url = new URL('http://cdn.exemplo.com:' + porta + '/video.mp4');
    const resp = await downloads.requisitarMidiaUmaVez(url,
      { enderecos: [{ address: '127.0.0.1', family: 4 }] },
      { timeoutMs: 5000, limiteBytes: 1024 });
    assert.strictEqual(resp.status, 200);
    assert.strictEqual(resp.buffer.toString(), 'ok');
    assert.strictEqual(hostVisto, 'cdn.exemplo.com:' + porta);
  });
});

test('requisitarMidiaUmaVez: content-length maior que o teto aborta sem ler o corpo', async () => {
  await comServidor((req, res) => {
    res.writeHead(200, { 'content-length': '1000000' });
    res.write(Buffer.alloc(10)); // Corpo vem devagar; cliente nem espera
  }, async (porta) => {
    const url = new URL('http://cdn.exemplo.com:' + porta + '/grande.mp4');
    await assert.rejects(
      downloads.requisitarMidiaUmaVez(url,
        { enderecos: [{ address: '127.0.0.1', family: 4 }] },
        { timeoutMs: 5000, limiteBytes: 100 }),
      ehArquivoGrandeDemais);
  });
});

test('requisitarMidiaUmaVez: sem content-length, contador aborta ao passar', async () => {
  await comServidor((req, res) => {
    res.writeHead(200, { 'content-type': 'video/mp4' }); // chunked, sem tamanho
    const timer = setInterval(() => res.write(Buffer.alloc(50)), 5);
    res.on('close', () => clearInterval(timer));
  }, async (porta) => {
    const url = new URL('http://cdn.exemplo.com:' + porta + '/fluxo.mp4');
    await assert.rejects(
      downloads.requisitarMidiaUmaVez(url,
        { enderecos: [{ address: '127.0.0.1', family: 4 }] },
        { timeoutMs: 5000, limiteBytes: 120 }),
      ehArquivoGrandeDemais);
  });
});

test('requisitarMidiaUmaVez: gzip conta o corpo descomprimido', async () => {
  const comprimido = zlib.gzipSync(Buffer.alloc(10000, 7));
  assert.ok(comprimido.length < 1000);
  await comServidor((req, res) => {
    res.writeHead(200, {
      'content-encoding': 'gzip', 'content-length': String(comprimido.length)
    });
    res.end(comprimido);
  }, async (porta) => {
    const url = new URL('http://cdn.exemplo.com:' + porta + '/bomba.mp4');
    await assert.rejects(
      downloads.requisitarMidiaUmaVez(url,
        { enderecos: [{ address: '127.0.0.1', family: 4 }] },
        { timeoutMs: 5000, limiteBytes: 1000 }),
      ehArquivoGrandeDemais);
  });
});

test('requisitarMidiaUmaVez: redirect devolve sem baixar o corpo', async () => {
  await comServidor((req, res) => {
    res.writeHead(302, { location: 'https://b.exemplo.com/y.mp4', 'content-length': '1000000' });
    res.write(Buffer.alloc(10));
  }, async (porta) => {
    const url = new URL('http://cdn.exemplo.com:' + porta + '/x.mp4');
    const resp = await downloads.requisitarMidiaUmaVez(url,
      { enderecos: [{ address: '127.0.0.1', family: 4 }] },
      { timeoutMs: 5000, limiteBytes: 100 });
    assert.strictEqual(resp.status, 302);
    assert.strictEqual(resp.headers.location, 'https://b.exemplo.com/y.mp4');
    assert.strictEqual(resp.buffer.length, 0);
  });
});

test('requisitarMidiaUmaVez: servidor mudo estoura o timeout do salto', async () => {
  await comServidor(() => {}, async (porta) => {
    const url = new URL('http://cdn.exemplo.com:' + porta + '/mudo.mp4');
    await assert.rejects(
      downloads.requisitarMidiaUmaVez(url,
        { enderecos: [{ address: '127.0.0.1', family: 4 }] },
        { timeoutMs: 150, limiteBytes: 100 }),
      (e) => e.name === 'TimeoutError');
  });
});

// --- Item 5: teto nos outros downloads de midia ---

test('foto: baixa em stream com teto e aborta foto grande', async () => {
  let tipoPedido = '';
  let produzidos = 0;
  async function* fonte() {
    for (let i = 0; i < 100; i++) { produzidos++; yield Buffer.alloc(10); }
  }
  const sock = {
    downloadMediaMessage: async (msg, tipo) => { tipoPedido = tipo; return fonte(); }
  };
  await assert.rejects(foto.baixarFoto(sock, {}, { limiteBytes: 25 }),
    ehArquivoGrandeDemais);
  assert.strictEqual(tipoPedido, 'stream');
  assert.ok(produzidos <= 4, 'produziu ' + produzidos);
  assert.strictEqual(foto.LIMITE_BYTES_FOTO, 20 * 1024 * 1024);
});

test('audio: baixarBufferDocumento em stream com teto informado', async () => {
  const fluxo = criarFluxoAudioMusica({
    audioMod, letraMod: {}, errosMod: { registrarErro: () => {} }
  });
  let tipoPedido = '';
  const sock = {
    downloadMediaMessage: async (msg, tipo) => {
      tipoPedido = tipo;
      return Readable.from([Buffer.alloc(60), Buffer.alloc(60)]);
    }
  };
  await assert.rejects(fluxo.baixarBufferDocumento(sock, {}, 100),
    ehArquivoGrandeDemais);
  assert.strictEqual(tipoPedido, 'stream');
  const ok = await fluxo.baixarBufferDocumento(
    { downloadMediaMessage: async () => Readable.from([Buffer.from('abc')]) }, {}, 100);
  assert.strictEqual(ok.toString(), 'abc');
});

test('audio: transcrever audio acima de 25 MB avisa sem baixar inteiro', async () => {
  let transcreveu = false;
  const fluxo = criarFluxoAudioMusica({
    audioMod,
    letraMod: { transcreverAudio: async () => { transcreveu = true; return { texto: 'x' }; } },
    errosMod: { registrarErro: () => {} }
  });
  const pedaco = Buffer.alloc(1024 * 1024, 1); // Mesmo buffer reusado
  let produzidos = 0;
  async function* fonte() {
    for (let i = 0; i < 100; i++) { produzidos++; yield pedaco; }
  }
  const sock = { downloadMediaMessage: async () => fonte() };
  const resultado = await fluxo.baixarETranscreverAudio(sock,
    { msg: {}, duracao: 60, nomeArquivo: 'musica.mp3' });
  assert.match(resultado.erro, /grande demais.*25 MB/);
  assert.strictEqual(resultado.motivo, 'tamanho');
  assert.strictEqual(transcreveu, false);
  assert.ok(produzidos <= 27, 'produziu ' + produzidos + ' MB, devia parar nos 25');
});

test('imagem gerada: corpo binario em fluxo com teto', async () => {
  const env = { CLOUDFLARE_ACCOUNT_ID: 'c', CLOUDFLARE_API_TOKEN: 't' };
  const fetchGrande = async () => ({
    ok: true, status: 200,
    headers: new Headers({ 'content-type': 'image/jpeg' }),
    body: Readable.from([Buffer.alloc(60), Buffer.alloc(60)])
  });
  await assert.rejects(
    imagemApi.gerarImagem('x', { env, fetchImpl: fetchGrande, limiteBytes: 100 }),
    (e) => e.codigo === 'erro' && /grande demais/.test(e.message));

  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0x01]);
  const fetchOk = async () => ({
    ok: true, status: 200,
    headers: new Headers({ 'content-type': 'image/jpeg' }),
    body: Readable.from([jpeg])
  });
  const r = await imagemApi.gerarImagem('x', { env, fetchImpl: fetchOk, limiteBytes: 100 });
  assert.deepStrictEqual(r.buffer, jpeg);
  assert.strictEqual(imagemApi.LIMITE_BYTES_IMAGEM, 20 * 1024 * 1024);
});

test('imagem gerada: JSON com base64 grande tambem tem teto', async () => {
  const env = { CLOUDFLARE_ACCOUNT_ID: 'c', CLOUDFLARE_API_TOKEN: 't' };
  const corpo = JSON.stringify({
    success: true, result: { image: Buffer.alloc(500).toString('base64') }
  });
  const fetchImpl = async () => ({
    ok: true, status: 200,
    headers: new Headers({ 'content-type': 'application/json' }),
    body: Readable.from([Buffer.from(corpo)])
  });
  await assert.rejects(
    imagemApi.gerarImagem('x', { env, fetchImpl, limiteBytes: 100 }),
    (e) => e.codigo === 'erro' && /grande demais/.test(e.message));
});

test('voz: sintese aborta ao passar do teto', async () => {
  const criarCliente = () => ({
    cliente: {
      setMetadata: async () => {},
      toStream: () => ({
        audioStream: Readable.from([Buffer.alloc(60), Buffer.alloc(60), Buffer.alloc(60)])
      }),
      close: () => {}
    },
    formato: 'mp3'
  });
  await assert.rejects(vozApi.sintetizar('ola', { criarCliente, limiteBytes: 100 }),
    ehArquivoGrandeDemais);
  assert.strictEqual(vozApi.LIMITE_BYTES_VOZ, 25 * 1024 * 1024);
});
