// Match exato de titulo no entretenimento: o primeiro resultado da
// fonte nao vale sozinho (foto HAPPY! respondida como Off Campus).
// Mocks, sem rede.
const test = require('node:test');
const assert = require('node:assert');

delete process.env.TMDB_API_KEY;
const ent = require('../assuntos/entretenimento');

function resposta(dados, ok = true) {
  return { ok, json: async () => dados };
}

const OFF_CAMPUS = {
  score: 0.99,
  show: {
    id: 111, name: 'Off Campus', premiered: '2026-01-01', ended: '',
    genres: ['Romance'],
    summary: '<p>Off Campus follows the unlikely romance between Hannah Wells and Garrett Graham.</p>',
    url: 'https://www.tvmaze.com/shows/111/off-campus',
    network: { name: 'Prime Video' }
  }
};
const HAPPY = {
  score: 0.50,
  show: {
    id: 222, name: 'Happy!', premiered: '2017-12-06', ended: '2019-05-29',
    genres: ['Drama', 'Crime'],
    summary: '<p>Nick Sax, a former cop turned hitman, sees a blue unicorn.</p>',
    url: 'https://www.tvmaze.com/shows/222/happy',
    network: { name: 'Syfy' },
    _embedded: { cast: [{ person: { name: 'Christopher Meloni' }, character: { name: 'Nick Sax' } }] }
  }
};

test('match exato: Off Campus antes de Happy! na lista -> escolhe Happy!', async () => {
  const urls = [];
  const fetchMock = async (url) => {
    urls.push(String(url));
    if (String(url).includes('/search/shows')) return resposta([OFF_CAMPUS, HAPPY]);
    throw new Error('nao deveria chamar: ' + url);
  };
  const { titulo, tipo } = ent.montarConsultaObra({
    texto: 'Manda a sinopse desse filme',
    descricaoFoto: 'Poster: palavra OFF na arma e HAPPY! em letras grandes, unicornio azul.'
  });
  assert.strictEqual(titulo, 'HAPPY!');
  assert.strictEqual(tipo, 'filme');
  const obra = await ent.buscarObra(
    { titulo, tipo, contexto: 'unicornio azul, Christopher Meloni, 2017' },
    { fetchImpl: fetchMock, tmdbKey: '', log: () => {} }
  );
  assert.strictEqual(obra.titulo, 'Happy!');
  assert.strictEqual(obra.fonte, 'TVMaze');
  assert.strictEqual(obra.corrigiuTipo, true);
  assert.match(obra.blocoRefinado, /Christopher Meloni como Nick Sax/);
  assert.doesNotMatch(obra.blocoRefinado, /Off Campus|Hannah Wells/);
  assert.ok(urls.every((u) => !u.includes('singlesearch')), urls.join('|'));
});

test('match exato: so incompativeis em todas as fontes -> null e recusa honesta', async () => {
  const logs = [];
  const fetchMock = async (url, opcoes = {}) => {
    const u = String(url);
    if (u.includes('/search/shows')) return resposta([OFF_CAMPUS]);
    if (u.includes('graphql.anilist.co')) {
      return resposta({ data: { Page: { media: [{
        title: { english: 'Happy Endings', romaji: 'Happy Endings' },
        synonyms: [], startDate: { year: 2020 }, endDate: {},
        genres: [], description: 'Outra obra.', siteUrl: '',
        characters: { nodes: [] }
      }] } } });
    }
    throw new Error('fetch nao mockado: ' + u);
  };
  const obra = await ent.buscarObra(
    { titulo: 'Happy!', tipo: 'filme' },
    { fetchImpl: fetchMock, tmdbKey: '', log: (l) => logs.push(l) }
  );
  assert.strictEqual(obra, null);
  assert.ok(logs.some((l) => /resultado=sem-match-exato/.test(l)), logs.join('|'));
  const recusa = ent.respostaSemBaseObra('Happy!');
  assert.ok(recusa.startsWith('🎬 ') && recusa.endsWith(' 🍿'), recusa);
  assert.match(recusa, /não vou inventar/i);
});

test('match exato: prefixo nao vale, alternativo exato vale', () => {
  assert.strictEqual(ent.tituloExato('Happy!', { titulo: 'Happy Endings' }), false);
  assert.strictEqual(ent.tituloExato('Off', { titulo: 'Off Campus' }), false);
  assert.strictEqual(ent.tituloExato('happy', { titulo: 'Happy!' }), true);
  assert.strictEqual(ent.tituloExato('A Viagem', {
    titulo: 'The Trip', titulosAlternativos: ['A Viagem']
  }), true);
});

