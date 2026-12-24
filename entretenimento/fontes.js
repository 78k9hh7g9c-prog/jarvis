// entretenimento/fontes.js
// Fontes de obra sem inventar: series no TVMaze (gratis, sem chave),
// anime/manga na AniList (gratis, sem chave, dados publicos) e filmes no
// TMDB somente se TMDB_API_KEY existir no env da hospedagem. Sem fonte
// ou sem resultado, devolve null e quem chama cai na busca factual
// (Wikipedia na cadeia) — nunca completa elenco/trama da cabeca.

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

function blocoObra({ fonte, titulo, anos, generos, sinopse, elenco, link }) {
  const linhas = [`Fonte: ${fonte}`, `Titulo: ${titulo}`];
  if (anos) linhas.push(`Anos: ${anos}`);
  if (generos && generos.length) linhas.push(`Generos: ${generos.join(', ')}`);
  if (elenco && elenco.length) linhas.push(`Elenco: ${elenco.join(', ')}`);
  if (sinopse) linhas.push(`Sinopse da fonte: ${sinopse}`);
  if (link) linhas.push(`Link: ${link}`);
  return { blocoRefinado: linhas.join('\n'), semBase: false, contradicoes: [], linksPermitidos: link ? [link] : [], fonte, titulo };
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
    fonte: 'TVMaze', titulo: dados.name, anos,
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
    fonte: 'AniList', titulo: nome, anos, generos: media.genres || [],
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
    fonte: 'TMDB', titulo: base.title || filme.title,
    anos: String(base.release_date || filme.release_date || '').slice(0, 4),
    generos: (base.genres || []).map((g) => g.name).filter(Boolean),
    sinopse: base.overview || filme.overview || '', elenco,
    link: 'https://www.themoviedb.org/movie/' + filme.id
  });
}

// Roteia pela fonte certa; qualquer falha vira null pro fallback factual.
async function buscarObra({ titulo, tipo = 'serie' } = {}, opcoes = {}) {
  const nome = String(titulo || '').trim();
  if (!nome) return null;
  const fetchImpl = opcoes.fetchImpl || fetch;
  try {
    if (tipo === 'anime' || tipo === 'manga') return await buscarAniList(nome, tipo, fetchImpl);
    if (tipo === 'filme') return await buscarFilmeTMDB(nome, fetchImpl, opcoes.tmdbKey);
    return await buscarSerieTVMaze(nome, fetchImpl);
  } catch {
    return null;
  }
}

module.exports = { buscarObra, buscarSerieTVMaze, buscarAniList, buscarFilmeTMDB, limparHtml };
