// Emoji por assunto + entretenimento: sinopse com foto citada, titulo
// traduzido, fala mais na mesma obra, fontes TVMaze/AniList/TMDB
// mockadas e contexto foto+fala. Sem rede, sem chaves de verdade.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DONA_NUMERO = '5511999990002';
process.env.DONA_NOME = 'Luares';
process.env.JARVES_MEMORIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-emoji-obra-'));
process.env.GROQ_API_KEY = 'groq-teste';
delete process.env.TMDB_API_KEY;

const { ajustarEmojis, categoriaDoTema } = require('../linguagens/emoji');
const { resolverLinguagem } = require('../linguagens');
const ent = require('../assuntos/entretenimento');

test('emoji: categoria pelo assunto da pergunta+resposta, pontas diferentes', () => {
  const longa = 'Claro, a serie e um mix de humor acido.\n\nA trama acompanha o protagonista.';
  const saida = ajustarEmojis(longa, 'geral', 'sinopse da serie feliz');
  assert.ok(saida.startsWith('🎬 '), saida);
  assert.ok(saida.endsWith(' 🍿'), saida);
  assert.strictEqual(categoriaDoTema('texto qualquer', 'geral', 'sinopse do filme').nome, 'entretenimento');
  assert.strictEqual(categoriaDoTema('texto', 'geral', 'o que e projeciologia na conscienciologia').abertura, '🌙');
  assert.strictEqual(categoriaDoTema('texto', 'geral', 'quanto ta a cotacao e os juros').abertura, '💰');
  assert.strictEqual(categoriaDoTema('texto', 'geral', 'manda uma musica').abertura, '🎶');
  assert.strictEqual(categoriaDoTema('texto', 'geral', 'alerta de risco').abertura, '⚠️');
});

test('emoji: curto=1, longo=2, meio limpo, sem 💡💡', () => {
  const curto = ajustarEmojis('Resposta curta 😀 no meio.', 'geral', 'oi');
  assert.strictEqual((curto.match(/\p{Extended_Pictographic}/gu) || []).length, 1, curto);
  const longo = ajustarEmojis('Primeiro paragrafo sem tema.\n\nSegundo paragrafo tambem.', 'geral', 'oi');
  assert.ok(longo.startsWith('💡 '), longo);
  assert.ok(longo.endsWith(' ✨'), longo);
  assert.ok(!longo.includes('💡💡') && !/💡.*💡/.test(longo), longo);
  // posAjuste da linguagem carrega a pergunta
  const ctx = resolverLinguagem('sinopse da serie', '');
  assert.ok(ctx.posAjuste('A serie tem duas temporadas.\n\nO elenco e otimo.').startsWith('🎬 '));
});

test('obra: feliz + foto Happy! resolve Happy!, nunca obra Feliz', () => {
  assert.strictEqual(ent.ehPedidoSinopseObra('Jarver sinopse da serie feliz', { temFoto: true }), true);
  assert.strictEqual(ent.ehPedidoSinopseObra('resume isso ai'), false);
  assert.strictEqual(ent.ehFalaMais('Fala mais'), true);
  const descricao = 'Poster da serie com o titulo HAPPY! escrito em letras grandes, homem com cachecol e unicornio azul.';
  assert.strictEqual(ent.extrairTituloDaFoto(descricao), 'HAPPY!');
  const { titulo, tipo, consulta } = ent.montarConsultaObra({
    texto: 'Jarver sinopse da serie feliz', descricaoFoto: descricao
  });
  assert.strictEqual(titulo, 'HAPPY!');
  assert.strictEqual(tipo, 'serie');
  assert.ok(consulta.startsWith('HAPPY! serie sinopse'), consulta);
  assert.ok(!/\bfeliz\b/i.test(consulta), consulta);
  // Sem base: honesto, sem inventar elenco/trama/datas.
  assert.strictEqual(ent.temBaseObra({ blocoRefinado: '', semBase: true }), false);
  assert.match(ent.respostaSemBaseObra('HAPPY!'), /não vou inventar/i);
});

