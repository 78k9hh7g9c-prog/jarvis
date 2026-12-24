// Testes download de musica por nome (item 4).
// Busca so descobre o videoId; quem gera o MP3 e a API MP3 do env.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DONA_NUMERO = '5511999990002';
process.env.DONA_NOME = 'Luares';
process.env.JARVES_MEMORIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-musica-'));
process.env.RAPIDAPI_KEY = 'chave-teste';
process.env.RAPIDAPI_HOST_MP3 = 'mp3-teste.p.rapidapi.com';
process.env.RAPIDAPI_URL_MP3 = 'https://mp3-teste.p.rapidapi.com/dl';
delete process.env.RAPIDAPI_HOST_SEARCH;
delete process.env.RAPIDAPI_URL_SEARCH;

const downloads = require('../servicos/downloads');
const busca = require('../apis/busca');
const midia = require('../apis/midia');

test('gatilhos por nome, sem roubar conversa comum nem link', () => {
  for (const frase of [
    'Jarves, baixa a música Evidências',
    'manda o mp3 de Evidências',
    'baixa Evidências em mp3',
    'baixa essa em áudio',
    'baixa a música'
  ]) assert.strictEqual(downloads.ehPedidoMusicaPorNome(frase), true, frase);
  for (const frase of [
    'que música boa',
    'Jarves, que música boa',
    'manda a música que você baixou',
    'baixa esse vídeo https://www.youtube.com/watch?v=abcdefghijk'
  ]) assert.strictEqual(downloads.ehPedidoMusicaPorNome(frase), false, frase);
  assert.strictEqual(downloads.ehPedidoDownload('baixa a música Evidências', ''), true);
  assert.strictEqual(busca.decidirTipoPorTexto('baixa a música Evidências', ''), 'musica');
  assert.strictEqual(busca.limparNome('Jarves, baixa a música Evidências Chitãozinho'), 'evidencias chitaozinho');
});

test('certeza: oficial vence cover; ambíguo lista; duração exclui', () => {
  const certo = busca.decidirMusica('evidencias chitaozinho', [
    { id: 'aaaaaaaaaaa', titulo: 'Evidências', canal: 'Chitãozinho & Xororó - Topic', duracaoSeg: 285, views: 50000000 },
    { id: 'bbbbbbbbbbb', titulo: 'Evidências (Cover)', canal: 'Alguém', duracaoSeg: 290, views: 900000 },
    { id: 'ccccccccccc', titulo: 'Evidências ao vivo 1 hour loop', canal: 'Outro', duracaoSeg: 3600, views: 100 }
  ]);
  assert.strictEqual(certo.certeza, true);
  assert.strictEqual(certo.escolhida.id, 'aaaaaaaaaaa');

  const ambiguo = busca.decidirMusica('amor', [
    { id: 'aaaaaaaaaaa', titulo: 'Amor', canal: 'Artista Um', duracaoSeg: 200, views: 1000000 },
    { id: 'bbbbbbbbbbb', titulo: 'Amor', canal: 'Artista Dois', duracaoSeg: 210, views: 900000 },
    { id: 'ccccccccccc', titulo: 'Amor', canal: 'Artista Três', duracaoSeg: 190, views: 800000 }
  ]);
  assert.strictEqual(ambiguo.certeza, false);
  assert.strictEqual(ambiguo.opcoes.length, 3);
  assert.strictEqual(busca.escolherOpcao(ambiguo.opcoes, '2', true).escolha.id, 'bbbbbbbbbbb');
  assert.strictEqual(busca.escolherOpcao(ambiguo.opcoes, 'nenhuma', true).precisaNovaBusca, true);
});

test('parse defensivo da busca e par SEARCH desencontrado cai pro padrão', () => {
  const r = midia.extrairResultadosBusca({ data: { items: [
    { videoId: 'aaaaaaaaaaa', title: 'X', author: { name: 'Canal' }, lengthSeconds: 200, viewCount: '1.2M views' },
    { url: 'https://www.youtube.com/watch?v=bbbbbbbbbbb', titulo: 'Y', channelTitle: 'Outro', duration: '3:45', views: 1234 }
  ] } });
  assert.strictEqual(r.length, 2);
  assert.strictEqual(r[0].canal, 'Canal');
  assert.strictEqual(r[0].views, 1200000);
  assert.strictEqual(r[1].duracaoSeg, 225);

  process.env.RAPIDAPI_HOST_SEARCH = 'outra-api.p.rapidapi.com';
  process.env.RAPIDAPI_URL_SEARCH = 'https://outra-api.p.rapidapi.com/@api/json/videos';
  const destino = midia.resolverDestinoBusca();
  assert.strictEqual(destino.host, 'instagram-tiktok-youtube-downloader.p.rapidapi.com');
  assert.ok(destino.url.endsWith('/youtube/search'));
  delete process.env.RAPIDAPI_HOST_SEARCH;
  delete process.env.RAPIDAPI_URL_SEARCH;
});

