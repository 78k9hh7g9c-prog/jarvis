// Testes da letra de musica por nome: so texto pro usuario, audio so
// interno pra transcrever (API MP3 do env + Groq Whisper), traducao
// opcional pra portugues sem re-buscar/re-transcrever.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DONA_NUMERO = '5511999990002';
process.env.DONA_NOME = 'Luares';
process.env.JARVES_MEMORIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-letra-'));
process.env.RAPIDAPI_KEY = 'chave-teste';
process.env.RAPIDAPI_HOST_MP3 = 'mp3-teste.p.rapidapi.com';
process.env.RAPIDAPI_URL_MP3 = 'https://mp3-teste.p.rapidapi.com/dl';
process.env.GROQ_API_KEY = 'groq-teste';
delete process.env.RAPIDAPI_HOST_SEARCH;
delete process.env.RAPIDAPI_URL_SEARCH;

const letra = require('../servicos/letra');
const busca = require('../apis/busca');

test('gatilhos de letra e traducao, sem roubar conversa comum', () => {
  assert.deepStrictEqual(letra.analisarPedidoLetra('Jarves, manda a letra de Evidências'), { querTraducao: false });
  assert.deepStrictEqual(letra.analisarPedidoLetra('letra da música Evidências'), { querTraducao: false });
  assert.deepStrictEqual(letra.analisarPedidoLetra('manda a letra de Imagine traduzida'), { querTraducao: true });
  assert.deepStrictEqual(letra.analisarPedidoLetra('transcreve Imagine pra português'), { querTraducao: true });
  assert.deepStrictEqual(letra.analisarPedidoLetra('traduz a letra de Imagine'), { querTraducao: true });
  for (const frase of ['que letra bonita', 'Jarves, que música boa', 'a letra dessa música é linda']) {
    assert.strictEqual(letra.analisarPedidoLetra(frase), null, frase);
  }
  assert.strictEqual(letra.extrairNomeLetra('Jarves, manda a letra de Evidências Chitãozinho', busca.limparNome), 'evidencias chitaozinho');
  assert.strictEqual(letra.extrairNomeLetra('manda a letra de Imagine traduzida pra português', busca.limparNome), 'imagine');
});

