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
  // Jeito falado (voz, print 19:58): rodeio nao esconde o pedido.
  for (const falado of ['pode gerar uma imagem com um cachorro sentado',
    'gera pra mim uma imagem de um cachorro sentado',
    'quero que voce gere uma imagem de um cachorro sentado',
    'faz uma imagem de um cachorro sentado pra mim, por favor']) {
    assert.deepStrictEqual(analisarPedidoImagem(norm(falado)),
      { descricao: 'um cachorro sentado' }, falado);
  }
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

test('print 19:27: "refaz essa foto ele com chapeu" gera, nao descreve nem manda pra fora', async () => {
  const { analisarPedidoRefazerFoto, removerSugestaoFerramentaExterna } =
    require('../core/fluxos/imagem');
  assert.deepStrictEqual(
    analisarPedidoRefazerFoto(norm('Refaz essa foto ele com chapéu de Papai Noel')),
    { mudanca: 'com chapeu de papai noel' });
  assert.deepStrictEqual(
    analisarPedidoRefazerFoto(norm('faz uma versão com fundo de praia')),
    { mudanca: 'com fundo de praia' });
  assert.ok(analisarPedidoRefazerFoto(norm('coloca um chapéu nele')));
  for (const nao of ['o que tem nessa foto?', 'como refazer essa foto?',
    'descreve essa foto', 'quem é esse na foto']) {
    assert.strictEqual(analisarPedidoRefazerFoto(norm(nao)), null, nao);
  }
  // Trava: sugestao de ferramenta externa e falso "nao consigo" caem;
  // conversa sobre a ferramenta fica.
  const sujo = 'Como não consigo editar a imagem, gere uma nova.\n\n' +
    'Use ferramentas como DALL·E, Stable Diffusion ou Midjourney; basta copiar o prompt.\n\n' +
    'O Midjourney é um gerador de imagens conhecido.';
  const limpo = removerSugestaoFerramentaExterna(sujo);
  assert.doesNotMatch(limpo, /não consigo editar|Use ferramentas/);
  assert.match(limpo, /Midjourney é um gerador/);

  // Fluxo com foto na legenda: visao vira prompt, FLUX gera, foto nova.
  const prompts = [];
  const visoes = [];
  const f = montarFluxo(
    async (prompt) => { prompts.push(prompt); return { buffer: Buffer.from([2]), mimetype: 'image/jpeg' }; },
    { descreverFotoPrompt: async (sock, msg, mudanca) => {
        visoes.push(mudanca);
        return 'cute chibi robot meditating, cream hoodie, wearing a red Santa hat';
      } });
  const sock = { sendMessage: async (d, c) => f.enviados.push(c) };
  const { tratarImagem } = criarFluxoImagem({
    textoUtil, responder: async () => {}, salvarTrocaCurta: () => {},
    gerarImagem: async (prompt) => { prompts.push(prompt); return { buffer: Buffer.from([2]), mimetype: 'image/jpeg' }; },
    descreverFotoPrompt: async (s, msg, mudanca) => {
      visoes.push(mudanca);
      return 'cute chibi robot meditating, cream hoodie, wearing a red Santa hat';
    }
  });
  assert.strictEqual(await tratarImagem({
    sock, msgOriginal: { key: { id: 'foto1' } }, concluirAmpulheta: async () => {},
    dados: { chatId: 'pv-refaz', ehGrupo: false, temFoto: true,
      texto: 'Refaz essa foto ele com chapéu de Papai Noel' }
  }), true);
  assert.deepStrictEqual(visoes, ['com chapeu de papai noel']);
  assert.match(prompts[0], /Santa hat/);
  assert.strictEqual(f.enviados.length, 1);
  assert.match(f.enviados[0].caption, /Refiz parecido.*chapeu de papai noel/);

  // Foto sem pedido de refazer e pergunta sobre foto: nao gera aqui
  // (conversa descreve/responde).
  for (const texto of ['', 'o que tem nessa foto?', 'descreve essa foto']) {
    assert.strictEqual(await tratarImagem({
      sock, msgOriginal: { key: { id: 'foto2' } }, concluirAmpulheta: async () => {},
      dados: { chatId: 'pv-refaz2', ehGrupo: false, temFoto: true, texto }
    }), false, texto);
  }
  assert.strictEqual(f.enviados.length, 1);
});

test('refaz foto citada gera; grupo sem chamar em silencio', async () => {
  const enviados = [];
  const { tratarImagem } = criarFluxoImagem({
    textoUtil, responder: async () => {}, salvarTrocaCurta: () => {},
    gerarImagem: async () => ({ buffer: Buffer.from([3]), mimetype: 'image/jpeg' }),
    descreverFotoPrompt: async () => 'a robot with sunglasses',
    pegarMsgFotoCitada: () => ({ key: { id: 'citada' }, message: { imageMessage: {} } })
  });
  const sock = { sendMessage: async (d, c) => enviados.push(c) };
  assert.strictEqual(await tratarImagem({
    sock, msgOriginal: { key: { id: 'm' } }, concluirAmpulheta: async () => {},
    dados: { chatId: 'pv-citada', ehGrupo: false, temFotoCitada: true,
      texto: 'Jarves, refaz essa foto com óculos de sol' }
  }), true);
  assert.strictEqual(enviados.length, 1);
  assert.match(enviados[0].caption, /Refiz parecido/);

  const { orquestrar } = require('../core/orquestrador');
  const grupo = [];
  await orquestrar(
    { sendMessage: async (d, c) => grupo.push(c) },
    { chatId: 'grupo@g.us', ehGrupo: true, foiChamado: false, temFoto: true,
      texto: 'refaz essa foto com chapéu', remetente: 'x' },
    { key: { remoteJid: 'grupo@g.us' } });
  assert.strictEqual(grupo.length, 0);
});

