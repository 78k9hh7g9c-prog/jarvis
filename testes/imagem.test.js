// Gerar imagem (Cloudflare Workers AI / FLUX.1 schnell):
// gatilho, fake da API, sem chave honesto, cota/recusa, trava
// de abuso e grupo sem chamar em silencio. Menu intocado.
const test = require('node:test');
const assert = require('node:assert');

const textoUtil = require('../core/texto');
const { analisarPedidoImagem, criarFluxoImagem, SYSTEM_TRADUCAO } = require('../core/fluxos/imagem');
const imagemApi = require('../apis/imagem');

const norm = (t) => textoUtil.semNomeBot(textoUtil.normalizar(t), '');

test('gatilhos de imagem entram; pergunta sobre imagem nao', () => {
  assert.deepStrictEqual(analisarPedidoImagem(norm('Jarves, gera uma imagem de um gato de óculos')),
    { descricao: 'um gato de oculos' });
  assert.deepStrictEqual(analisarPedidoImagem(norm('desenha uma floresta à noite')),
    { descricao: 'floresta a noite' });
  assert.deepStrictEqual(analisarPedidoImagem(norm('manda uma foto de praia')),
    { descricao: 'praia' });
  assert.deepStrictEqual(analisarPedidoImagem(norm('gera uma imagem')), { descricao: '' });
  for (const nao of ['como gerar imagem?', 'o que voce acha dessa imagem',
    'baixa essa imagem', 'resume esse texto', 'menu']) {
    assert.strictEqual(analisarPedidoImagem(norm(nao)), null, nao);
  }
});

test('cliente Cloudflare: base64 vira buffer, sem chave e sem-config', async () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0x01]);
  let pedido = null;
  const fetchImpl = async (url, opcoes) => {
    pedido = { url, opcoes };
    return {
      ok: true, status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ success: true, result: { image: jpeg.toString('base64') } })
    };
  };
  const env = { CLOUDFLARE_ACCOUNT_ID: 'conta', CLOUDFLARE_API_TOKEN: 'segredo' };
  const r = await imagemApi.gerarImagem('a cat', { fetchImpl, env });
  assert.deepStrictEqual(r.buffer, jpeg);
  assert.strictEqual(r.mimetype, 'image/jpeg');
  assert.match(pedido.url, /\/accounts\/conta\/ai\/run\/@cf\/black-forest-labs\/flux-1-schnell$/);
  assert.strictEqual(pedido.opcoes.headers.Authorization, 'Bearer segredo');
  assert.strictEqual(JSON.parse(pedido.opcoes.body).prompt, 'a cat');

  await assert.rejects(
    imagemApi.gerarImagem('a cat', { fetchImpl, env: {} }),
    (e) => e.codigo === 'sem-config');
  assert.strictEqual(imagemApi.configurada(env), true);
  assert.strictEqual(imagemApi.configurada({}), false);
});

test('cliente Cloudflare: cota e conteudo recusado classificados', async () => {
  const env = { CLOUDFLARE_ACCOUNT_ID: 'c', CLOUDFLARE_API_TOKEN: 't' };
  const fake = (status, corpo) => async () => ({
    ok: false, status, headers: { get: () => 'application/json' },
    json: async () => corpo
  });
  await assert.rejects(
    imagemApi.gerarImagem('x', { env, fetchImpl: fake(429, { errors: [{ message: 'daily neuron limit' }] }) }),
    (e) => e.codigo === 'cota');
  await assert.rejects(
    imagemApi.gerarImagem('x', { env, fetchImpl: fake(400, { errors: [{ message: 'NSFW content blocked' }] }) }),
    (e) => e.codigo === 'recusado');
});

function montarFluxo(gerarImagem, opcoes = {}) {
  const enviados = [];
  const respostas = [];
  let relogio = 1000000;
  const { tratarImagem } = criarFluxoImagem({
    textoUtil,
    responder: async (sock, dados, texto) => respostas.push(texto),
    salvarTrocaCurta: () => {},
    gerarImagem,
    agora: () => relogio,
    ...opcoes
  });
  const rodar = async (texto, chatId = 'pv') => {
    const sock = { sendMessage: async (destino, conteudo) => enviados.push(conteudo) };
    const tratou = await tratarImagem({
      sock,
      dados: { chatId, ehGrupo: false, texto },
      msgOriginal: { key: { remoteJid: chatId } },
      concluirAmpulheta: async () => {}
    });
    return tratou;
  };
  return { enviados, respostas, rodar, avancar: (ms) => { relogio += ms; } };
}

