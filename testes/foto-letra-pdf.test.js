// Foto/print "letra dessa musica", PDF timeout/retry, "tenta de novo"
// citando falha e documento PDF no WhatsApp. Tudo mockado.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

process.env.DONA_NUMERO = '5511999990002';
process.env.DONA_NOME = 'Luares';
process.env.JARVES_MEMORIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-foto-letra-'));
process.env.RAPIDAPI_KEY = 'chave-teste';
process.env.RAPIDAPI_HOST_MP3 = 'mp3-teste.p.rapidapi.com';
process.env.RAPIDAPI_URL_MP3 = 'https://mp3-teste.p.rapidapi.com/dl';
process.env.GROQ_API_KEY = 'groq-teste';
delete process.env.RAPIDAPI_HOST_SEARCH;
delete process.env.RAPIDAPI_URL_SEARCH;

const letra = require('../servicos/letra');
const busca = require('../apis/busca');
const foto = require('../servicos/foto');
const { lerLink, TIMEOUT_PADRAO_MS } = require('../servicos/leituraLink');
const { resumirBuffer } = require('../servicos/resumoEstudo');

const TEXTO_LONGO = ('O estudo analisou dados de campo durante dois anos e concluiu que o metodo funciona bem. ').repeat(6);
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
const resolver = async () => [{ address: '93.184.216.34', family: 4 }];

test('dessa/essa sozinho nunca e nome de musica', () => {
  assert.strictEqual(letra.extrairNomeLetra('Manda a letra dessa musica', busca.limparNome), '');
  assert.strictEqual(busca.limparNome('baixa essa musica'), '');
  assert.strictEqual(busca.limparNome('manda o mp3 dessa'), '');
  assert.strictEqual(letra.extrairNomeLetra('manda a letra dessa musica Evidencias', busca.limparNome), 'evidencias');
  assert.deepStrictEqual(
    foto.parsearMusicaDaFoto('{"titulo":"Somewhere Over The Rainbow","artista":"Israel Kamakawiwoole"}'),
    { titulo: 'Somewhere Over The Rainbow', artista: 'Israel Kamakawiwoole', nome: 'Somewhere Over The Rainbow Israel Kamakawiwoole' });
  assert.strictEqual(foto.parsearMusicaDaFoto('Nao consegui ler a foto.'), null);
});

test('PDF: timeout padrao 120s e retry automatico 1x', async () => {
  assert.strictEqual(TIMEOUT_PADRAO_MS, 120000);
  let chamadas = 0;
  const transporte = async () => {
    chamadas++;
    if (chamadas === 1) return { status: 0, headers: {}, corpo: Buffer.alloc(0), timeout: true };
    return { status: 200, headers: { 'content-type': 'application/pdf' }, corpo: pdfComTexto(TEXTO_LONGO) };
  };
  const leitura = await lerLink('https://exemplo.com/tcc.pdf', { resolver, transporte });
  assert.strictEqual(leitura.ok, true);
  assert.strictEqual(chamadas, 2);
  // Timeout nas duas: desiste honesto, sem loop.
  let chamadas2 = 0;
  const leitura2 = await lerLink('https://exemplo.com/tcc.pdf', {
    resolver,
    transporte: async () => { chamadas2++; return { status: 0, headers: {}, corpo: Buffer.alloc(0), timeout: true }; }
  });
  assert.strictEqual(leitura2.motivo, 'timeout');
  assert.strictEqual(chamadas2, 2);
});

test('documento PDF: resume e nao retem texto bruto', async () => {
  const r = await resumirBuffer(pdfComTexto(TEXTO_LONGO), {
    mimetype: 'application/pdf', nomeArquivo: 'tcc.pdf',
    gerarResumo: async (prompt) => prompt.includes('metodo funciona') ? 'RESUMO OK' : 'SEM BASE'
  });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.resumo, 'RESUMO OK');
  assert.deepStrictEqual(r.trechosBase, []);
  assert.strictEqual(r.promptEstrito, '');
  const scan = await resumirBuffer(Buffer.from('%PDF-1.4 sem texto'), { gerarResumo: async () => 'x' });
  assert.strictEqual(scan.ok, false);
  assert.match(scan.aviso, /escaneado|nao tem texto/);
});

