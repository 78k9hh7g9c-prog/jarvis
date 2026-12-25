// testes/leitura-link.test.js
// Leitura de link (HTML/texto/PDF/redirect/paywall), verificarLink,
// recusa sem aviso duplicado e alvo do "resume isso ai". Tudo mockado.
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('zlib');

const { lerLink, extrairTextoPdf } = require('../servicos/leitura-link');
const { lerEResumirEstudo } = require('../servicos/resumo-estudo');
const { verificarLink } = require('../assuntos/busca-factual');
const invariantes = require('../core/regras/invariantes');
// Orquestrador sem LLM de verdade (sem dotenv/Groq no ambiente de teste).
const resolvidoLlm = require.resolve('../core/llm');
require.cache[resolvidoLlm] = { id: resolvidoLlm, filename: resolvidoLlm, loaded: true, exports: { responder: async () => 'ok' } };
const { ehPedidoResumoEstudo, resolverAlvoResumo, ehPedidoVerificarLink } = require('../core/orquestrador');

const resolver = async () => [{ address: '93.184.216.34', family: 4 }];
const TEXTO_LONGO = ('O estudo analisou dados de campo durante dois anos e concluiu que o metodo funciona. ').repeat(6);

function pdfComTexto(texto) {
  const escapado = texto.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const conteudo = 'BT /F1 12 Tf 72 720 Td (' + escapado + ') Tj ET';
  const stream = zlib.deflateSync(Buffer.from(conteudo, 'latin1'));
  return Buffer.concat([
    Buffer.from('%PDF-1.4\n1 0 obj<</Length ' + stream.length + '/Filter/FlateDecode>>stream\n', 'latin1'),
    stream,
    Buffer.from('\nendstream endobj\n%%EOF', 'latin1')
  ]);
}

function pdfEscaneado() {
  const stream = zlib.deflateSync(Buffer.from('q 612 0 0 792 0 0 cm /Im1 Do Q', 'latin1'));
  return Buffer.concat([
    Buffer.from('%PDF-1.4\n1 0 obj<</Length ' + stream.length + '/Filter/FlateDecode>>stream\n', 'latin1'),
    stream,
    Buffer.from('\nendstream endobj\n%%EOF', 'latin1')
  ]);
}

const transporteDe = (mapa) => async (url) => {
  const r = mapa[url];
  if (!r) return { status: 404, headers: {}, corpo: Buffer.from('nao') };
  return { status: r.status || 200, headers: r.headers || {}, corpo: Buffer.isBuffer(r.corpo) ? r.corpo : Buffer.from(String(r.corpo || ''), 'utf8') };
};

test('PDF: extrai texto de stream comprimido e resume pelo fluxo', async () => {
  const pdf = pdfComTexto(TEXTO_LONGO);
  assert.ok(extrairTextoPdf(pdf).includes('metodo funciona'));
  const transporte = transporteDe({
    'https://exemplo.com/tcc.pdf': { headers: { 'content-type': 'application/pdf' }, corpo: pdf }
  });
  const leitura = await lerLink('https://exemplo.com/tcc.pdf', { resolver, transporte });
  assert.strictEqual(leitura.ok, true);
  assert.strictEqual(leitura.tipo, 'pdf');
  const resumo = await lerEResumirEstudo('Jarv resume pra mim https://exemplo.com/tcc.pdf', {
    resolver, transporte,
    gerarResumo: async (prompt) => 'RESUMO:' + (prompt.includes('metodo funciona') ? 'com base' : 'sem base')
  });
  assert.strictEqual(resumo.ok, true);
  assert.strictEqual(resumo.resumo, 'RESUMO:com base');
  assert.strictEqual(resumo.origem, 'link_pdf');
});

test('PDF escaneado: avisa honesto, sem inventar e sem aviso duplicado', async () => {
  const transporte = transporteDe({
    'https://exemplo.com/scan.pdf': { headers: { 'content-type': 'application/pdf' }, corpo: pdfEscaneado() }
  });
  const resumo = await lerEResumirEstudo('resume esse link https://exemplo.com/scan.pdf', {
    resolver, transporte, buscarParaProvar: async () => []
  });
  assert.strictEqual(resumo.ok, false);
  assert.match(resumo.aviso, /escaneado/);
  // Trava final com semBase nao cola o segundo aviso na recusa.
  const final = invariantes.aplicarTravasContexto(resumo.aviso, { semBase: true, contradicoes: [], linksPermitidos: [] });
  assert.ok(!final.includes('Nao ha base suficiente'), final);
});