test('fluxo manda foto com legenda curta e traduz o prompt', async () => {
  const prompts = [];
  const f = montarFluxo(
    async (prompt) => { prompts.push(prompt); return { buffer: Buffer.from([1]), mimetype: 'image/jpeg' }; },
    { traduzirPrompt: async (d) => 'a cat wearing glasses' });
  assert.strictEqual(await f.rodar('Jarves, gera uma imagem de um gato de óculos'), true);
  assert.deepStrictEqual(prompts, ['a cat wearing glasses']);
  assert.strictEqual(f.enviados.length, 1);
  assert.ok(Buffer.isBuffer(f.enviados[0].image));
  assert.match(f.enviados[0].caption, /gato/);
});

test('sem chave, cota e recusa avisam honesto sem textao', async () => {
  const casos = [
    ['sem-config', /falta configurar a chave/],
    ['chave-recusada', /chave da Cloudflare foi recusada/],
    ['cota', /limite gratuito de imagens de hoje/],
    ['recusado', /filtro do modelo/]
  ];
  for (const [codigo, re] of casos) {
    const f = montarFluxo(async () => { const e = new Error('x'); e.codigo = codigo; throw e; });
    assert.strictEqual(await f.rodar('desenha um gato'), true);
    assert.match(f.respostas[0], re);
    assert.strictEqual(f.enviados.length, 0);
  }
});

test('trava de abuso: cooldown por chat, outro chat livre', async () => {
  const f = montarFluxo(async () => ({ buffer: Buffer.from([1]), mimetype: 'image/jpeg' }));
  assert.strictEqual(await f.rodar('desenha um gato'), true);
  assert.strictEqual(await f.rodar('desenha outro gato'), true);
  assert.match(f.respostas[0], /uma imagem por vez/);
  assert.strictEqual(f.enviados.length, 1);
  assert.strictEqual(await f.rodar('desenha um gato', 'outro-chat'), true);
  assert.strictEqual(f.enviados.length, 2);
  f.avancar(16000);
  assert.strictEqual(await f.rodar('desenha um gato'), true);
  assert.strictEqual(f.enviados.length, 3);
});

test('grupo sem chamar: silencio; PV gera (sem chave avisa)', async () => {
  const { orquestrar } = require('../core/orquestrador');
  const rodar = async (dados) => {
    const enviados = [];
    const sock = { sendMessage: async (destino, conteudo) => enviados.push(conteudo) };
    await orquestrar(sock, dados, { key: { remoteJid: dados.chatId } });
    return enviados;
  };
  const grupo = await rodar({
    chatId: 'grupo@g.us', ehGrupo: true, foiChamado: false,
    texto: 'gera uma imagem de um gato', remetente: 'x'
  });
  assert.strictEqual(grupo.length, 0);
  // Sem CLOUDFLARE_* no ambiente de teste: aviso honesto, sem foto inventada.
  const pv = await rodar({
    chatId: 'pv', ehGrupo: false, foiChamado: true,
    texto: 'gera uma imagem de um gato', remetente: 'x'
  });
  const textos = pv.map((c) => c.text || c.caption || '').join(' ');
  assert.match(textos, /falta configurar a chave|Aqui:/);
});


test('sem chave: nao traduz nem gera (zero token), aviso honesto', async () => {
  let traduziu = 0;
  let gerou = 0;
  const f = montarFluxo(
    async () => { gerou++; return { buffer: Buffer.from([1]), mimetype: 'image/jpeg' }; },
    {
      configurada: () => false,
      traduzirPrompt: async () => { traduziu++; return 'a cat'; }
    });
  assert.strictEqual(await f.rodar('faz uma imagem com um gato de óculos'), true);
  assert.strictEqual(traduziu, 0);
  assert.strictEqual(gerou, 0);
  assert.match(f.respostas[0], /falta configurar a chave/);
});