test('match exato: homonimos desempatam pelo contexto da foto', async () => {
  const fetchMock = async (url) => {
    if (String(url).includes('/search/shows')) {
      return resposta([
        { score: 0.9, show: { id: 1, name: 'Happy!', premiered: '2024-01-01', genres: ['Comedy'], summary: '<p>Comedia nova.</p>', url: '' } },
        HAPPY
      ]);
    }
    throw new Error('nao deveria chamar: ' + url);
  };
  const obra = await ent.buscarObra(
    { titulo: 'Happy!', tipo: 'serie', contexto: 'poster de 2017, drama policial, Christopher Meloni' },
    { fetchImpl: fetchMock, tmdbKey: '', log: () => {} }
  );
  assert.strictEqual(obra.anos, '2017-2019');
});

test('match exato: TMDB percorre resultados, results[0] errado nao vale', async () => {
  const fetchMock = async (url) => {
    const u = String(url);
    if (u.includes('/search/movie')) {
      return resposta({ results: [
        { id: 1, title: 'Off Campus', original_title: 'Off Campus', release_date: '2026-01-01', overview: 'Errado.' },
        { id: 2, title: 'Happy!', original_title: 'Happy!', release_date: '2017-01-01', overview: 'Certo.' }
      ] });
    }
    if (u.includes('/movie/2')) {
      return resposta({ title: 'Happy!', original_title: 'Happy!', release_date: '2017-01-01', overview: 'Certo.', genres: [], credits: { cast: [] } });
    }
    throw new Error('nao deveria chamar: ' + url);
  };
  const obra = await ent.buscarObra(
    { titulo: 'Happy!', tipo: 'filme' },
    { fetchImpl: fetchMock, tmdbKey: 'chave-teste', log: () => {} }
  );
  assert.strictEqual(obra.titulo, 'Happy!');
  assert.strictEqual(obra.fonte, 'TMDB');
});

test('fallback generico: trecho de outra obra nao vira base', () => {
  const baseErrada = {
    blocoRefinado: 'Off Campus follows Hannah Wells...', semBase: false,
    trechos: [{ titulo: 'Off Campus', link: 'https://exemplo/off', trecho: 'romance' }],
    linksPermitidos: ['https://exemplo/off']
  };
  assert.strictEqual(ent.filtrarBaseFactualPorTitulo(baseErrada, 'HAPPY!'), null);
  const baseCerta = {
    blocoRefinado: '...', semBase: false,
    trechos: [
      { titulo: 'Off Campus', link: 'https://exemplo/off', trecho: 'romance' },
      { titulo: 'Happy! (TV series)', link: 'https://exemplo/happy', trecho: 'Nick Sax e o unicornio' }
    ],
    linksPermitidos: []
  };
  const filtrada = ent.filtrarBaseFactualPorTitulo(baseCerta, 'HAPPY!');
  assert.strictEqual(filtrada.trechos.length, 1);
  assert.match(filtrada.blocoRefinado, /Nick Sax/);
  assert.doesNotMatch(filtrada.blocoRefinado, /Off Campus/);
});

test('sinopse PT-BR no prompt e emoji 🎬...🍿 deterministico', () => {
  const prompt = ent.montarPromptObra({
    texto: 'sinopse desse filme', titulo: 'HAPPY!',
    baseFactual: { blocoRefinado: 'Sinopse da fonte: Nick Sax sees a blue unicorn.' },
    tipoPedido: 'filme', tipoEncontrado: 'serie'
  });
  assert.match(prompt, /portugues brasileiro/i);
  assert.match(prompt, /nunca cole o texto em ingles/i);
  assert.match(prompt, /OUTRA obra/);
  const comEmoji = ent.aplicarEmojiObra('Achei como série, não filme: Nick Sax vê um unicórnio azul. Boa maratona!');
  assert.ok(comEmoji.startsWith('🎬 Achei'), comEmoji);
  assert.ok(comEmoji.endsWith('Boa maratona! 🍿'), comEmoji);
  // Nao duplica se o LLM ja colocou.
  assert.strictEqual(ent.aplicarEmojiObra('🎬 Texto. 🍿'), '🎬 Texto. 🍿');
});