test('ponta a ponta: print letra, sem foto pergunta, nome explicito vence, tenta de novo e documento', async () => {
  function stub(caminho, exports) {
    const resolvido = require.resolve(caminho);
    require.cache[resolvido] = { id: resolvido, filename: resolvido, loaded: true, exports };
  }
  stub('../core/llm', { responder: async (prompt) => String(prompt).includes('metodo funciona') ? 'Resumo do documento.' : 'Resposta normal.' });
  const janela = [];
  stub('../ferramentas/memoria/curta', {
    buscarJanela: () => janela, buscar: () => [], adicionarTroca: () => ({ ok: true }),
    limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
  });
  stub('../ferramentas/memoria/fatos', {
    buscarDisputaAtiva: () => null, buscarFatos: () => [], salvarFato: () => ({ ok: false }),
    limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
  });
  stub('../ferramentas/memoria/temas', {
    buscarResumo: () => '', buscarTemas: () => ({}), registrarFatoAprovado: () => ({ ok: true }),
    sincronizarComFatos: () => ({ ok: true }), limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
  });
  delete require.cache[require.resolve('../core/orquestrador')];
  const { orquestrar, ehTentaDeNovoResumo, resolverAlvoResumo } = require('../core/orquestrador');
  const { lerMensagem, definirInicio } = require('../whatsapp/leitor');
  definirInicio(Date.now() - 60000);

  // tenta de novo: alvo e o ultimo pedido com link da janela
  const dadosRetry = { texto: 'tenta de novo', textoCitado: 'Esse link demorou demais pra abrir. Tenta de novo daqui a pouco. 🙄' };
  assert.strictEqual(ehTentaDeNovoResumo(dadosRetry), true);
  assert.strictEqual(ehTentaDeNovoResumo({ texto: 'tenta de novo', textoCitado: 'oi' }), false);
  const alvo = resolverAlvoResumo(dadosRetry, [
    { quem: 'user', texto: 'Jarv resume pra mim https://exemplo.com/tcc.pdf' },
    { quem: 'bot', texto: 'Esse link demorou demais pra abrir.' }
  ]);
  assert.strictEqual(alvo.entrada, 'https://exemplo.com/tcc.pdf');

  const chamadas = [];
  let visaoResposta = '{"titulo":"Somewhere Over The Rainbow","artista":"Israel Kamakawiwoole"}';
  const fetchOriginal = global.fetch;
  global.fetch = async (url, opcoes = {}) => {
    const u = new URL(String(url));
    chamadas.push({ host: u.hostname, caminho: u.pathname, query: u.searchParams.get('query') || '' });
    if (u.pathname === '/youtube/search') {
      const q = u.searchParams.get('query') || '';
      const resultados = q.includes('rainbow')
        ? [{ videoId: 'aaaaaaaaaaa', title: 'Somewhere Over The Rainbow', channelTitle: 'Israel Kamakawiwoole - Topic', duration: '3:47', viewCount: 90000000 }]
        : q.includes('evidencias')
          ? [{ videoId: 'bbbbbbbbbbb', title: 'Evidências', channelTitle: 'Chitãozinho & Xororó - Topic', duration: '4:45', viewCount: 50000000 }]
          : [];
      return { ok: true, status: 200, json: async () => ({ results: resultados }) };
    }
    if (u.hostname === 'mp3-teste.p.rapidapi.com') {
      return { ok: true, status: 200, json: async () => ({ link: 'http://93.184.216.34/audio.mp3', title: 'Musica' }) };
    }
    if (u.hostname === '93.184.216.34') {
      const buffer = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(100)]);
      return { ok: true, status: 200, headers: { get: () => 'audio/mpeg' },
        arrayBuffer: async () => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.length) };
    }
    if (u.hostname === 'api.groq.com' && u.pathname === '/openai/v1/audio/transcriptions') {
      return { ok: true, status: 200, json: async () => ({ language: 'english', text: 'Somewhere over the rainbow way up high', segments: [{ text: 'Somewhere over the rainbow' }, { text: 'way up high' }] }) };
    }
    if (u.hostname === 'api.groq.com' && u.pathname === '/openai/v1/chat/completions') {
      const corpo = JSON.parse(opcoes.body || '{}');
      const ehVisao = JSON.stringify(corpo).includes('image_url');
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: ehVisao ? visaoResposta : 'traducao' } }] }) };
    }
    throw new Error('fetch nao mockado: ' + u.hostname + u.pathname);
  };

  const GRUPO = 'grupo@g.us';
  const PN = '5511999990001@s.whatsapp.net';
  function sockFalso(enviadas) {
    return {
      user: { id: '5511999990099@s.whatsapp.net', lid: '999999999999999@lid' },
      signalRepository: { lidMapping: { getPNForLID: async () => null } },
      groupMetadata: async () => ({ participants: [] }),
      downloadMediaMessage: async (msg) => {
        if (msg.message.documentMessage) return pdfComTexto(TEXTO_LONGO);
        return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
      },
      sendMessage: async (destino, conteudo) => { enviadas.push({ destino, conteudo }); return {}; }
    };
  }
  async function enviar(message, id) {
    const enviadas = [];
    const sock = sockFalso(enviadas);
    const msg = { key: { remoteJid: GRUPO, id, participant: PN, participantAlt: PN },
      pushName: 'Pessoa', messageTimestamp: Math.floor(Date.now() / 1000), message };
    const dados = lerMensagem(sock, msg, { paraJanela: true });
    await orquestrar(sock, dados, msg);
    return enviadas.map((x) => x.conteudo.text || '').filter(Boolean);
  }
  const fotoMsg = (legenda) => ({ imageMessage: { caption: legenda, mimetype: 'image/jpeg' } });

  try {
    // Print + "letra dessa musica": le a foto, busca Rainbow, nao "dessa".
    const e1 = await enviar(fotoMsg('Jarves, manda a letra dessa musica'), 'f1');
    assert.ok(e1.some((t) => t.includes('Somewhere Over The Rainbow')), e1.join('|'));
    assert.ok(chamadas.some((c) => c.caminho === '/youtube/search' && c.query.includes('rainbow')), JSON.stringify(chamadas));
    assert.ok(!chamadas.some((c) => c.query.trim() === 'dessa'), 'nunca busca dessa');

    // Sem foto e sem nome: pergunta, nao busca.
    const buscasAntes = chamadas.filter((c) => c.caminho === '/youtube/search').length;
    const e2 = await enviar({ extendedTextMessage: { text: 'Jarves, manda a letra dessa musica', contextInfo: { mentionedJid: [] } } }, 'f2');
    assert.ok(e2.some((t) => t.includes('Manda o nome da música')), e2.join('|'));
    assert.strictEqual(chamadas.filter((c) => c.caminho === '/youtube/search').length, buscasAntes);

    // Foto ilegivel: pergunta honesto.
    visaoResposta = '{"titulo":"","artista":""}';
    const e3 = await enviar(fotoMsg('Jarves, manda a letra dessa musica'), 'f3');
    assert.ok(e3.some((t) => t.includes('Não consegui ler o nome')), e3.join('|'));
    visaoResposta = '{"titulo":"Somewhere Over The Rainbow","artista":"Israel"}';

    // Nome explicito na legenda vence a foto (sem chamar visao).
    const visoesAntes = chamadas.filter((c) => c.caminho === '/openai/v1/chat/completions').length;
    const e4 = await enviar(fotoMsg('Jarves, manda a letra dessa musica Evidencias Chitaozinho'), 'f4');
    assert.ok(e4.some((t) => t.includes('Evidências')), e4.join('|'));
    assert.strictEqual(chamadas.filter((c) => c.caminho === '/openai/v1/chat/completions').length, visoesAntes);

    // Documento PDF + "resume isso": resume o arquivo.
    const e5 = await enviar({ documentMessage: { caption: 'Jarves, resume isso', mimetype: 'application/pdf', fileName: 'tcc.pdf' } }, 'f5');
    assert.ok(e5.some((t) => t.includes('Resumo do documento')), e5.join('|'));
  } finally {
    global.fetch = fetchOriginal;
  }
});