test('valor com espacos/aspas no .env e aceito e limpo', async () => {
  const env = {
    CLOUDFLARE_ACCOUNT_ID: '  "conta"  ',
    CLOUDFLARE_API_TOKEN: " 'segredo' "
  };
  assert.strictEqual(imagemApi.configurada(env), true);
  assert.strictEqual(imagemApi.configurada(
    { CLOUDFLARE_ACCOUNT_ID: '""', CLOUDFLARE_API_TOKEN: '  ' }), false);
  let pedido = null;
  const fetchImpl = async (url, opcoes) => {
    pedido = { url, opcoes };
    return {
      ok: true, status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({
        success: true,
        result: { image: Buffer.from([0xff, 0xd8]).toString('base64') }
      })
    };
  };
  await imagemApi.gerarImagem('a cat', { fetchImpl, env });
  assert.match(pedido.url, /\/accounts\/conta\/ai\/run\//);
  assert.strictEqual(pedido.opcoes.headers.Authorization, 'Bearer segredo');
});

test('token recusado (401) e chave-recusada, nao falta de config', async () => {
  const env = { CLOUDFLARE_ACCOUNT_ID: 'c', CLOUDFLARE_API_TOKEN: 't' };
  const fetchImpl = async () => ({
    ok: false, status: 401,
    headers: { get: () => 'application/json' },
    json: async () => ({ errors: [{ message: 'Invalid API Token' }] })
  });
  await assert.rejects(
    imagemApi.gerarImagem('x', { env, fetchImpl }),
    (e) => e.codigo === 'chave-recusada');
});

test('traducao do prompt enxuta: sem personalidade, bem abaixo de 200 tokens', async () => {
  process.env.GROQ_API_KEY = process.env.GROQ_API_KEY || 'chave-falsa-imagem';
  const llm = require('../core/llm');
  const original = global.fetch;
  let corpo = null;
  global.fetch = async (url, opcoes) => {
    corpo = JSON.parse(opcoes.body);
    return {
      ok: true, status: 200,
      headers: { get: () => null },
      json: async () => ({
        choices: [{ message: { content: 'a cat wearing glasses' }, finish_reason: 'stop' }],
        usage: { total_tokens: 20 }
      })
    };
  };
  try {
    const r = await llm.responder('um gato de oculos', '',
      { maxTokens: 60, systemCurto: SYSTEM_TRADUCAO });
    assert.strictEqual(r, 'a cat wearing glasses');
  } finally {
    global.fetch = original;
  }
  const chars = corpo.messages.reduce((n, m) => n + m.content.length, 0);
  assert.ok(Math.ceil(chars / 2.5) < 200, 'tokensEst=' + Math.ceil(chars / 2.5));
  assert.strictEqual(corpo.messages[0].content, SYSTEM_TRADUCAO);
  assert.strictEqual(corpo.messages[1].content, 'um gato de oculos');
  assert.strictEqual(corpo.max_tokens, 60);
});

test('print 18:32: "manda em formato de foto" citando manda a formula desenhada, sem app externo', async () => {
  const { ehPedidoFotoFormula } = require('../core/fluxos/imagem');
  assert.strictEqual(ehPedidoFotoFormula(norm('Manda em formato de foto')), true);
  assert.strictEqual(ehPedidoFotoFormula(norm('manda uma foto de praia')), false);

  const enviados = [];
  const respostas = [];
  const { tratarImagem } = criarFluxoImagem({
    textoUtil,
    responder: async (sock, dados, texto) => respostas.push(texto),
    salvarTrocaCurta: () => {},
    gerarImagem: async () => { throw new Error('nao era pra gerar imagem nova'); }
  });
  const sock = { sendMessage: async (destino, conteudo) => enviados.push(conteudo) };
  const tratou = await tratarImagem({
    sock,
    dados: {
      chatId: 'pv-formula', texto: 'Manda em formato de foto',
      textoCitado: 'Derivada de x³+2x — passo a passo\nResultado: 3x²+2',
      ehGrupo: false
    },
    msgOriginal: { key: { id: 'm3' } },
    concluirAmpulheta: async () => {}
  });
  assert.strictEqual(tratou, true);
  assert.strictEqual(enviados.length, 1);
  assert.ok(enviados[0].image && enviados[0].mimetype === 'image/png');
  assert.deepStrictEqual(respostas, []);
});