test('fontes: TVMaze, AniList e TMDB so com chave no env', async () => {
  const chamadas = [];
  const fetchMock = async (url, opcoes = {}) => {
    chamadas.push(String(url));
    if (String(url).includes('api.tvmaze.com')) {
      return { ok: true, json: async () => ({
        name: 'Happy!', premiered: '2017-12-06', ended: '2019-05-29',
        genres: ['Drama'], summary: '<p>Nick Sax e um ex-policial.</p>',
        url: 'https://www.tvmaze.com/shows/1/happy',
        _embedded: { cast: [{ person: { name: 'Christopher Meloni' }, character: { name: 'Nick Sax' } }] }
      }) };
    }
    if (String(url).includes('graphql.anilist.co')) {
      const corpo = JSON.parse(opcoes.body);
      assert.ok(['ANIME', 'MANGA'].includes(corpo.variables.type), corpo.variables.type);
      return { ok: true, json: async () => ({ data: { Media: {
        title: { english: 'Cowboy Bebop', romaji: 'Cowboy Bebop' },
        startDate: { year: 1998 }, endDate: { year: 1999 },
        genres: ['Action'], description: 'Cacadores de recompensa no espaco.',
        siteUrl: 'https://anilist.co/anime/1',
        characters: { nodes: [{ name: { full: 'Spike Spiegel' } }] }
      } } }) };
    }
    if (String(url).includes('api.themoviedb.org')) {
      if (String(url).includes('/search/movie')) {
        return { ok: true, json: async () => ({ results: [{ id: 7, title: 'Filme X', release_date: '2020-01-01', overview: 'Resumo.' }] }) };
      }
      return { ok: true, json: async () => ({
        title: 'Filme X', release_date: '2020-01-01', overview: 'Resumo completo.',
        genres: [{ name: 'Drama' }],
        credits: { cast: [{ name: 'Atriz Y', character: 'Heroina' }] }
      }) };
    }
    throw new Error('fetch nao mockado: ' + url);
  };

  const serie = await ent.buscarObra({ titulo: 'Happy!', tipo: 'serie' }, { fetchImpl: fetchMock });
  assert.match(serie.blocoRefinado, /Christopher Meloni como Nick Sax/);
  assert.match(serie.blocoRefinado, /2017-2019/);

  const anime = await ent.buscarObra({ titulo: 'Cowboy Bebop', tipo: 'anime' }, { fetchImpl: fetchMock });
  assert.match(anime.blocoRefinado, /AniList/);
  assert.match(anime.blocoRefinado, /Spike Spiegel/);

  // Filme sem chave: pula o TMDB e tenta as outras fontes em cascata;
  // titulos incompativeis nao encerram, devolve null pro fallback factual.
  const antes = chamadas.length;
  assert.strictEqual(await ent.buscarObra(
    { titulo: 'Filme X', tipo: 'filme' },
    { fetchImpl: fetchMock, tmdbKey: '', log: () => {} }
  ), null);
  assert.ok(chamadas.length > antes, chamadas.join('|'));
  assert.ok(!chamadas.slice(antes).some((u) => u.includes('api.themoviedb.org')), chamadas.join('|'));
  const filme = await ent.buscarObra({ titulo: 'Filme X', tipo: 'filme' }, { fetchImpl: fetchMock, tmdbKey: 'chave-teste' });
  assert.match(filme.blocoRefinado, /Atriz Y como Heroina/);
});

test('contexto: foto lida + fala citada/janela juntos, fala mais na mesma obra', () => {
  const bloco = ent.montarContextoFotoFala({
    descricaoFoto: 'Poster HAPPY! com unicornio azul',
    texto: 'sinopse da serie feliz',
    textoCitado: 'E a indicacao da serie mais loka de natal vai pra esse',
    contextoConversa: 'Pessoa: e natal galera'
  });
  assert.match(bloco, /HAPPY!/);
  assert.match(bloco, /serie mais loka de natal/);
  assert.match(bloco, /nunca isolado/);
  ent.registrarUltimaObra('chat|pessoa', { titulo: 'HAPPY!', tipo: 'serie', consulta: 'HAPPY! serie sinopse' });
  assert.strictEqual(ent.pegarUltimaObra('chat|pessoa').titulo, 'HAPPY!');
  assert.strictEqual(ent.pegarUltimaObra('chat|outra'), null);
});