// --- Ponta a ponta com fetch mockado: busca + API MP3 do env ---
test('ponta a ponta: certeza baixa via API MP3, ambíguo pergunta, terceiro não rouba', async () => {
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
  let buscaFalha = false;
  const fetchOriginal = global.fetch;
  global.fetch = async (url, opcoes = {}) => {
    const u = new URL(String(url));
    chamadas.push({ url: u.toString(), host: u.hostname, caminho: u.pathname, headers: opcoes.headers || {} });
    if (u.pathname === '/youtube/search') {
      if (buscaFalha) return { ok: false, status: 500, json: async () => ({}) };
      const q = u.searchParams.get('query') || '';
      const resultados = q.includes('evidencias')
        ? [
            { videoId: 'aaaaaaaaaaa', title: 'Evidências', channelTitle: 'Chitãozinho & Xororó - Topic', duration: '4:45', viewCount: 50000000 },
            { videoId: 'bbbbbbbbbbb', title: 'Evidências (Cover)', channelTitle: 'Alguém', duration: '4:50', viewCount: 900000 }
          ]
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
    throw new Error('fetch nao mockado: ' + u.hostname + u.pathname);
  };

  const GRUPO = 'grupo@g.us';
  const PN_UM = '5511999990001@s.whatsapp.net';
  const PN_DOIS = '5511999990003@s.whatsapp.net';
  function sockFalso(enviadas) {
    return {
      user: { id: '5511999990099@s.whatsapp.net', lid: '999999999999999@lid' },
      signalRepository: { lidMapping: { getPNForLID: async () => null } },
      groupMetadata: async () => ({ participants: [] }),
      sendMessage: async (destino, conteudo) => { enviadas.push({ destino, conteudo }); return {}; }
    };
  }
  async function enviar(texto, id, participant = PN_UM) {
    const enviadas = [];
    const sock = sockFalso(enviadas);
    const msg = {
      key: { remoteJid: GRUPO, id, participant, participantAlt: participant },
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
  const chamadasMp3 = () => chamadas.filter((c) => c.host === 'mp3-teste.p.rapidapi.com');

  try {
    // Certeza: baixa direto, MP3 gerado pela API MP3 do env com o id certo.
    const e1 = await enviar('Jarves, baixa a música Evidências Chitãozinho', 'm1');
    assert.ok(textos(e1).some((t) => t.includes('Achei: Evidências')), textos(e1).join('|'));
    assert.strictEqual(audios(e1).length, 1, 'audio enviado');
    assert.strictEqual(chamadasMp3().length, 1);
    assert.ok(chamadasMp3()[0].url.includes('id=aaaaaaaaaaa'), chamadasMp3()[0].url);
    assert.strictEqual(chamadasMp3()[0].headers['x-rapidapi-host'], 'mp3-teste.p.rapidapi.com');

    // Ambíguo: mostra 3 opções, não baixa ainda.
    const e2 = await enviar('Jarves, baixa a música Amor', 'm2');
    assert.ok(textos(e2).some((t) => t.startsWith('Achei essas. Qual tu quer? 🤨') && t.includes('1. Amor') && t.includes('3. Amor')), textos(e2).join('|'));
    assert.strictEqual(audios(e2).length, 0);
    assert.strictEqual(chamadasMp3().length, 1);

    // Outra pessoa respondendo 2 não rouba a escolha.
    const e3 = await enviar('2', 'm3', PN_DOIS);
    assert.strictEqual(audios(e3).length, 0);
    assert.strictEqual(chamadasMp3().length, 1);

    // Quem pediu escolhe sem chamar ele: silencio, pendente nao chama.
    const eSemChamar = await enviar('2', 'm4a');
    assert.strictEqual(audios(eSemChamar).length, 0, '2 sem chamar nao baixa');
    // Chamando ele, escolhe 2: baixa a certa, de novo pela API MP3 do env.
    const e4 = await enviar('Jarves, 2', 'm4');
    assert.strictEqual(audios(e4).length, 1);
    assert.strictEqual(chamadasMp3().length, 2);
    assert.ok(chamadasMp3()[1].url.includes('id=ddddddddddd'), chamadasMp3()[1].url);

    // Sem nome, não achou, busca fora e conversa comum.
    const e5 = await enviar('Jarves, baixa a música', 'm5');
    assert.ok(textos(e5).includes('Manda o nome da música que eu busco. 🤨'), textos(e5).join('|'));
    const e6 = await enviar('Jarves, baixa a música Xyzabc Inexistente', 'm6');
    assert.ok(textos(e6).includes('Não achei por esse nome. Manda o nome certinho, com o artista se souber. 🤨'), textos(e6).join('|'));
    buscaFalha = true;
    const e7 = await enviar('Jarves, baixa a música Evidências', 'm7');
    assert.ok(textos(e7).some((t) => t.includes('busca de musica falhou')), textos(e7).join('|'));
    buscaFalha = false;
    const antes = chamadas.filter((c) => c.caminho === '/youtube/search').length;
    const e8 = await enviar('Jarves, que música boa', 'm8');
    assert.ok(textos(e8).some((t) => t.includes('Resposta normal')), textos(e8).join('|'));
    assert.strictEqual(chamadas.filter((c) => c.caminho === '/youtube/search').length, antes);
  } finally {
    global.fetch = fetchOriginal;
  }
});
