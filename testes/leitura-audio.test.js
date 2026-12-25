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
  let falharNaChamada = opcoes.falharNaChamada || 0;
  let chamadas = 0;
  const fluxo = criarFluxoLeitura({
    textoUtil,
    responder: async (sock, dados, texto) => { enviados.push({ tipo: 'texto', texto }); },
    enviarTextoUnico: async (sock, destino, texto) => { enviados.push({ tipo: 'texto', texto }); },
    salvarTrocaCurta: () => {},
    pegarMsgDocumentoCitada: () => null,
    pegarDocumentoRecente: () => null,
    baixarBufferDocumento: async () => livroPdf(),
    logChamada: { marcarErroFatal: () => {} },
    ehCorrecao, extrairCorrecao,
    armazemLeitura: armazem,
    sintetizar: async (texto, opts) => {
      chamadas++;
      vozesUsadas.push(opts && opts.voz);
      if (falharNaChamada && chamadas === falharNaChamada) throw new Error('voz caiu');
      return Buffer.from('MP3:' + texto.slice(0, 20));
    }
  });
  const sock = {
    sendMessage: async (destino, conteudo) => {
      enviados.push(conteudo.audio
        ? { tipo: 'audio', ptt: conteudo.ptt, mimetype: conteudo.mimetype }
        : { tipo: 'texto', texto: conteudo.text });
    }
  };
  const ctx = (texto, extras = {}) => ({
    sock,
    dados: { chatId: 'grupo-clube', ehGrupo: true, foiChamado: true, texto, ...extras },
    msgOriginal: { key: { remoteJid: 'grupo-clube' } },
    concluirAmpulheta: async () => {}
  });
  return { fluxo, enviados, vozesUsadas, ctx, armazem,
    setFalhar: (n) => { falharNaChamada = n; } };
}

test('detector: comandos claros entram, conversa nao', () => {
  const { fluxo } = montarFluxo();
  assert.strictEqual(fluxo.analisarPedidoLeitura('Jarves, le o capitulo um pra gente').acao, 'ler');
  assert.strictEqual(fluxo.analisarPedidoLeitura('continua a leitura').acao, 'continuar');
  assert.strictEqual(fluxo.analisarPedidoLeitura('onde a gente parou na leitura?').acao, 'onde-parou');
  assert.strictEqual(fluxo.analisarPedidoLeitura('pode parar').acao, 'parar');
  assert.strictEqual(fluxo.analisarPedidoLeitura('tenta de novo').acao, 'tentar-de-novo');
  assert.strictEqual(fluxo.analisarPedidoLeitura('manda em audio: qual a capital?').pergunta, 'qual a capital');
  assert.strictEqual(fluxo.analisarPedidoLeitura('esse livro e muito bom'), null);
  assert.strictEqual(fluxo.analisarPedidoLeitura('resume o capitulo um'), null);
});

test('capitulo um por extenso: lote com legenda de paginas, voz Francisca', async () => {
  const { fluxo, enviados, vozesUsadas, ctx } = montarFluxo();
  const tratou = await fluxo.tratarLeitura(ctx('Jarves, le o capitulo um pra gente',
    { temDocumento: true }));
  assert.strictEqual(tratou, true);
  const audios = enviados.filter((e) => e.tipo === 'audio');
  assert.ok(audios.length >= 1 && audios.length <= 10);
  assert.ok(audios.every((a) => a.ptt && a.mimetype === 'audio/mpeg'));
  assert.ok(vozesUsadas.every((v) => v === 'pt-BR-FranciscaNeural'));
  const legendas = enviados.filter((e) => /Áudio \d+, páginas \d+ a \d+\. Parei na página \d+\./.test(e.texto || ''));
  assert.strictEqual(legendas.length, audios.length);
});

test('continua do marcador e onde parou responde', async () => {
  const { fluxo, enviados, ctx } = montarFluxo();
  await fluxo.tratarLeitura(ctx('le o capitulo um', { temDocumento: true }));
  enviados.length = 0;
  await fluxo.tratarLeitura(ctx('onde a gente parou na leitura?'));
  assert.match(enviados[0].texto, /parte \d+ de \d+/);
  enviados.length = 0;
  await fluxo.tratarLeitura(ctx('continua a leitura'));
  assert.ok(enviados.some((e) => e.tipo === 'audio') ||
    /já terminou|Fim de/.test(enviados.map((e) => e.texto || '').join(' ')));
});

test('erro no meio guarda checkpoint e tenta de novo retoma o lote', async () => {
  const m = montarFluxo({ falharNaChamada: 2 });
  await m.fluxo.tratarLeitura(m.ctx('le o capitulo um', { temDocumento: true }));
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
  const textos = m.enviados.map((e) => e.texto || '').join('\n');
  assert.match(textos, /Lendo o capítulo 1 em áudio, parte 1 de \d+\./);
  const estado = m.armazem.carregar()['grupo-clube'];
  const lido = estado.partes.join('\n');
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
    assert.match(m.enviados.map((e) => e.texto || '').join('\n'), anuncio);
    const lido = m.armazem.carregar()['grupo-clube'].partes.join('\n');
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

test('leitura geral inalterada: livro inteiro, anuncio sem capitulo', async () => {
  const m = montarFluxo();
  await m.fluxo.tratarLeitura(m.ctx('le esse livro pra gente',
    { temDocumento: true }));
  assert.match(m.enviados.map((e) => e.texto || '').join('\n'),
    /Lendo em áudio, parte 1 de \d+\./);
  const lido = m.armazem.carregar()['grupo-clube'].partes.join('\n');
  assert.match(lido, /MARCADOR-UM/);
  assert.match(lido, /MARCADOR-DOIS/);
  assert.match(lido, /MARCADOR-TRES/);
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