test('ponta a ponta: foto citada + fala curta ambigua, fala citada, fala mais', async () => {
  function stub(caminho, exports) {
    const resolvido = require.resolve(caminho);
    require.cache[resolvido] = { id: resolvido, filename: resolvido, loaded: true, exports };
  }
  const prompts = [];
  stub('../core/llm', {
    responder: async (prompt) => {
      prompts.push(String(prompt));
      if (String(prompt).includes('Christopher Meloni')) {
        return 'Happy! acompanha Nick Sax, vivido por Christopher Meloni.\n\nA serie teve duas temporadas.';
      }
      return 'Resposta juntando foto e fala.';
    }
  });
  const janela = [{ quem: 'user', texto: 'E a indicacao da serie mais loka de natal vai pra esse', messageId: 'j1' }];
  stub('../memoria/curta', {
    buscarJanela: () => janela, buscar: () => [], adicionarTroca: () => ({ ok: true }),
    limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
  });
  stub('../memoria/fatos', {
    buscarDisputaAtiva: () => null, buscarFatos: () => [], salvarFato: () => ({ ok: false }),
    limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
  });
  stub('../memoria/temas', {
    buscarResumo: () => '', buscarTemas: () => ({}), registrarFatoAprovado: () => ({ ok: true }),
    sincronizarComFatos: () => ({ ok: true }), limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
  });
  stub('../servicos/foto', {
    processarFoto: async () => 'Poster com o titulo HAPPY! em letras grandes e um unicornio azul.',
    identificarMusicaNaFoto: async () => null
  });
  const consultasFatos = [];
  (function (s) { stub('../servicos/busca-midia', s); stub('../assuntos/busca-factual', s); })({
    buscarFatos: async (consulta) => {
      consultasFatos.push(consulta);
      return [{ titulo: 'Happy! serie', trecho: 'Happy! e uma serie com Christopher Meloni como Nick Sax.', link: 'https://exemplo.com/happy' }];
    },
    extrairLink: () => '', limparNome: (t) => String(t || ''), decidirTipoPorTexto: () => 'video'
  });
  delete require.cache[require.resolve('../core/orquestrador')];
  const { orquestrar, aplicarEmojiReserva } = require('../core/orquestrador');
  const { lerMensagem, definirInicio } = require('../whatsapp/leitor');
  definirInicio(Date.now() - 60000);

  // Reserva de emoji sem modulo: pontas, categorias, sem repetir.
  const reserva = aplicarEmojiReserva('A serie tem duas temporadas.\n\nO elenco e otimo.', 'sinopse da serie');
  assert.ok(reserva.startsWith('🎬 ') && reserva.endsWith(' 🍿'), reserva);

  const fetchOriginal = global.fetch;
  global.fetch = async (url) => {
    if (String(url).includes('api.tvmaze.com')) {
      return { ok: true, json: async () => ({
        name: 'Happy!', premiered: '2017-12-06', ended: '2019-05-29',
        genres: ['Drama'], summary: '<p>Nick Sax, ex-policial, ve um unicornio azul.</p>',
        url: 'https://www.tvmaze.com/shows/1/happy',
        _embedded: { cast: [{ person: { name: 'Christopher Meloni' }, character: { name: 'Nick Sax' } }] }
      }) };
    }
    throw new Error('fetch nao mockado: ' + url);
  };

  const GRUPO = 'grupo@g.us';
  const PN = '5511999990001@s.whatsapp.net';
  async function enviar(message, id) {
    const enviadas = [];
    const sock = {
      user: { id: '5511999990099@s.whatsapp.net', lid: '999999999999999@lid' },
      signalRepository: { lidMapping: { getPNForLID: async () => null } },
      groupMetadata: async () => ({ participants: [] }),
      downloadMediaMessage: async () => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]),
      sendMessage: async (destino, conteudo) => { enviadas.push({ destino, conteudo }); return {}; }
    };
    const msg = { key: { remoteJid: GRUPO, id, participant: PN, participantAlt: PN },
      pushName: 'Pessoa', messageTimestamp: Math.floor(Date.now() / 1000), message };
    const dados = lerMensagem(sock, msg, { paraJanela: true });
    await orquestrar(sock, dados, msg);
    return enviadas.map((x) => x.conteudo.text || '').filter(Boolean);
  }

  try {
    // Foto citada + fala curta ambigua ("feliz"): le a foto, junta a fala
    // citada/janela, busca Happy! na fonte e responde com emoji 🎬...🍿.
    const e1 = await enviar({
      extendedTextMessage: {
        text: 'Jarver sinopse da serie feliz',
        contextInfo: {
          mentionedJid: [],
          quotedMessage: { imageMessage: { caption: 'E natal galeraaa', mimetype: 'image/jpeg' } }
        }
      }
    }, 'o1');
    assert.ok(e1.some((t) => t.includes('Christopher Meloni')), e1.join('|'));
    assert.ok(e1.some((t) => t.startsWith('🎬 ')), e1.join('|'));
    assert.ok(prompts.some((p) => p.includes('HAPPY!') && p.includes('serie mais loka de natal')), prompts.join('\n---\n'));
    assert.ok(!consultasFatos.some((c) => /\bfeliz\b/i.test(c)), consultasFatos.join('|'));

    // "Fala mais" citando a resposta dele: continua na mesma obra, com base.
    const e2 = await enviar({
      extendedTextMessage: {
        text: 'Fala mais',
        contextInfo: {
          mentionedJid: [],
          participant: '5511999990099@s.whatsapp.net',
          quotedMessage: { conversation: 'Happy! acompanha Nick Sax, vivido por Christopher Meloni.' }
        }
      }
    }, 'o2');
    assert.ok(e2.some((t) => t.includes('Christopher Meloni')), e2.join('|'));
    assert.ok(prompts.some((p) => /falar mais da obra/.test(p) && /happy!/i.test(p)), prompts.join('\n---\n'));
  } finally {
    global.fetch = fetchOriginal;
  }
});