test('ponta a ponta: so letra, opcoes, oferta de traducao e traduzida direto', async () => {
  function stub(caminho, exports) {
    const resolvido = require.resolve(caminho);
    require.cache[resolvido] = { id: resolvido, filename: resolvido, loaded: true, exports };
  }
  stub('../core/llm', { responder: async () => 'Resposta normal.' });
  stub('../ferramentas/memoria/curta', {
    buscarJanela: () => [], buscar: () => [], adicionarTroca: () => ({ ok: true }),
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
  const { orquestrar } = require('../core/orquestrador');
  const { lerMensagem, definirInicio } = require('../whatsapp/leitor');
  definirInicio(Date.now() - 60000);

  const chamadas = [];
  let modoTranscricao = 'pt'; // pt | en | falha
  const fetchOriginal = global.fetch;
  global.fetch = async (url, opcoes = {}) => {
    const u = new URL(String(url));
    chamadas.push({ url: u.toString(), host: u.hostname, caminho: u.pathname });
    if (u.pathname === '/youtube/search') {
      const q = u.searchParams.get('query') || '';
      const resultados = q.includes('evidencias')
        ? [{ videoId: 'aaaaaaaaaaa', title: 'Evidências', channelTitle: 'Chitãozinho & Xororó - Topic', duration: '4:45', viewCount: 50000000 }]
        : q.includes('imagine')
          ? [{ videoId: 'bbbbbbbbbbb', title: 'Imagine', channelTitle: 'John Lennon - Topic', duration: '3:07', viewCount: 400000000 }]
          : q.includes('amor')
            ? [
                { videoId: 'ccccccccccc', title: 'Amor', channelTitle: 'Artista Um', duration: '3:20', viewCount: 1000000 },
                { videoId: 'ddddddddddd', title: 'Amor', channelTitle: 'Artista Dois', duration: '3:30', viewCount: 900000 },
                { videoId: 'eeeeeeeeeee', title: 'Amor', channelTitle: 'Artista Três', duration: '3:10', viewCount: 800000 }
              ]
            : [];
      return { ok: true, status: 200, json: async () => ({ results: resultados }) };
    }
    if (u.hostname === 'mp3-teste.p.rapidapi.com' && u.pathname === '/dl') {
      return { ok: true, status: 200, json: async () => ({ link: 'http://93.184.216.34/audio.mp3', title: 'Musica Teste' }) };
    }
    if (u.hostname === '93.184.216.34') {
      const buffer = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(100)]);
      return {
        ok: true, status: 200,
        headers: { get: (n) => (n.toLowerCase() === 'content-type' ? 'audio/mpeg' : null) },
        arrayBuffer: async () => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.length)
      };
    }
    if (u.hostname === 'api.groq.com' && u.pathname === '/openai/v1/audio/transcriptions') {
      if (modoTranscricao === 'falha') return { ok: false, status: 500, json: async () => ({}) };
      const dados = modoTranscricao === 'en'
        ? { language: 'english', text: 'Imagine all the people living for today', segments: [{ text: 'Imagine all the people' }, { text: 'living for today' }] }
        : { language: 'portuguese', text: 'E nessa loucura de dizer que nao te quero', segments: [{ text: 'E nessa loucura' }, { text: 'de dizer que nao te quero' }] };
      return { ok: true, status: 200, json: async () => dados };
    }
    if (u.hostname === 'api.groq.com' && u.pathname === '/openai/v1/chat/completions') {
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'TITULO: John Lennon - Imagine Todas as Pessoas\n\nMusica: John Lennon - Imagine\n\nImagine todas as pessoas\nvivendo pelo hoje' } }] }) };
    }
    throw new Error('fetch nao mockado: ' + u.hostname + u.pathname);
  };

  const GRUPO = 'grupo@g.us';
  const PN_UM = '5511999990001@s.whatsapp.net';
  function sockFalso(enviadas) {
    return {
      user: { id: '5511999990099@s.whatsapp.net', lid: '999999999999999@lid' },
      signalRepository: { lidMapping: { getPNForLID: async () => null } },
      groupMetadata: async () => ({ participants: [] }),
      sendMessage: async (destino, conteudo) => { enviadas.push({ destino, conteudo }); return {}; }
    };
  }
  async function enviar(texto, id) {
    const enviadas = [];
    const sock = sockFalso(enviadas);
    const msg = {
      key: { remoteJid: GRUPO, id, participant: PN_UM, participantAlt: PN_UM },
      pushName: 'Pessoa',
      messageTimestamp: Math.floor(Date.now() / 1000),
      message: { extendedTextMessage: { text: texto, contextInfo: { mentionedJid: [] } } }
    };
    const dados = lerMensagem(sock, msg, { paraJanela: true });
    await orquestrar(sock, dados, msg);
    return enviadas;
  }
  const textos = (e) => e.map((x) => x.conteudo.text || '').filter(Boolean);
  const audios = (e) => e.filter((x) => x.conteudo.audio);
  const conta = (caminho) => chamadas.filter((c) => c.caminho === caminho).length;

  try {
    // Certeza em portugues: so letra, sem audio, sem oferta de traducao.
    modoTranscricao = 'pt';
    const e1 = await enviar('Jarves, manda a letra de Evidências Chitãozinho', 'l1');
    assert.ok(textos(e1).some((t) => t.includes('Evidências') && t.includes('E nessa loucura')), textos(e1).join('|'));
    assert.strictEqual(audios(e1).length, 0, 'nao manda audio');
    assert.ok(!textos(e1).some((t) => t.includes('Quer traduzida')), textos(e1).join('|'));
    assert.strictEqual(chamadas.filter((c) => c.host === 'mp3-teste.p.rapidapi.com').length, 1);

    // Outro idioma: manda original e oferece traducao; "sim" traduz
    // sem re-buscar nem re-transcrever.
    modoTranscricao = 'en';
    const e2 = await enviar('Jarves, manda a letra de Imagine John Lennon', 'l2');
    assert.ok(textos(e2).some((t) => t.includes('Imagine all the people')), textos(e2).join('|'));
    assert.ok(textos(e2).some((t) => t.includes('Quer traduzida pra português? ☺️🎶')), textos(e2).join('|'));
    assert.strictEqual(audios(e2).length, 0);
    const buscasAntes = conta('/youtube/search');
    const transcricoesAntes = conta('/openai/v1/audio/transcriptions');
    const eSemChamar = await enviar('sim', 'l3a');
    assert.strictEqual(textos(eSemChamar).length, 0, 'sim sem chamar nao ressuscita a oferta');
    const e3 = await enviar('Jarves, sim', 'l3');
    assert.ok(textos(e3).some((t) => t.includes('*John Lennon - Imagine Todas as Pessoas* (traduzida pra português)') && t.includes('Imagine todas as pessoas')), textos(e3).join('|'));
    assert.ok(!textos(e3).some((t) => /m[uú]sica\s*:/i.test(t)), 'sem linha Musica: duplicada: ' + textos(e3).join('|'));
    assert.strictEqual(conta('/youtube/search'), buscasAntes, 'nao re-busca');
    assert.strictEqual(conta('/openai/v1/audio/transcriptions'), transcricoesAntes, 'nao re-transcreve');

    // Pedido ja traduzido: direto traduzida, sem oferta.
    const e4 = await enviar('Jarves, manda a letra de Imagine John Lennon traduzida', 'l4');
    assert.ok(textos(e4).some((t) => t.includes('*John Lennon - Imagine Todas as Pessoas* (traduzida pra português)') && t.includes('Imagine todas as pessoas')), textos(e4).join('|'));
    assert.ok(!textos(e4).some((t) => /m[uú]sica\s*:/i.test(t)), 'sem linha Musica: duplicada: ' + textos(e4).join('|'));
    assert.ok(!textos(e4).some((t) => t.includes('Quer traduzida')), textos(e4).join('|'));
    assert.strictEqual(audios(e4).length, 0);

    // Ja em portugues pedindo traducao: avisa e manda original.
    modoTranscricao = 'pt';
    const e5 = await enviar('Jarves, manda a letra de Evidências Chitãozinho traduzida', 'l5');
    assert.ok(textos(e5).some((t) => t.includes('já tá em português') && t.includes('E nessa loucura')), textos(e5).join('|'));

    // Duvida: opcoes e escolha continua pra letra, nao pro MP3.
    const e6 = await enviar('Jarves, manda a letra de Amor', 'l6');
    assert.ok(textos(e6).some((t) => t.startsWith('Achei essas. Qual tu quer? ☺️🎶')), textos(e6).join('|'));
    assert.strictEqual(audios(e6).length, 0);
    const e7 = await enviar('Jarves, 2', 'l7');
    assert.ok(textos(e7).some((t) => t.includes('E nessa loucura')), textos(e7).join('|'));
    assert.strictEqual(audios(e7).length, 0, 'escolha de letra nao manda audio');

    // Falha de transcricao: erro honesto, sem inventar letra.
    modoTranscricao = 'falha';
    const e8 = await enviar('Jarves, manda a letra de Evidências Chitãozinho', 'l8');
    assert.ok(textos(e8).some((t) => t.includes('Não consegui transcrever')), textos(e8).join('|'));
    assert.strictEqual(audios(e8).length, 0);

    // Conversa comum nao dispara busca.
    modoTranscricao = 'pt';
    const buscas2 = conta('/youtube/search');
    const e9 = await enviar('Jarves, que letra bonita', 'l9');
    assert.ok(textos(e9).some((t) => t.includes('Resposta normal')), textos(e9).join('|'));
    assert.strictEqual(conta('/youtube/search'), buscas2);
  } finally {
    global.fetch = fetchOriginal;
  }
});

test('titulo traduzido: separa, limpa duplicado e cai pro original sem linha valida', () => {
  const r1 = letra.separarTituloTraduzido(
    "TITULO: Israel Kamakawiwo'ole - Em Algum Lugar Alem do Arco-Iris\n\nMusica: Israel Kamakawiwo'ole - Somewhere Over The Rainbow\n\nEm algum lugar alem do arco-iris",
    "Israel Kamakawiwo'ole - Somewhere Over The Rainbow");
  assert.strictEqual(r1.titulo, "Israel Kamakawiwo'ole - Em Algum Lugar Alem do Arco-Iris");
  assert.strictEqual(r1.texto, 'Em algum lugar alem do arco-iris');
  const r2 = letra.separarTituloTraduzido('So a letra traduzida', 'Artista - Song');
  assert.deepStrictEqual(r2, { titulo: 'Artista - Song', texto: 'So a letra traduzida' });
  const r3 = letra.separarTituloTraduzido('TITULO: ' + 'x'.repeat(300) + '\n\nletra', 'Artista - Song');
  assert.strictEqual(r3.titulo, 'Artista - Song');
  assert.strictEqual(r3.texto, 'letra');
});
