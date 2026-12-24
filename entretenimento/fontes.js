// entretenimento/fontes.js
// Fontes de obra sem inventar, em cascata: primeiro a fonte principal do
// tipo pedido, depois as outras sucessivamente ate achar titulo compativel
// (pediu "filme" mas era serie: TMDB -> TVMaze -> AniList -> busca factual
// de quem chama). Series no TVMaze (gratis, sem chave), anime/manga na
// AniList (gratis, sem chave) e filmes no TMDB somente se TMDB_API_KEY
// existir no env. Sem resultado compativel, devolve null — nunca completa
// elenco/trama da cabeca.

const TIMEOUT_MS = 15000;

function limparHtml(texto) {
  return String(texto || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchJson(fetchImpl, url, opcoes = {}) {
  const resp = await fetchImpl(url, { ...opcoes, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!resp || !resp.ok) return null;
  return resp.json();
}

function blocoObra({ fonte, titulo, tipoEncontrado, titulosAlternativos = [], anos, generos, sinopse, elenco, link }) {
  const linhas = [`Fonte: ${fonte}`, `Titulo: ${titulo}`];
  if (tipoEncontrado) linhas.push(`Tipo: ${tipoEncontrado}`);
  if (anos) linhas.push(`Anos: ${anos}`);
  if (generos && generos.length) linhas.push(`Generos: ${generos.join(', ')}`);
  if (elenco && elenco.length) linhas.push(`Elenco: ${elenco.join(', ')}`);
  if (sinopse) linhas.push(`Sinopse da fonte: ${sinopse}`);
  if (link) linhas.push(`Link: ${link}`);
  return {
    blocoRefinado: linhas.join('\n'), semBase: false, contradicoes: [],
    linksPermitidos: link ? [link] : [], fonte, titulo, tipoEncontrado,
    titulosAlternativos: titulosAlternativos.filter(Boolean)
  };
}

function normalizarTitulo(texto) {
  return String(texto || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

// Resultado so vale se o titulo da fonte combina com o pedido; obra
// diferente com nome parecido nao encerra a cascata nem vira sinopse.
function tituloCompativel(pedido, resultado) {
  const alvo = normalizarTitulo(pedido);
  if (!alvo || !resultado) return false;
  const candidatos = [resultado.titulo, ...(resultado.titulosAlternativos || [])]
    .map(normalizarTitulo).filter(Boolean);
  return candidatos.some((c) => c === alvo || c.startsWith(alvo + ' ') || alvo.startsWith(c + ' '));
}

// Serie: TVMaze singlesearch + elenco embutido.
async function buscarSerieTVMaze(titulo, fetchImpl = fetch) {
  const url = 'https://api.tvmaze.com/singlesearch/shows?q=' +
    encodeURIComponent(titulo) + '&embed=cast';
  const dados = await fetchJson(fetchImpl, url);
  if (!dados || !dados.name) return null;
  const elenco = (((dados._embedded || {}).cast) || [])
    .slice(0, 6)
    .map((c) => {
      const pessoa = c.person && c.person.name;
      const personagem = c.character && c.character.name;
      return pessoa && personagem ? `${pessoa} como ${personagem}` : pessoa;
    })
    .filter(Boolean);
  const anos = [String(dados.premiered || '').slice(0, 4), String(dados.ended || '').slice(0, 4)]
    .filter(Boolean).join('-');
  return blocoObra({
    fonte: 'TVMaze', titulo: dados.name, tipoEncontrado: 'serie', anos,
    generos: dados.genres || [], sinopse: limparHtml(dados.summary),
    elenco, link: dados.url || ''
  });
}

// Anime/manga: AniList GraphQL publica, sem chave.
async function buscarAniList(titulo, tipo, fetchImpl = fetch) {
  const query = `query ($search: String, $type: MediaType) {
    Media(search: $search, type: $type) {
      title { romaji english native }
      startDate { year } endDate { year }
      genres description(asHtml: false) siteUrl episodes chapters
      characters(sort: ROLE, perPage: 6) { nodes { name { full } } }
    }
  }`;
  const dados = await fetchJson(fetchImpl, 'https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query, variables: { search: titulo, type: tipo === 'manga' ? 'MANGA' : 'ANIME' } })
  });
  const media = dados && dados.data && dados.data.Media;
  if (!media) return null;
  const nome = (media.title && (media.title.english || media.title.romaji || media.title.native)) || titulo;
  const anos = [media.startDate && media.startDate.year, media.endDate && media.endDate.year]
    .filter(Boolean).join('-');
  const elenco = (((media.characters || {}).nodes) || [])
    .map((n) => n && n.name && n.name.full).filter(Boolean);
  return blocoObra({
    fonte: 'AniList', titulo: nome, tipoEncontrado: tipo === 'manga' ? 'manga' : 'anime',
    titulosAlternativos: media.title ? [media.title.romaji, media.title.english, media.title.native] : [], anos, generos: media.genres || [],
    sinopse: limparHtml(media.description), elenco, link: media.siteUrl || ''
  });
}

// Filme: TMDB so com chave opcional no env; sem chave, null (fallback).
async function buscarFilmeTMDB(titulo, fetchImpl = fetch, chave = process.env.TMDB_API_KEY) {
  if (!chave) return null;
  const busca = await fetchJson(fetchImpl,
    'https://api.themoviedb.org/3/search/movie?language=pt-BR&query=' +
    encodeURIComponent(titulo) + '&api_key=' + encodeURIComponent(chave));
  const filme = busca && Array.isArray(busca.results) && busca.results[0];
  if (!filme || !filme.id) return null;
  const detalhes = await fetchJson(fetchImpl,
    `https://api.themoviedb.org/3/movie/${filme.id}?language=pt-BR&append_to_response=credits&api_key=` +
    encodeURIComponent(chave));
  const base = detalhes || filme;
  const elenco = (((base.credits || {}).cast) || [])
    .slice(0, 6)
    .map((c) => c.character ? `${c.name} como ${c.character}` : c.name)
    .filter(Boolean);
  return blocoObra({
    fonte: 'TMDB', titulo: base.title || filme.title, tipoEncontrado: 'filme',
    titulosAlternativos: [filme.title, filme.original_title, base.original_title],
    anos: String(base.release_date || filme.release_date || '').slice(0, 4),
    generos: (base.genres || []).map((g) => g.name).filter(Boolean),
    sinopse: base.overview || filme.overview || '', elenco,
    link: 'https://www.themoviedb.org/movie/' + filme.id
  });
}

// Cascata: principal do tipo pedido primeiro, depois as outras fontes
// sucessivamente ate o primeiro titulo compativel. Erro/nao-achou numa
// fonte nao desiste: pula pra proxima. Log so com fonte/tipo/resultado,
// sem titulo, chave nem numero.
function ordemCascata(tipo) {
  const tmdb = { fonte: 'TMDB', tipo: 'filme' };
  const tvmaze = { fonte: 'TVMaze', tipo: 'serie' };
  const anime = { fonte: 'AniList', tipo: 'anime' };
  const manga = { fonte: 'AniList', tipo: 'manga' };
  if (tipo === 'filme') return [tmdb, tvmaze, anime, manga];
  if (tipo === 'anime') return [anime, tvmaze, tmdb, manga];
  if (tipo === 'manga') return [manga, anime, tvmaze, tmdb];
  if (tipo === 'serie') return [tvmaze, tmdb, anime, manga];
  return [];
}

async function buscarObra({ titulo, tipo = 'serie' } = {}, opcoes = {}) {
  const nome = String(titulo || '').trim();
  if (!nome) return null;
  const fetchImpl = opcoes.fetchImpl || fetch;
  const log = typeof opcoes.log === 'function' ? opcoes.log : (linha) => console.log(linha);
  const chaveTmdb = opcoes.tmdbKey !== undefined ? opcoes.tmdbKey : process.env.TMDB_API_KEY;
  for (const passo of ordemCascata(tipo)) {
    if (passo.fonte === 'TMDB' && !chaveTmdb) {
      log(`[entretenimento] fonte=TMDB tipoPedido=${tipo} resultado=sem-chave`);
      continue;
    }
    let resultado = null;
    try {
      if (passo.fonte === 'TMDB') resultado = await buscarFilmeTMDB(nome, fetchImpl, chaveTmdb);
      else if (passo.fonte === 'TVMaze') resultado = await buscarSerieTVMaze(nome, fetchImpl);
      else resultado = await buscarAniList(nome, passo.tipo, fetchImpl);
    } catch {
      log(`[entretenimento] fonte=${passo.fonte} tipo=${passo.tipo} tipoPedido=${tipo} resultado=erro`);
      continue;
    }
    if (!resultado || !tituloCompativel(nome, resultado)) {
      log(`[entretenimento] fonte=${passo.fonte} tipo=${passo.tipo} tipoPedido=${tipo} resultado=nao-achou`);
      continue;
    }
    const tipoEncontrado = resultado.tipoEncontrado || passo.tipo;
    log(`[entretenimento] fonte=${passo.fonte} tipo=${tipoEncontrado} tipoPedido=${tipo} resultado=achou`);
    return {
      ...resultado,
      tipoPedido: tipo,
      tipoEncontrado,
      corrigiuTipo: tipoEncontrado !== tipo
    };
  }
  return null;
}

module.exports = {
  buscarObra, buscarSerieTVMaze, buscarAniList, buscarFilmeTMDB,
  limparHtml, ordemCascata, tituloCompativel
};
