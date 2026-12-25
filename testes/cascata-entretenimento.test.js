// Cascata de entretenimento: principal do tipo pedido primeiro, depois
// as outras fontes sucessivamente ate titulo compativel. Mocks, sem rede.
const test = require('node:test');
const assert = require('node:assert');

delete process.env.TMDB_API_KEY;
const ent = require('../assuntos/entretenimento');

function resposta(dados, ok = true) {
  return { ok, json: async () => dados };
}

test('cascata: pediu filme, era serie (Happy!) -> TMDB sem chave, acha no TVMaze', async () => {
  const ordem = [];
  const logs = [];
  const fetchMock = async (url) => {
    ordem.push(String(url));
    if (String(url).includes('api.tvmaze.com')) {
      return resposta({
        name: 'Happy!', premiered: '2017-12-06', ended: '2019-05-29',
        genres: ['Drama'], summary: '<p>Nick Sax ve um unicornio azul.</p>',
        url: 'https://www.tvmaze.com/shows/1/happy',
        _embedded: { cast: [{ person: { name: 'Christopher Meloni' }, character: { name: 'Nick Sax' } }] }
      });
    }
    throw new Error('nao deveria chamar: ' + url);
  };
  // Foto HAPPY! + "sinopse desse filme": titulo da foto, tipo filme.
  const { titulo, tipo } = ent.montarConsultaObra({
    texto: 'Manda a sinopse desse filme',
    descricaoFoto: 'Poster com o titulo HAPPY! em letras grandes e unicornio azul.'
  });
  assert.strictEqual(titulo, 'HAPPY!');
  assert.strictEqual(tipo, 'filme');
  const obra = await ent.buscarObra(
    { titulo, tipo },
    { fetchImpl: fetchMock, tmdbKey: '', log: (l) => logs.push(l) }
  );
  assert.strictEqual(obra.fonte, 'TVMaze');
  assert.strictEqual(obra.tipoPedido, 'filme');
  assert.strictEqual(obra.tipoEncontrado, 'serie');
  assert.strictEqual(obra.corrigiuTipo, true);
  assert.match(obra.blocoRefinado, /Christopher Meloni como Nick Sax/);
  assert.strictEqual(ordem.length, 1);
  assert.ok(logs.some((l) => /fonte=TMDB.*resultado=sem-chave/.test(l)), logs.join('|'));
  assert.ok(logs.some((l) => /fonte=TVMaze.*resultado=achou/.test(l)), logs.join('|'));
  // Prompt manda corrigir o tipo na resposta.
  const prompt = ent.montarPromptObra({
    texto: 'sinopse desse filme', titulo, baseFactual: obra,
    tipoPedido: 'filme', tipoEncontrado: 'serie'
  });
  assert.match(prompt, /Achei como série, nao filme/);
});

test('cascata: serie nao achou no TVMaze -> pula pro TMDB, depois AniList', async () => {
  const ordem = [];
  const fetchMock = async (url, opcoes = {}) => {
    const u = String(url);
    if (u.includes('api.tvmaze.com')) { ordem.push('TVMaze'); return resposta(null, false); }
    if (u.includes('/search/movie')) {
      ordem.push('TMDB');
      return resposta({ results: [{ id: 9, title: 'Obra Z', release_date: '2021-01-01', overview: 'Resumo.' }] });
    }
    if (u.includes('api.themoviedb.org')) {
      return resposta({
        title: 'Obra Z', release_date: '2021-01-01', overview: 'Resumo completo.',
        genres: [], credits: { cast: [{ name: 'Atriz Y', character: 'Heroina' }] }
      });
    }
    if (u.includes('graphql.anilist.co')) { ordem.push('AniList'); return resposta({ data: { Media: null } }); }
    throw new Error('fetch nao mockado: ' + u);
  };
  const obra = await ent.buscarObra(
    { titulo: 'Obra Z', tipo: 'serie' },
    { fetchImpl: fetchMock, tmdbKey: 'chave-teste', log: () => {} }
  );
  assert.deepStrictEqual(ordem, ['TVMaze', 'TMDB']);
  assert.strictEqual(obra.tipoEncontrado, 'filme');
  assert.strictEqual(obra.corrigiuTipo, true);
});

test('cascata: anime nao achou na AniList -> TVMaze; titulo incompativel nao encerra', async () => {
  const ordem = [];
  const fetchMock = async (url, opcoes = {}) => {
    const u = String(url);
    if (u.includes('graphql.anilist.co')) {
      const corpo = JSON.parse(opcoes.body);
      ordem.push('AniList:' + corpo.variables.type);
      // Devolve outra obra: incompativel, cascata continua.
      return resposta({ data: { Media: {
        title: { english: 'Outra Coisa', romaji: 'Outra Coisa' },
        startDate: { year: 2000 }, endDate: {}, genres: [],
        description: 'Nada a ver.', siteUrl: '', characters: { nodes: [] }
      } } });
    }
    if (u.includes('api.tvmaze.com')) {
      ordem.push('TVMaze');
      return resposta({
        name: 'Obra W', premiered: '2020-01-01', ended: '',
        genres: [], summary: '<p>Sinopse W.</p>', url: '',
        _embedded: { cast: [] }
      });
    }
    throw new Error('fetch nao mockado: ' + u);
  };
  const obra = await ent.buscarObra(
    { titulo: 'Obra W', tipo: 'anime' },
    { fetchImpl: fetchMock, tmdbKey: '', log: () => {} }
  );
  assert.deepStrictEqual(ordem, ['AniList:ANIME', 'TVMaze']);
  assert.strictEqual(obra.tipoEncontrado, 'serie');
  assert.strictEqual(obra.corrigiuTipo, true);
});

test('cascata: erro numa fonte pula pra proxima; nenhuma acha -> null e recusa com emoji', async () => {
  const logs = [];
  const fetchMock = async () => { throw new Error('rede caiu'); };
  const obra = await ent.buscarObra(
    { titulo: 'Nada Aqui', tipo: 'manga' },
    { fetchImpl: fetchMock, tmdbKey: '', log: (l) => logs.push(l) }
  );
  assert.strictEqual(obra, null);
  assert.ok(logs.filter((l) => /resultado=erro/.test(l)).length >= 3, logs.join('|'));
  const recusa = ent.respostaSemBaseObra('Nada Aqui');
  assert.ok(recusa.startsWith('🎬 '), recusa);
  assert.ok(recusa.endsWith(' 🍿'), recusa);
  assert.match(recusa, /não vou inventar/i);
  assert.deepStrictEqual(
    ent.ordemCascata('filme').map((p) => p.fonte + ':' + p.tipo),
    ['TMDB:filme', 'TVMaze:serie', 'AniList:anime', 'AniList:manga']
  );
});
