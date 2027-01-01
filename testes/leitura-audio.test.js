// Leitura em audio (clube do livro, modelo da Lu 2026-12-25):
// livro na Francisca, resposta no Antonio, partes de ate 10 min,
// lote sequencial de ate 10 com legenda de paginas, checkpoint de
// erro por 5h com "tenta de novo", parar cancela, grupo sem chamar
// silencio.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const leituraAudio = require('../servicos/leitura-audio');
const vozApi = require('../apis/voz');
const { criarFluxoLeitura } = require('../core/fluxos/leitura');
const { criarArmazemJson } = require('../memoria/base');
const textoUtil = require('../core/texto');
const { ehCorrecao, extrairCorrecao } = require('../whatsapp/responder');

test('duas vozes: livro Francisca, resposta Antonio', () => {
  assert.strictEqual(vozApi.vozLivro(), 'pt-BR-FranciscaNeural');
  assert.strictEqual(vozApi.vozResposta(), 'pt-BR-AntonioNeural');
  assert.strictEqual(vozApi.escaparXml('<b>&"x"</b>'), '&lt;b&gt;&amp;&quot;x&quot;&lt;/b&gt;');
});

test('pasta temporaria inexistente e criada (ENOENT da hospedagem)', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-voz-'));
  const tmpInexistente = path.join(base, 'nao', 'existe', 'tmp');
  const tmpOriginal = process.env.TMPDIR;
  process.env.TMPDIR = tmpInexistente;
  try {
    assert.strictEqual(fs.existsSync(tmpInexistente), false);
    assert.strictEqual(vozApi.garantirPastaTemporaria(), tmpInexistente);
    assert.strictEqual(fs.existsSync(tmpInexistente), true);
  } finally {
    if (tmpOriginal === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = tmpOriginal;
  }
});