test('HTML, texto puro, redirect de encurtado e paywall', async () => {
  const transporte = transporteDe({
    'https://exemplo.com/artigo': { headers: { 'content-type': 'text/html' }, corpo: '<html><body><article><p>' + TEXTO_LONGO + '</p></article></body></html>' },
    'https://exemplo.com/nota.txt': { headers: { 'content-type': 'text/plain' }, corpo: TEXTO_LONGO },
    'https://curto.ex/abc': { status: 302, headers: { location: 'https://exemplo.com/artigo' }, corpo: '' },
    'https://exemplo.com/fechado': { status: 403, headers: {}, corpo: 'login' },
    'https://exemplo.com/paywall': { headers: { 'content-type': 'text/html' }, corpo: '<html><body>Assine para ler o conteudo completo.</body></html>' }
  });
  const html = await lerLink('https://exemplo.com/artigo', { resolver, transporte });
  assert.strictEqual(html.ok, true); assert.strictEqual(html.tipo, 'html');
  const txt = await lerLink('https://exemplo.com/nota.txt', { resolver, transporte });
  assert.strictEqual(txt.ok, true); assert.strictEqual(txt.tipo, 'texto');
  const redir = await lerLink('https://curto.ex/abc', { resolver, transporte });
  assert.strictEqual(redir.ok, true);
  assert.strictEqual(redir.urlFinal, 'https://exemplo.com/artigo');
  const fechado = await lerLink('https://exemplo.com/fechado', { resolver, transporte });
  assert.strictEqual(fechado.ok, false); assert.strictEqual(fechado.motivo, 'conteudo_bloqueado');
  const paywall = await lerLink('https://exemplo.com/paywall', { resolver, transporte });
  assert.strictEqual(paywall.ok, false); assert.strictEqual(paywall.motivo, 'conteudo_bloqueado');
});

test('arquivo grande demais e SSRF continuam barrados', async () => {
  const transporte = transporteDe({
    'https://exemplo.com/grande.pdf': { headers: { 'content-type': 'application/pdf' }, corpo: pdfComTexto(TEXTO_LONGO) }
  });
  const grande = await lerLink('https://exemplo.com/grande.pdf', { resolver, transporte, limiteBytes: 10 });
  assert.strictEqual(grande.ok, false);
  assert.strictEqual(grande.motivo, 'arquivo_grande_demais');
  const interno = await lerLink('http://127.0.0.1/admin', { transporte });
  assert.strictEqual(interno.ok, false);
});

test('verificarLink abre e le de verdade', async () => {
  const transporte = transporteDe({
    'https://exemplo.com/noticia': { headers: { 'content-type': 'text/html' }, corpo: '<p>' + TEXTO_LONGO + '</p>' }
  });
  const v = await verificarLink('https://exemplo.com/noticia', { resolver, transporte });
  assert.strictEqual(v.ok, true);
  assert.ok(v.texto.includes('metodo funciona'));
  assert.strictEqual(ehPedidoVerificarLink({ texto: 'Jarves, isso e verdade? https://exemplo.com/noticia' }), true);
  assert.strictEqual(ehPedidoVerificarLink({ texto: 'Jarves, resume https://exemplo.com/noticia' }), false);
});

test('resume isso ai: citado com link PDF, citado texto, janela e ambiguo', () => {
  assert.strictEqual(ehPedidoResumoEstudo({ texto: 'Jarves, resume isso aí' }), true);
  assert.strictEqual(ehPedidoResumoEstudo({ texto: 'resume aí' }), true);
  assert.strictEqual(ehPedidoResumoEstudo({ texto: 'faz resumo disso' }), true);
  assert.strictEqual(ehPedidoResumoEstudo({ texto: 'o que voce mandou no PV?' }), false);

  const citadoPdf = resolverAlvoResumo(
    { texto: 'resume isso aí', textoCitado: 'olha esse TCC https://exemplo.com/tcc.pdf' }, []);
  assert.strictEqual(citadoPdf.entrada, 'https://exemplo.com/tcc.pdf');
  assert.strictEqual(citadoPdf.origemAlvo, 'citado_link');

  const citadoTexto = resolverAlvoResumo(
    { texto: 'resume isso aí', textoCitado: TEXTO_LONGO }, []);
  assert.strictEqual(citadoTexto.origemAlvo, 'citado_texto');

  const janela = resolverAlvoResumo(
    { texto: 'resume isso aí' },
    [{ quem: 'pessoa', texto: 'conversa comum' }, { quem: 'pessoa', texto: 've esse https://exemplo.com/artigo' }]);
  assert.strictEqual(janela.entrada, 'https://exemplo.com/artigo');
  assert.strictEqual(janela.origemAlvo, 'janela_link');

  const ambiguo = resolverAlvoResumo(
    { texto: 'resume isso aí' },
    [
      { quem: 'pessoa', texto: 'https://exemplo.com/um' },
      { quem: 'pessoa', texto: 'https://exemplo.com/dois' }
    ]);
  assert.strictEqual(ambiguo.ambiguo, true);
  assert.match(ambiguo.pergunta, /🙄/);

  const nada = resolverAlvoResumo({ texto: 'resume isso aí' }, []);
  assert.strictEqual(nada.ambiguo, true);
});