test('print 19:35: "so coloca o chapeu nesse boneco sem mexer em nada mais" gera', async () => {
  const { analisarPedidoRefazerFoto, montarPerguntaVisaoRefazer, removerImagemFingida } =
    require('../core/fluxos/imagem');
  // Frase exata do print e variantes de por/adicionar com alvo.
  assert.deepStrictEqual(
    analisarPedidoRefazerFoto(norm('Só coloca o chapéu de Papai Noel nesse boneco sem mexer em nada mais')),
    { mudanca: 'coloca o chapeu de papai noel' });
  for (const sim of [
    'bota um chapéu de Papai Noel nesse boneco',
    'põe óculos de sol nele',
    'adiciona um chapéu nessa foto',
    'coloca um chapéu nessa imagem sem mexer em nada mais',
    'sem mexer em nada mais, só coloca o chapéu nele',
    'sem mexer em nada mais, só o chapéu de Papai Noel nele',
    'só o chapéu de Papai Noel nele',
    'só o chapéu de Papai Noel, sem mexer em nada mais'
  ]) {
    assert.ok(analisarPedidoRefazerFoto(norm(sim)), sim);
  }
  // Foto sem pedido continua sem gerar: legenda descritiva e
  // pergunta nao viram edicao.
  for (const nao of ['', 'um robô meditando', 'bota vermelha do robô',
    'só um robô meditando', 'o que tem nessa foto?', 'descreve essa foto',
    'sem mexer em nada mais']) {
    assert.strictEqual(analisarPedidoRefazerFoto(norm(nao)), null, nao);
  }

  // Prompt da visao preserva logo/texto exato, rosto/olhos, roupa,
  // pose e fundo; so a mudanca pedida, sem texto novo (OM nao
  // pode virar NASA).
  const pergunta = montarPerguntaVisaoRefazer('coloca o chapeu de papai noel');
  assert.match(pergunta, /quote them exactly/);
  assert.match(pergunta, /never replace, translate or invent text or a logo/);
  assert.match(pergunta, /add no new text/);
  assert.match(pergunta, /same face, eyes and expression/);
  assert.match(pergunta, /same clothing, pose, composition, colors, style and background/);
  assert.match(pergunta, /Apply ONLY this change and nothing else: "coloca o chapeu de papai noel"/);

  // Placeholder fingido nunca sai: vira aviso honesto, resto fica.
  const fingido = '💡 [imagem gerada: boneco com chapéu de Papai Noel]\n\nFeliz Natal! ✨';
  const limpo = removerImagemFingida(fingido);
  assert.doesNotMatch(limpo, /\[imagem gerada/);
  assert.match(limpo, /Não gerei imagem nenhuma aqui/);
  assert.match(limpo, /Feliz Natal/);
  assert.doesNotMatch(removerImagemFingida('[foto gerada: um gato]'), /\[foto gerada/);
  assert.strictEqual(removerImagemFingida('Um robô meditando.'), 'Um robô meditando.');

  // Fluxo ponta a ponta com a legenda do print: gera foto nova.
  const enviados = [];
  const visoes = [];
  const { tratarImagem } = criarFluxoImagem({
    textoUtil, responder: async () => {}, salvarTrocaCurta: () => {},
    gerarImagem: async () => ({ buffer: Buffer.from([4]), mimetype: 'image/jpeg' }),
    descreverFotoPrompt: async (s, msg, mudanca) => {
      visoes.push(mudanca);
      return 'chibi robot meditating, cream hoodie with exact chest logo text "OM", ' +
        'smiling arc eyes, blue rings background, wearing a red Santa hat';
    }
  });
  const sock = { sendMessage: async (d, c) => enviados.push(c) };
  assert.strictEqual(await tratarImagem({
    sock, msgOriginal: { key: { id: 'foto3' } }, concluirAmpulheta: async () => {},
    dados: { chatId: 'pv-so-coloca', ehGrupo: false, temFoto: true,
      texto: 'Só coloca o chapéu de Papai Noel nesse boneco sem mexer em nada mais' }
  }), true);
  assert.deepStrictEqual(visoes, ['coloca o chapeu de papai noel']);
  assert.strictEqual(enviados.length, 1);
  assert.match(enviados[0].caption, /Refiz parecido: coloca o chapeu de papai noel/);
  // Foto sem pedido: nao gera aqui.
  assert.strictEqual(await tratarImagem({
    sock, msgOriginal: { key: { id: 'foto4' } }, concluirAmpulheta: async () => {},
    dados: { chatId: 'pv-so-coloca2', ehGrupo: false, temFoto: true,
      texto: 'um robô meditando' }
  }), false);
  assert.strictEqual(enviados.length, 1);
});