test('limpeza pra fala tira emoji, markdown e link', () => {
  const limpo = leituraAudio.limparParaFala(
    '# Titulo 📚\n\n**Negrito** e *italico* com [link](https://exemplo.com) 😅\n\n- item um');
  assert.doesNotMatch(limpo, /[#*📚😅]|https?:/);
  assert.match(limpo, /Titulo/);
  assert.match(limpo, /Negrito e italico com link/);
});

test('quebra em partes de ate 10 min na fronteira de frase', () => {
  const texto = ('Era uma vez uma floresta muito escura e silenciosa. '.repeat(600));
  const partes = leituraAudio.quebrarEmPartes(texto);
  assert.ok(partes.length >= 3);
  for (const p of partes) assert.ok(p.length <= leituraAudio.TETO_PARTE_CHARS, p.length);
  assert.match(partes[0], /\.$/);
});

function pdfComTexto(texto) {
  const escapado = texto.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
    .replace(/\n/g, ') Tj T* (');
  const conteudo = 'BT /F1 12 Tf 72 720 Td (' + escapado + ') Tj ET';
  const stream = zlib.deflateSync(Buffer.from(conteudo, 'latin1'));
  return Buffer.concat([
    Buffer.from('%PDF-1.4\n1 0 obj<</Length ' + stream.length + '/Filter/FlateDecode>>stream\n', 'latin1'),
    stream,
    Buffer.from('\nendstream endobj\n%%EOF', 'latin1')
  ]);
}

function livroPdf() {
  let texto = 'SUMARIO\n1 O comeco ........ 3\n2 O meio ........ 40\n3 O fim ........ 90\n';
  texto += '1 O comeco\n' + 'MARCADOR-UM a historia comeca na vila pequena. '.repeat(500) + '\n';
  texto += '2 O meio\n' + 'MARCADOR-DOIS o meio traz a grande viagem. '.repeat(500) + '\n';
  texto += '3 O fim\n' + 'MARCADOR-TRES o fim fecha a historia toda. '.repeat(500) + '\n';
  return pdfComTexto(texto);
}

function montarFluxo(opcoes = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leitura-'));
  const armazem = criarArmazemJson(path.join(dir, 'leitura.json'));
  const enviados = [];
  const vozesUsadas = [];
  const textosSintetizados = [];
  const promptsAnalise = [];
  let falharNaChamada = opcoes.falharNaChamada || 0;
  let chamadas = 0;
  const fluxo = criarFluxoLeitura({
    textoUtil,
    responder: async (sock, dados, texto) => { enviados.push({ tipo: 'texto', texto }); },
    enviarTextoUnico: async (sock, destino, texto) => { enviados.push({ tipo: 'texto', texto, destino }); },
    salvarTrocaCurta: () => {},
    pegarMsgDocumentoCitada: () => null,
    pegarDocumentoRecente: () => null,
    baixarBufferDocumento: async () => livroPdf(),
    logChamada: { marcarErroFatal: () => {} },
    ehCorrecao, extrairCorrecao,
    pessoasUtil: { resolverJidPV: async () => 'pv-da-lu' },
    gerarAnalise: async (prompt) => {
      promptsAnalise.push(prompt);
      return 'Ponto principal: a vila. Argumento: comeco. Exemplo: a praca. Ponto fraco: ritmo.';
    },
    armazemLeitura: armazem,
    sintetizar: async (texto, opts) => {
      chamadas++;
      textosSintetizados.push(texto);
      vozesUsadas.push(opts && opts.voz);
      if (falharNaChamada && chamadas === falharNaChamada) throw new Error('voz caiu');
      // OGG/Opus ja pronto (formato real da nota de voz pos-conversao).
      return Buffer.from('OggS' + texto.slice(0, 20));
    }
  });
  const sock = {
    sendMessage: async (destino, conteudo) => {
      enviados.push(conteudo.audio
        ? { tipo: 'audio', ptt: conteudo.ptt, mimetype: conteudo.mimetype, destino }
        : { tipo: 'texto', texto: conteudo.text, destino });
    }
  };
  const ctx = (texto, extras = {}) => ({
    sock,
    dados: { chatId: 'grupo-clube', ehGrupo: true, foiChamado: true, texto, ...extras },
    msgOriginal: { key: { remoteJid: 'grupo-clube' } },
    concluirAmpulheta: async () => {}
  });
  return { fluxo, enviados, vozesUsadas, textosSintetizados, promptsAnalise, ctx, armazem,
    setFalhar: (n) => { falharNaChamada = n; } };
}

async function confirmar(m) {
  return m.fluxo.tratarLeitura(m.ctx('sim'));
}
function partesTexto(m) {
  const estado = m.armazem.carregar()['grupo-clube'];
  return (estado.partes || []).map((p) => p.texto).join('\n');
}

test('detector: comandos claros entram, conversa nao', () => {
  const { fluxo } = montarFluxo();
  assert.strictEqual(fluxo.analisarPedidoLeitura('Jarves, le o capitulo um pra gente').acao, 'ler');
  assert.strictEqual(fluxo.analisarPedidoLeitura('continua a leitura').acao, 'continuar');
  assert.strictEqual(fluxo.analisarPedidoLeitura('onde a gente parou na leitura?').acao, 'onde-parou');
  assert.strictEqual(fluxo.analisarPedidoLeitura('pode parar').acao, 'parar');
  assert.strictEqual(fluxo.analisarPedidoLeitura('tenta de novo').acao, 'tentar-de-novo');
  assert.strictEqual(fluxo.analisarPedidoLeitura('manda em audio: qual a capital?').pergunta, 'qual a capital');
  // Formato, nao assunto (print 2026-12-25 17:26): extrai a pergunta.
  assert.strictEqual(fluxo.analisarPedidoLeitura(
    'Me fala pra mim por áudio qual é o maior estado do Brasil').pergunta,
    'qual e o maior estado do brasil');
  assert.strictEqual(fluxo.analisarPedidoLeitura(
    'responde em audio qual a capital do Brasil').pergunta, 'qual a capital do brasil');
  assert.strictEqual(fluxo.analisarPedidoLeitura(
    'qual o maior estado do Brasil? responde por audio').pergunta,
    'qual o maior estado do brasil');
  assert.strictEqual(fluxo.analisarPedidoLeitura(
    'me responde falando qual a capital').pergunta, 'qual a capital');
  assert.strictEqual(fluxo.analisarPedidoLeitura(
    'leia o primeiro capitulo desse livro mandando em audio').acao, 'ler');
  assert.strictEqual(fluxo.analisarPedidoLeitura('esse livro e muito bom'), null);
  assert.strictEqual(fluxo.analisarPedidoLeitura('resume o capitulo um'), null);
});

test('capitulo um por extenso: lote com legenda de paginas, voz Francisca', async () => {
  const { fluxo, enviados, vozesUsadas, ctx } = montarFluxo();
  const m = { fluxo, enviados, ctx };
  const tratou = await fluxo.tratarLeitura(ctx('Jarves, le o capitulo um pra gente',
    { temDocumento: true }));
  assert.strictEqual(tratou, true);
  assert.match(enviados.map((e) => e.texto || '').join('\n'),
    /Vou começar uma sequência de \d+ áudios[\s\S]*Mando de 10 em 10[\s\S]*OK\?/);
  assert.strictEqual(enviados.filter((e) => e.tipo === 'audio').length, 0);
  await confirmar(m);
  const audios = enviados.filter((e) => e.tipo === 'audio');
  assert.ok(audios.length >= 1 && audios.length <= 10);
  assert.ok(audios.every((a) => a.ptt && a.mimetype === 'audio/ogg; codecs=opus'));
  assert.ok(vozesUsadas.every((v) => v === 'pt-BR-FranciscaNeural'));
  const legendas = enviados.filter((e) => /Áudio \d+, página/.test(e.texto || ''));
  assert.strictEqual(legendas.length, audios.length);
});

test('continua do marcador e onde parou responde', async () => {
  const m = montarFluxo();
  const { fluxo, enviados, ctx } = m;
  await fluxo.tratarLeitura(ctx('le o capitulo um', { temDocumento: true }));
  await confirmar(m);
  enviados.length = 0;
  await fluxo.tratarLeitura(ctx('onde a gente parou na leitura?'));
  assert.match(enviados[0].texto, /terminou|parte \d+ de \d+/);
  enviados.length = 0;
  await fluxo.tratarLeitura(ctx('continua a leitura'));
  assert.ok(enviados.some((e) => e.tipo === 'audio') ||
    /já terminou|Fim de/.test(enviados.map((e) => e.texto || '').join(' ')));
});

test('erro no meio guarda checkpoint e tenta de novo retoma o lote', async () => {
  const m = montarFluxo({ falharNaChamada: 2 });
  await m.fluxo.tratarLeitura(m.ctx('le o capitulo um', { temDocumento: true }));
  await confirmar(m);
  const erro = m.enviados.map((e) => e.texto || '').join('\n');
  assert.match(erro, /Não consegui gerar o áudio\. Pede para minha dona checar o que houve\. 🙄/);
  const estado = m.armazem.carregar()['grupo-clube'];
  assert.ok(estado.checkpoint);
  assert.ok(estado.checkpoint.textoFalhou.length > 0);
  m.setFalhar(0);
  m.enviados.length = 0;
  await m.fluxo.tratarLeitura(m.ctx('tenta de novo'));
  assert.ok(m.enviados.some((e) => e.tipo === 'audio'));
});

test('parar cancela checkpoint; correcao vira comando', async () => {
  const m = montarFluxo({ falharNaChamada: 1 });
  await m.fluxo.tratarLeitura(m.ctx('le o capitulo um', { temDocumento: true }));
  await confirmar(m);
  assert.ok(m.armazem.carregar()['grupo-clube'].checkpoint);
  await m.fluxo.tratarLeitura(m.ctx('eu quis dizer pode parar'));
  assert.strictEqual(m.armazem.carregar()['grupo-clube'].checkpoint, undefined);
});

test('resposta curta citada sai falada no Antonio; voz fora cai em texto', async () => {
  const m = montarFluxo();
  await m.fluxo.tratarLeitura(m.ctx('manda em audio',
    { textoCitado: 'A capital da Australia e Canberra.' }));
  assert.ok(m.enviados.some((e) => e.tipo === 'audio'));
  assert.ok(m.vozesUsadas.every((v) => v === 'pt-BR-AntonioNeural'));

  const m2 = montarFluxo({ falharNaChamada: 1 });
  await m2.fluxo.tratarLeitura(m2.ctx('le isso',
    { textoCitado: 'Texto citado pra ouvir.' }));
  assert.match(m2.enviados.map((e) => e.texto || '').join('\n'),
    /Não consegui gerar o áudio[\s\S]*Texto citado pra ouvir/);
});

// Print da Lu 2026-12-25 17:06: "leia o primeiro capitulo desse
// livro mandando em audio" comecou o documento inteiro (45 partes).
test('primeiro capitulo (frase do print): le so o capitulo 1 e anuncia', async () => {
  const m = montarFluxo();
  await m.fluxo.tratarLeitura(m.ctx(
    'Eu quero que você leia o primeiro capítulo desse livro mandando em áudio',
    { temDocumento: true }));
  assert.match(m.enviados.map((e) => e.texto || '').join('\n'),
    /Vou começar uma sequência de \d+ áudios[\s\S]*capítulo 1/);
  const lido = partesTexto(m);
  await confirmar(m);
  const textos = m.enviados.map((e) => e.texto || '').join('\n');
  assert.match(textos, /Lendo o capítulo 1 em áudio, parte 1 de \d+\./);
  assert.match(lido, /MARCADOR-UM/);
  assert.ok(!lido.includes('MARCADOR-DOIS'), 'vazou capitulo 2');
  assert.ok(!lido.includes('MARCADOR-TRES'), 'vazou capitulo 3');
  assert.ok(m.enviados.some((e) => e.tipo === 'audio'));
});

test('segundo capitulo e capitulo terceiro leem so a fatia pedida', async () => {
  for (const [pedido, marcador, anuncio] of [
    ['le o segundo capitulo pra gente', 'MARCADOR-DOIS', /Lendo o capítulo 2 em áudio/],
    ['le o capitulo terceiro pra gente', 'MARCADOR-TRES', /Lendo o capítulo 3 em áudio/]
  ]) {
    const m = montarFluxo();
    await m.fluxo.tratarLeitura(m.ctx(pedido, { temDocumento: true }));
    const lido = partesTexto(m);
    await confirmar(m);
    assert.match(m.enviados.map((e) => e.texto || '').join('\n'), anuncio);
    assert.match(lido, new RegExp(marcador));
    for (const outro of ['MARCADOR-UM', 'MARCADOR-DOIS', 'MARCADOR-TRES']) {
      if (outro !== marcador) assert.ok(!lido.includes(outro), 'vazou ' + outro);
    }
  }
});

test('capitulo inexistente avisa honesto e nao le o documento inteiro', async () => {
  const m = montarFluxo();
  await m.fluxo.tratarLeitura(m.ctx('le o décimo capítulo pra gente',
    { temDocumento: true }));
  assert.strictEqual(m.enviados.filter((e) => e.tipo === 'audio').length, 0);
  assert.match(m.enviados.map((e) => e.texto || '').join('\n'),
    /Não localizei o capítulo 10[\s\S]*não vou ler o documento inteiro fingindo/);
});

test('leia esse livro pra mim comeca pelo capitulo um; inteiro so explicito', async () => {
  const m = montarFluxo();
  await m.fluxo.tratarLeitura(m.ctx('leia esse livro pra mim',
    { temDocumento: true }));
  assert.match(m.enviados.map((e) => e.texto || '').join('\n'),
    /sequência de \d+ áudios[\s\S]*capítulo 1/);
  const lido = partesTexto(m);
  assert.match(lido, /MARCADOR-UM/);
  assert.ok(!lido.includes('MARCADOR-DOIS'));

  const m2 = montarFluxo();
  await m2.fluxo.tratarLeitura(m2.ctx('le esse livro inteiro pra gente',
    { temDocumento: true }));
  const tudo = partesTexto(m2);
  assert.match(tudo, /MARCADOR-UM/);
  assert.match(tudo, /MARCADOR-DOIS/);
  assert.match(tudo, /MARCADOR-TRES/);
});

test('grupo sem chamar: silencio total no orquestrador', async () => {
  const { orquestrar } = require('../core/orquestrador');
  const enviados = [];
  const sock = { sendMessage: async (d, c) => enviados.push(c) };
  await orquestrar(sock, {
    chatId: 'grupo-clube', ehGrupo: true, foiChamado: false,
    texto: 'le o capitulo um pra gente', remetente: 'x'
  }, { key: { remoteJid: 'grupo-clube' } });
  assert.strictEqual(enviados.length, 0);
});

// --- Modelo antigo da Lu (pdf.js) no desenho atual ---
test('agrupa paginas inteiras ate 1400 palavras, nunca corta pagina', () => {
  const pagina = (n, palavras) => ({
    numero: n, texto: ('palavra' + n + ' ').repeat(palavras).trim() + '.'
  });
  const livro = {
    nome: 'x', paginasReais: true,
    paginasTexto: [pagina(1, 600), pagina(2, 600), pagina(3, 1000), pagina(4, 600)]
  };
  livro.texto = livro.paginasTexto.map((p) => p.texto).join('\n');
  const partes = leituraAudio.agruparPaginasParaAudio(livro, 0, livro.texto.length);
  // 1+2 cabem (1200); 3 nao cabe com 1+2 e 3+4 estoura (1600): sozinha
  assert.deepStrictEqual(partes.map((p) => [p.paginaInicio, p.paginaFim]),
    [[1, 2], [3, 3], [4, 4]]);
  assert.ok(partes.every((p) => !p.estimada));
});

test('pagina gigante >2800 palavras divide; estimada marcada', () => {
  const texto = ('frase longa da pagina gigante aqui. '.repeat(700)).trim();
  const livro = {
    nome: 'x', paginasReais: false, texto,
    paginasTexto: [{ numero: 7, texto }]
  };
  const partes = leituraAudio.agruparPaginasParaAudio(livro, 0, texto.length);
  assert.ok(partes.length >= 3);
  assert.ok(partes.every((p) => p.paginaInicio === 7 && p.paginaFim === 7 && p.estimada));
  assert.ok(partes.every((p) => p.palavras <= 1400));
});

test('extracao guarda paginas reais pela arvore do PDF', () => {
  const stream = (conteudo) => {
    const comp = zlib.deflateSync(Buffer.from(conteudo, 'latin1'));
    return { comp, cab: '<</Length ' + comp.length + '/Filter/FlateDecode>>' };
  };
  const pagina = (texto) => 'BT /F1 12 Tf 72 720 Td (' + texto + ') Tj ET';
  const s1 = stream(pagina('Primeira pagina do livro com texto suficiente pra leitura em voz alta aqui. '.repeat(3)));
  const s2 = stream(pagina('Segunda pagina do livro tambem com texto suficiente pra leitura em voz alta. '.repeat(3)));
  const pdf = Buffer.concat([
    Buffer.from('%PDF-1.4\n' +
      '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n' +
      '2 0 obj<</Type/Pages/Kids[3 0 R 4 0 R]/Count 2>>endobj\n' +
      '3 0 obj<</Type/Page/Parent 2 0 R/Contents 5 0 R>>endobj\n' +
      '4 0 obj<</Type/Page/Parent 2 0 R/Contents 6 0 R>>endobj\n' +
      '5 0 obj' + s1.cab + 'stream\n', 'latin1'),
    s1.comp,
    Buffer.from('\nendstream endobj\n6 0 obj' + s2.cab + 'stream\n', 'latin1'),
    s2.comp,
    Buffer.from('\nendstream endobj\n%%EOF', 'latin1')
  ]);
  const livro = leituraAudio.extrairLivro(pdf, { nomeArquivo: 'livro.pdf' });
  assert.strictEqual(livro.ok, true);
  assert.strictEqual(livro.paginasReais, true);
  assert.deepStrictEqual(livro.paginasTexto.map((p) => p.numero), [1, 2]);
  assert.match(livro.paginasTexto[0].texto, /Primeira pagina/);
  assert.match(livro.paginasTexto[1].texto, /Segunda pagina/);
});

test('confirmacao negada e obrigado param; sem pendente nao sequestra', async () => {
  const m = montarFluxo();
  await m.fluxo.tratarLeitura(m.ctx('le o capitulo um', { temDocumento: true }));
  await m.fluxo.tratarLeitura(m.ctx('não'));
  assert.strictEqual(m.enviados.filter((e) => e.tipo === 'audio').length, 0);
  assert.strictEqual(m.armazem.carregar()['grupo-clube'].aguardando, undefined);
  // sem pendente, obrigado e conversa normal
  assert.strictEqual(await m.fluxo.tratarLeitura(m.ctx('obrigado')), false);
  assert.strictEqual(await m.fluxo.tratarLeitura(m.ctx('ok')), false);

  const m2 = montarFluxo();
  await m2.fluxo.tratarLeitura(m2.ctx('le o capitulo um', { temDocumento: true }));
  await m2.fluxo.tratarLeitura(m2.ctx('obrigado'));
  assert.strictEqual(m2.enviados.filter((e) => e.tipo === 'audio').length, 0);
});

test('Ok sem citar recolhe confirmacao; variantes e janela', async () => {
  // Print Lu 2026-12-27: paginas 12-15, "OK?", "Ok" so reagia 🫶.
  for (const resposta of ['Ok', 'sim', 'pode', 'manda', 'Jarvis ok']) {
    const m = montarFluxo();
    await m.fluxo.tratarLeitura(m.ctx('leia a pagina 1,2 e 3 pra mim', { temDocumento: true }));
    assert.strictEqual(m.fluxo.temConfirmacaoLeituraPendente(
      { chatId: 'grupo-clube', texto: resposta }), true, resposta);
    await m.fluxo.tratarLeitura(m.ctx(resposta));
    assert.ok(m.enviados.some((e) => e.tipo === 'audio'), resposta);
  }
  const m = montarFluxo();
  assert.strictEqual(m.fluxo.temConfirmacaoLeituraPendente(
    { chatId: 'grupo-clube', texto: 'ok' }), false, 'sem pendente nao sequestra');
  await m.fluxo.tratarLeitura(m.ctx('le o capitulo um', { temDocumento: true }));
  const dados = m.armazem.carregar();
  dados['grupo-clube'].aguardando.criadoEm = Date.now() - 6 * 60 * 60 * 1000;
  m.armazem.salvar(dados);
  assert.strictEqual(m.fluxo.temConfirmacaoLeituraPendente(
    { chatId: 'grupo-clube', texto: 'ok' }), false, 'pendente velha nao ressuscita');
});

test('pendente de confirmacao expira em 5h fixas', async () => {
  const m = montarFluxo();
  await m.fluxo.tratarLeitura(m.ctx('le o capitulo um', { temDocumento: true }));
  const dados = m.armazem.carregar();
  dados['grupo-clube'].aguardando.criadoEm = Date.now() - 6 * 60 * 60 * 1000;
  m.armazem.salvar(dados);
  await confirmar(m);
  assert.match(m.enviados.map((e) => e.texto || '').join('\n'), /expirou \(mais de 5h\)/);
  assert.strictEqual(m.enviados.filter((e) => e.tipo === 'audio').length, 0);
});

test('fim de lote pergunta aqui ou PV; manda no PV move o estado', async () => {
  const m = montarFluxo();
  const partes = Array.from({ length: 12 }, (_, i) => ({
    texto: 'Texto da parte ' + (i + 1) + ' com palavras suficientes.',
    paginaInicio: i + 1, paginaFim: i + 1, estimada: false
  }));
  m.armazem.salvar({
    'grupo-clube': {
      livro: { nome: 'livro', texto: 'x'.repeat(300), paginasTexto: [{ numero: 1, texto: 'x'.repeat(300) }] },
      titulo: '', rotulo: 'capítulo 1', partes, parte: 0
    }
  });
  await m.fluxo.tratarLeitura(m.ctx('continua a leitura'));
  assert.strictEqual(m.enviados.filter((e) => e.tipo === 'audio').length, 10);
  assert.match(m.enviados.map((e) => e.texto || '').join('\n'),
    /Mandei 10 áudio\(s\)\. Parei na página 10\. Falta 2 áudio\(s\)\. Quer que eu continue aqui ou mando o resto no seu PV\?/);
  m.enviados.length = 0;
  await m.fluxo.tratarLeitura(m.ctx('manda no pv'));
  const audiosPV = m.enviados.filter((e) => e.tipo === 'audio');
  assert.strictEqual(audiosPV.length, 2);
  assert.ok(audiosPV.every((a) => a.destino === 'pv-da-lu'));
  assert.strictEqual(m.armazem.carregar()['grupo-clube'], undefined);
  assert.ok(m.armazem.carregar()['pv-da-lu'].terminou);
});

test('pagina especifica le direto; fora do livro oferece a ultima', async () => {
  const m = montarFluxo();
  await m.fluxo.tratarLeitura(m.ctx('le a pagina 2', { temDocumento: true }));
  assert.ok(m.enviados.some((e) => e.tipo === 'audio'));
  assert.match(m.enviados.map((e) => e.texto || '').join('\n'), /página 2/);

  const m2 = montarFluxo();
  await m2.fluxo.tratarLeitura(m2.ctx('le a pagina 999', { temDocumento: true }));
  assert.match(m2.enviados.map((e) => e.texto || '').join('\n'),
    /Esse livro só tem \d+ páginas, quer a última\?/);
  assert.strictEqual(m2.enviados.filter((e) => e.tipo === 'audio').length, 0);
  await confirmar(m2);
  assert.ok(m2.enviados.some((e) => e.tipo === 'audio'));
});

test('transcreve pagina em texto e analisa comigo cita a pagina', async () => {
  const m = montarFluxo();
  await m.fluxo.tratarLeitura(m.ctx('transcreve a pagina 2', { temDocumento: true }));
  assert.strictEqual(m.enviados.filter((e) => e.tipo === 'audio').length, 0);
  assert.match(m.enviados.map((e) => e.texto || '').join('\n'), /transcrição da página 2/);

  await m.fluxo.tratarLeitura(m.ctx('analisa comigo a pagina 2'));
  assert.match(m.promptsAnalise[0], /página 2/);
  assert.match(m.promptsAnalise[0], /ponto principal, argumento, exemplo/);
  assert.match(m.enviados.map((e) => e.texto || '').join('\n'),
    /análise da página 2[\s\S]*Ponto principal/);
});

test('correcao apaga a versao errada da sequencia', async () => {
  const m = montarFluxo();
  await m.fluxo.tratarLeitura(m.ctx('le o segundo capitulo', { temDocumento: true }));
  assert.match(partesTexto(m), /MARCADOR-DOIS/);
  await m.fluxo.tratarLeitura(m.ctx('eu quis dizer le o primeiro capitulo'));
  const lido = partesTexto(m);
  assert.match(lido, /MARCADOR-UM/);
  assert.ok(!lido.includes('MARCADOR-DOIS'));
  assert.match(m.enviados.map((e) => e.texto || '').join('\n'), /capítulo 1/);
});

test('perguntou por audio, responde com audio (regra da Lu)', () => {
  const fs = require('fs');
  const orq = fs.readFileSync(require('path').join(__dirname, '..', 'core', 'orquestrador.js'), 'utf8');
  assert.match(orq, /comandoVoz: true,\s*\n(?:.*\n)*?\s*responderEmAudio: true/);
});

test('fala Cap 1 / primeiro capitulo por audio e leitura, nao resumo', () => {
  const { fluxo } = montarFluxo();
  assert.strictEqual(fluxo.analisarPedidoLeitura('Fala o primeiro capítulo do livro por audio').acao, 'ler');
  assert.strictEqual(fluxo.analisarPedidoLeitura('Fala o Cap 1 do livro').acao, 'ler');
  assert.strictEqual(fluxo.analisarPedidoLeitura('Fala do que se trata o capitulo 1'), null);
  const { detectarPedidoSecao } = require('../servicos/resumo-estudo');
  assert.strictEqual(detectarPedidoSecao('Fala o Cap. 1 do livro').numero, '1');
});

test('capitulo so com numero sozinho e sem titulos: fatia do capitulo 1', () => {
  const corpo = 'Era uma vez uma historia longa. '.repeat(60);
  const livro = { nome: 'Livro', texto: 'Capa\n1\n' + corpo + '\n2\n' + corpo,
    paginas: 3, paginasReais: true,
    paginasTexto: [{ numero: 1, texto: 'Capa' },
      { numero: 2, texto: '1\n' + corpo }, { numero: 3, texto: '2\n' + corpo }] };
  const fatia = leituraAudio.fatiaParaLeitura(livro, 'capitulo 1');
  assert.ok(!fatia.naoLocalizado);
  assert.match(fatia.trecho, /Era uma vez/);
  const semTitulos = { nome: 'Livro', texto: 'Capa curta\n' + corpo,
    paginas: 2, paginasReais: true,
    paginasTexto: [{ numero: 1, texto: 'Capa curta' }, { numero: 2, texto: corpo }] };
  const inicio = leituraAudio.fatiaInicioLivro(semTitulos);
  assert.strictEqual(inicio.rotulo, 'capítulo 1');
  assert.match(inicio.trecho, /Era uma vez/);
  assert.doesNotMatch(inicio.trecho, /Capa curta/);
});

test('documento sozinho no PV pergunta acao pronta sem modelo', () => {
  const orq = fs.readFileSync(path.join(__dirname, '..', 'core', 'orquestrador.js'), 'utf8');
  assert.match(orq, /temDocumento && !String\(dados\.texto/);
  assert.match(orq, /leia o capítulo 1 em áudio, resuma, ou analise comigo/);
});

test('marcador real Cap. 1 pagina 12/407, fim no Cap. 2', () => {
  const corpo1 = 'Comeco do capitulo um da historia. '.repeat(50);
  const corpo2 = 'Comeco do capitulo dois diferente. '.repeat(50);
  const frente = 'Pagina de rosto e sumario. '.repeat(10);
  const livro = { nome: 'Livro', paginas: 407, paginasReais: true,
    texto: frente + '\nCap. 1\n' + corpo1 + '\nCap. 2\n' + corpo2,
    paginasTexto: [{ numero: 11, texto: frente },
      { numero: 12, texto: 'Cap. 1\n' + corpo1 },
      { numero: 20, texto: 'Cap. 2\n' + corpo2 }] };
  const fatia = leituraAudio.fatiaParaLeitura(livro, 'Fala o Cap 1 do livro');
  assert.ok(!fatia.naoLocalizado);
  assert.match(fatia.trecho, /capitulo um/);
  assert.doesNotMatch(fatia.trecho, /capitulo dois/);
  for (const marcador of ['Capítulo 1', 'Capitulo 1', 'Cap.1']) {
    const l2 = { ...livro, texto: livro.texto.replace('Cap. 1', marcador) };
    assert.ok(!leituraAudio.fatiaParaLeitura(l2, 'capitulo 1').naoLocalizado, marcador);
  }
});

test('quantidade e intervalo de paginas: detector numero palavra e digito', () => {
  const { fluxo } = montarFluxo();
  assert.deepStrictEqual(
    fluxo.analisarPedidoLeitura('Jarvis lê cinco páginas a partir da página 20'),
    { acao: 'ler-paginas', quantidade: 5, inicio: 20 });
  assert.deepStrictEqual(
    fluxo.analisarPedidoLeitura('Jarvis lê da página sete a página 14'),
    { acao: 'ler-paginas', inicio: 7, fim: 14 });
  assert.deepStrictEqual(
    fluxo.analisarPedidoLeitura('le 5 paginas desde a pagina vinte e um'),
    { acao: 'ler-paginas', quantidade: 5, inicio: 21 });
  assert.strictEqual(fluxo.analisarPedidoLeitura('le a pagina vinte').pagina, 20);
  assert.strictEqual(fluxo.analisarPedidoLeitura('esse livro tem cinco paginas'), null);
  assert.strictEqual(fluxo.analisarPedidoLeitura('resume cinco paginas'), null);
});

test('intervalo variantes do/da X ao/a/ate Y (print Lu 2026-12-27)', async () => {
  const m = montarFluxo();
  const casos = [
    'Agora le as paginas do 15 ao 19',
    'le as páginas da 15 a 19',
    'continua nas paginas 15 ate 19',
    'le paginas quinze ao dezenove',
    'leia as paginas 15-19',
    'segue do 15 ao 19 nas paginas',
    'le da pagina 15 ao 19'
  ];
  for (const caso of casos) {
    assert.deepStrictEqual(m.fluxo.analisarPedidoLeitura(caso),
      { acao: 'ler-paginas', inicio: 15, fim: 19 }, caso);
  }
  // Sem verbo de leitura ou resumo nao sequestra.
  assert.strictEqual(m.fluxo.analisarPedidoLeitura('esse livro tem paginas do 15 ao 19'), null);
  assert.strictEqual(m.fluxo.analisarPedidoLeitura('resume as paginas do 15 ao 19'), null);
  assert.strictEqual(m.fluxo.analisarPedidoLeitura('vai do 15 ao 19'), null);
  // Fluxo inteiro: confirma sequencia 15 a 19 e le so essas.
  semearLivro30(m);
  await m.fluxo.tratarLeitura(m.ctx('Agora le as paginas do 15 ao 19'));
  assert.strictEqual(m.armazem.carregar()['grupo-clube'].rotulo, 'páginas 15 a 19');
  await confirmar(m);
  const falado = m.textosSintetizados.join('\n');
  assert.match(falado, /PAGINA-15/);
  assert.match(falado, /PAGINA-19/);
  assert.doesNotMatch(falado, /PAGINA-14|PAGINA-20/);
});

function semearLivro30(m) {
  const paginasTexto = Array.from({ length: 30 }, (_, i) => ({
    numero: i + 1,
    texto: 'PAGINA-' + (i + 1) + ' ' + ('conteudo da pagina numero ' + (i + 1) + '. ').repeat(20)
  }));
  m.armazem.salvar({
    'grupo-clube': {
      livro: { nome: 'Livro Teste', texto: paginasTexto.map((p) => p.texto).join('\n'),
        paginasTexto, paginas: 30, paginasReais: true },
      titulo: '', rotulo: '', partes: [], parte: 0
    }
  });
}

test('le cinco paginas a partir da 20: paginas inteiras e marcador', async () => {
  const m = montarFluxo();
  semearLivro30(m);
  await m.fluxo.tratarLeitura(m.ctx('Jarvis lê cinco páginas a partir da página 20'));
  const estado = m.armazem.carregar()['grupo-clube'];
  assert.strictEqual(estado.rotulo, 'páginas 20 a 24');
  await confirmar(m);
  assert.ok(m.enviados.some((e) => e.tipo === 'audio'));
  const falado = m.textosSintetizados.join('\n');
  assert.match(falado, /PAGINA-20/);
  assert.match(falado, /PAGINA-24/);
  assert.doesNotMatch(falado, /PAGINA-19|PAGINA-25/);
  assert.match(m.enviados.map((e) => e.texto || '').join('\n'), /Parei na página 24/);
});

test('intervalo invertido pergunta; alem do fim avisa e le ate a ultima', async () => {
  const m = montarFluxo();
  semearLivro30(m);
  await m.fluxo.tratarLeitura(m.ctx('Jarvis lê da página 14 a página sete'));
  assert.match(m.enviados.map((e) => e.texto || '').join('\n'),
    /Quer que eu leia da página 7 até a página 14\?/);
  assert.strictEqual(m.enviados.filter((e) => e.tipo === 'audio').length, 0);
  await confirmar(m);
  assert.strictEqual(m.armazem.carregar()['grupo-clube'].rotulo, 'páginas 7 a 14');

  const m2 = montarFluxo();
  semearLivro30(m2);
  await m2.fluxo.tratarLeitura(m2.ctx('le dez paginas a partir da pagina 25'));
  assert.match(m2.enviados.map((e) => e.texto || '').join('\n'),
    /só tem 30 páginas, então leio da página 25 até a última/);
  assert.strictEqual(m2.armazem.carregar()['grupo-clube'].rotulo, 'páginas 25 a 30');
});

test('lista de paginas 1,2 e 3 e por extenso (print Lu 2026-12-27)', async () => {
  const m = montarFluxo();
  assert.deepStrictEqual(
    m.fluxo.analisarPedidoLeitura('Leia a página 1,2 e 3 pra mim'),
    { acao: 'ler-paginas', lista: [1, 2, 3] });
  assert.deepStrictEqual(
    m.fluxo.analisarPedidoLeitura('le as paginas um, dois e tres'),
    { acao: 'ler-paginas', lista: [1, 2, 3] });
  semearLivro30(m);
  await m.fluxo.tratarLeitura(m.ctx('Leia a página 1,2 e 3 pra mim'));
  const estado = m.armazem.carregar()['grupo-clube'];
  assert.strictEqual(estado.rotulo, 'páginas 1, 2 e 3');
  await confirmar(m);
  const falado = m.textosSintetizados.join('\n');
  assert.match(falado, /PAGINA-1/);
  assert.match(falado, /PAGINA-3/);
  assert.doesNotMatch(falado, /PAGINA-4/);
});

test('PDF grande ilustrado acima de 20MB extrai sem decodificar imagem', () => {
  const textoPagina = (n) => 'Pagina ' + n + ' do manual de animacao com texto legivel. '.repeat(30);
  const conteudo = (n) => zlib.deflateSync(Buffer.from(
    'BT /F1 12 Tf 72 720 Td (' + textoPagina(n) + ') Tj ET', 'latin1'));
  const imagem = Buffer.alloc(26 * 1024 * 1024, 0x61); // > teto antigo de 20MB
  const partes = [Buffer.from('%PDF-1.4\n', 'latin1')];
  const obj = (num, dic, stream) => {
    partes.push(Buffer.from(num + ' 0 obj<<' + dic + '>>', 'latin1'));
    if (stream) {
      partes.push(Buffer.from('stream\n', 'latin1'), stream,
        Buffer.from('\nendstream', 'latin1'));
    }
    partes.push(Buffer.from(' endobj\n', 'latin1'));
  };
  obj(1, '/Type/Catalog/Pages 2 0 R');
  obj(2, '/Type/Pages/Kids[3 0 R 4 0 R 5 0 R]/Count 3');
  obj(3, '/Type/Page/Parent 2 0 R/Contents 6 0 R');
  obj(4, '/Type/Page/Parent 2 0 R/Contents 7 0 R');
  obj(5, '/Type/Page/Parent 2 0 R/Contents 8 0 R');
  [6, 7, 8].forEach((num, i) => {
    const c = conteudo(i + 1);
    obj(num, '/Length ' + c.length + '/Filter/FlateDecode', c);
  });
  obj(9, '/Type/XObject/Subtype/Image/Width 2000/Height 2000' +
    '/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ' + imagem.length,
    imagem);
  partes.push(Buffer.from('%%EOF', 'latin1'));
  const pdf = Buffer.concat(partes);
  assert.ok(pdf.length > 20 * 1024 * 1024);
  assert.ok(pdf.length < leituraAudio.LIMITE_BYTES_LIVRO);
  const livro = leituraAudio.extrairLivro(pdf, { nomeArquivo: 'manual.pdf' });
  assert.strictEqual(livro.ok, true, livro.motivo);
  assert.strictEqual(livro.paginas, 3);
  assert.match(livro.paginasTexto[0].texto, /Pagina 1 do manual/);
  assert.match(livro.paginasTexto[2].texto, /Pagina 3 do manual/);
});

// Print Lu 2027-01-01: citando mensagem dele (ou de qualquer autor)
// "Lê em audio" caia na recusa factual. Variantes de formato com
// citada falam o texto citado no Antonio, sem fonte/recusa.
test('le/fala/responde isso em audio citado: audio-curto sem pergunta', () => {
  const { fluxo } = montarFluxo();
  for (const pedido of ['Lê em audio', 'le isso em audio', 'fala isso em audio',
    'responde em audio', 'leia em áudio', 'Jarves, lê em audio']) {
    const p = fluxo.analisarPedidoLeitura(pedido);
    assert.strictEqual(p && p.acao, 'audio-curto', pedido);
    assert.strictEqual(p.pergunta, '', pedido);
  }
});

test('texto citado longo: fala todas as partes, sem truncar silencioso', async () => {
  const m = montarFluxo();
  const longo = ('Frase longa do texto citado para ouvir inteira. '.repeat(900)) +
    'MARCADOR-FINAL do texto.';
  await m.fluxo.tratarLeitura(m.ctx('Lê em audio', { textoCitado: longo }));
  const audios = m.enviados.filter((e) => e.tipo === 'audio');
  assert.ok(audios.length > 3, 'partes: ' + audios.length);
  assert.ok(m.textosSintetizados.join(' ').includes('MARCADOR-FINAL'));
  assert.ok(m.vozesUsadas.every((v) => v === 'pt-BR-AntonioNeural'));
});
