// assuntos/entretenimento/fontes.js
// Fontes de obra sem inventar, em cascata: primeiro a fonte principal do
// tipo pedido, depois as outras sucessivamente ate achar MATCH EXATO de
// titulo (pediu "filme" mas era serie: TMDB -> TVMaze -> AniList -> busca
// factual de quem chama). Cada fonte devolve a LISTA de resultados e so
// vale titulo/alternativo exatamente igual ao pedido normalizado — o
// primeiro resultado da busca nunca e aceito so por ter vindo primeiro
// (foto HAPPY! nao pode virar "Off Campus"). Homonimos exatos desempatam
// pelo contexto da foto/fala (ano, genero, elenco, canal). Series no
// TVMaze (gratis, sem chave), anime/manga na AniList (gratis, sem chave)
// e filmes no TMDB somente se TMDB_API_KEY existir no env. Sem match
// exato em nenhuma, devolve null — nunca completa elenco/trama da cabeca.

const { normalizar } = require('../../core/texto');
const { consolidarEvidencias } = require('../../core/intencao'); // Divergencia tipada sem escolha silenciosa
const { limparHtml } = require('../../apis/fontes/auxiliares'); // limparHtml unico (forte)

const TIMEOUT_MS = 15000;

async function fetchJson(fetchImpl, url, opcoes = {}) {
  const resp = await fetchImpl(url, { ...opcoes, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!resp || !resp.ok) return null;
  return resp.json();
}

// Evidencia tipada da obra: campos diferentes nao se misturam.
// primeiraPublicacao != anoEdicao != anoTraducao; estreia !=
// periodoSerie; paginasEdicao e da edicao encontrada, nao da obra
// em abstrato. `anos` fica como legado de exibicao/desempate.
function normalizarEvidencia(evidencia = {}, legado = {}) {
  const ev = {
    primeiraPublicacao: '', anoEdicao: '', anoTraducao: '',
    estreia: '', periodoSerie: '', primeiroVolume: '',
    autor: legado.autor || '', editora: legado.editora || '',
    paginasEdicao: legado.paginas || 0,
    divergencias: []
  };
  for (const campo of Object.keys(ev)) {
    if (evidencia[campo] !== undefined && evidencia[campo] !== null) ev[campo] = evidencia[campo];
  }
  ev.paginasEdicao = Number(ev.paginasEdicao) || 0;
  if (!Array.isArray(ev.divergencias)) ev.divergencias = [];
  return ev;
}

function blocoObra({ fonte, titulo, tipoEncontrado, titulosAlternativos = [], anos, generos, sinopse, elenco, link, temporadas, episodios, nota, plataforma, status, duracao, autor, editora, paginas, primeiroDaSerie = false, serieTitulo = '', evidencia = {}, contradicoes = [] }) {
  const ev = normalizarEvidencia(evidencia, { autor, editora, paginas });
  if (primeiroDaSerie && !ev.primeiroVolume) ev.primeiroVolume = titulo;
  const linhas = [`Fonte: ${fonte}`, `Titulo: ${titulo}`];
  if (tipoEncontrado) linhas.push(`Tipo: ${tipoEncontrado}`);
  if (ev.primeiraPublicacao) linhas.push(`Primeira publicacao: ${ev.primeiraPublicacao}`);
  if (ev.anoEdicao) linhas.push(`Ano da edicao: ${ev.anoEdicao} (edicao encontrada, nao primeira publicacao)`);
  if (ev.anoTraducao) linhas.push(`Ano da traducao: ${ev.anoTraducao}`);
  if (ev.estreia) linhas.push(`Estreia: ${ev.estreia}`);
  if (ev.periodoSerie) linhas.push(`Periodo da serie: ${ev.periodoSerie}`);
  if (ev.primeiroVolume) linhas.push(`Primeiro volume: ${ev.primeiroVolume}`);
  if (!ev.primeiraPublicacao && !ev.anoEdicao && !ev.estreia && !ev.periodoSerie && anos) {
    linhas.push(`Anos: ${anos}`);
  }
  if (generos && generos.length) linhas.push(`Generos: ${generos.join(', ')}`);
  if (elenco && elenco.length) linhas.push(`Elenco: ${elenco.join(', ')}`);
  if (temporadas) linhas.push(`Temporadas: ${temporadas}`);
  if (episodios) linhas.push(`Episodios: ${episodios}`);
  if (nota) linhas.push(`Nota na fonte: ${nota}`);
  if (plataforma) linhas.push(`Canal/plataforma na fonte: ${plataforma}`);
  if (status) linhas.push(`Status: ${status}`);
  if (duracao) linhas.push(`Duracao: ${duracao}`);
  if (ev.autor) linhas.push(`Autor: ${ev.autor}`);
  if (ev.editora) linhas.push(`Editora: ${ev.editora}`);
  if (ev.paginasEdicao) linhas.push(`Paginas da edicao encontrada: ${ev.paginasEdicao} (desta edicao, nao da obra em abstrato)`);
  for (const d of ev.divergencias) {
    linhas.push(`Divergencia no campo ${d.campo}: ${(d.valores || []).join(' x ')}` +
      (d.regra ? ` (regra deterministica: ${d.regra})` : ' (sem escolha silenciosa)'));
  }
  if (primeiroDaSerie) linhas.push(`Primeiro livro da serie: ${serieTitulo}`);
  if (sinopse) linhas.push(`Sinopse da fonte: ${sinopse}`);
  if (link) linhas.push(`Link: ${link}`);
  const contradicoesFinais = [...(contradicoes || []),
    ...ev.divergencias.map((d) => `Divergencia em ${d.campo}: ${(d.valores || []).join(' x ')}`)];
  return {
    blocoRefinado: linhas.join('\n'), semBase: false,
    contradicoes: contradicoesFinais,
    linksPermitidos: link ? [link] : [], fonte, titulo, tipoEncontrado,
    titulosAlternativos: titulosAlternativos.filter(Boolean),
    anos: anos || ev.primeiraPublicacao || ev.estreia || ev.periodoSerie || ev.anoEdicao || '',
    generos: generos || [], elenco: elenco || [],
    sinopse: sinopse || '', temporadas: temporadas || 0,
    episodios: episodios || 0, nota: nota || '',
    plataforma: plataforma || '', status: status || '', duracao: duracao || '',
    autor: ev.autor || '', editora: ev.editora || '', paginas: ev.paginasEdicao || 0,
    evidencia: ev,
    primeiroDaSerie: Boolean(primeiroDaSerie), serieTitulo: serieTitulo || ''
  };
}

// Titulo de obra: canonica + "&" vira "e" + artigo inicial fora.
function normalizarTitulo(texto) {
  return normalizar(String(texto || '').replace(/&/g, ' e '))
    .replace(/^(the|a|an|o|os|as|um|uma)\s+/, '');
}

// Match EXATO: titulo ou alternativo da fonte igual ao pedido depois de
// normalizar (acento, caixa, pontuacao, artigo inicial). Prefixo nao vale:
// "Happy" nao casa "Happy Endings", "Off" nao casa "Off Campus".
function tituloExato(pedido, resultado) {
  const alvo = normalizarTitulo(pedido);
  if (!alvo || !resultado) return false;
  const candidatos = [resultado.titulo, ...(resultado.titulosAlternativos || [])]
    .map(normalizarTitulo).filter(Boolean);
  return candidatos.some((c) => c === alvo);
}

// Nome antigo mantido, semantica nova: compativel = exato.
const tituloCompativel = tituloExato;

// Desempate de homonimos exatos pelo contexto da foto/fala: ano citado,
// genero, nome do elenco ou canal que aparecem no contexto pontuam.
function pontuarContexto(resultado, contexto) {
  const ctx = ' ' + normalizarTitulo(contexto) + ' ';
  if (ctx.trim().length < 3) return 0;
  let pontos = 0;
  const ano = String(resultado.anos || '').slice(0, 4);
  if (ano && ctx.includes(' ' + ano + ' ')) pontos += 3;
  for (const genero of resultado.generos || []) {
    const g = normalizarTitulo(genero);
    if (g && ctx.includes(g)) pontos += 2;
  }
  for (const pessoa of resultado.elenco || []) {
    const nome = normalizarTitulo(String(pessoa).split(' como ')[0]);
    if (nome && nome.includes(' ') && ctx.includes(nome)) pontos += 4;
  }
  if (resultado.canal && ctx.includes(normalizarTitulo(resultado.canal))) pontos += 2;
  const autor = normalizarTitulo(resultado.autor || '');
  if (autor && autor.includes(' ') && ctx.includes(autor)) pontos += 4;
  else if (autor) {
    // Sobrenome citado sozinho ("livro do Herbert") tambem desempata
    // homonimo; token curto/comum nao pontua.
    const sobrenome = autor.split(' ').filter((p) => p.length >= 4).pop();
    if (sobrenome && ctx.includes(' ' + sobrenome + ' ')) pontos += 4;
  }
  return pontos;
}

// Da lista da fonte, so os de titulo exato; entre homonimos vence quem o
// contexto da foto/fala confirma, depois a relevancia da propria fonte.
function escolherExato(pedido, resultados, contexto = '') {
  const exatos = (resultados || []).filter((r) => tituloExato(pedido, r));
  if (!exatos.length) return null;
  return exatos
    .map((r, i) => ({ r, i, pontos: pontuarContexto(r, contexto) }))
    .sort((a, b) => (b.pontos - a.pontos) || ((b.r.relevancia || 0) - (a.r.relevancia || 0)) || (a.i - b.i))[0].r;
}

// Livro: entre registros exatos/alternativos do mesmo autor, a
// primeira publicacao vence edicao/traducao posterior (Duna 2015 nao
// apaga Dune/Duna 1965). Homonimo de outro autor nao entra no desempate.
// Divergencia no mesmo campo tipado fica registrada na evidencia e
// no bloco; a regra deterministica (menor ano da mesma obra/autor)
// nao e escolha silenciosa do LLM.
// "Frank Herbert" e "Herbert, Frank" sao o mesmo autor: compara o
// conjunto de tokens, nao a ordem da fonte.
function autorEquivalente(a, b) {
  const tokens = (v) => normalizarTitulo(v || '').split(' ').filter(Boolean).sort().join(' ');
  return tokens(a) === tokens(b);
}

function escolherLivroExato(pedido, candidatos, contexto = '') {
  const exatos = (candidatos || []).filter((r) => tituloExato(pedido, r));
  if (!exatos.length) return null;
  const ordenados = exatos.map((r, i) => ({ r, i, pontos: pontuarContexto(r, contexto) }))
    .sort((a, b) => (b.pontos - a.pontos) ||
      // Homonimo sem autor nao vence registro com autor no empate.
      (Boolean(b.r.autor) - Boolean(a.r.autor)) ||
      ((b.r.relevancia || 0) - (a.r.relevancia || 0)) || (a.i - b.i));
  const melhor = ordenados[0];
  const autor = normalizarTitulo(melhor.r.autor || '');
  // Autor ausente nao aceita todos: so registros tambem sem autor.
  const mesmoAutor = ordenados.filter(({ r }) =>
    autorEquivalente(r.autor || '', melhor.r.autor || ''));
  const comPrimeira = mesmoAutor.filter(({ r }) => r.evidencia && r.evidencia.primeiraPublicacao);
  if (comPrimeira.length) {
    const escolhido = comPrimeira.slice().sort((a, b) =>
      (b.pontos - a.pontos) ||
      String(a.r.evidencia.primeiraPublicacao).localeCompare(String(b.r.evidencia.primeiraPublicacao)) ||
      (a.i - b.i))[0].r;
    const consolidada = consolidarEvidencias(comPrimeira.map(({ r }) => ({
      fonte: r.fonte, campo: 'primeiraPublicacao', valor: r.evidencia.primeiraPublicacao
    })));
    // Valor divergente de primeira publicacao NUNCA vira anoEdicao:
    // edicao so vem do campo anoEdicao tipado.
    const anosEdicao = mesmoAutor
      .map(({ r }) => r.evidencia && r.evidencia.anoEdicao)
      .filter(Boolean).sort();
    const valoresPrimeira = consolidada.campos.primeiraPublicacao
      ? consolidada.campos.primeiraPublicacao.valores.map(Number).filter(Boolean) : [];
    const menorPrimeira = valoresPrimeira.length
      ? String(Math.min(...valoresPrimeira)) : '';
    const divergencias = consolidada.divergencias.map((d) => ({
      ...d, regra: 'divergencia-mencionada-menor-ano-mesma-obra-autor'
    }));
    if (!divergencias.length && anosEdicao.length <= 1) return escolhido;
    return blocoObra({
      fonte: escolhido.fonte, titulo: escolhido.titulo,
      tipoEncontrado: escolhido.tipoEncontrado,
      titulosAlternativos: escolhido.titulosAlternativos,
      anos: menorPrimeira || escolhido.evidencia.primeiraPublicacao,
      generos: escolhido.generos, sinopse: escolhido.sinopse,
      elenco: escolhido.elenco, link: escolhido.linksPermitidos[0] || '',
      autor: escolhido.autor, editora: escolhido.editora,
      paginas: escolhido.paginas,
      evidencia: {
        ...escolhido.evidencia,
        primeiraPublicacao: menorPrimeira || escolhido.evidencia.primeiraPublicacao,
        anoEdicao: anosEdicao.length ? anosEdicao[anosEdicao.length - 1] : '',
        divergencias
      }
    });
  }
  // Sem primeira publicacao tipada (ex.: so edicoes do Google Books):
  // escolhe a edicao mais antiga como EDICAO, nunca como primeira.
  const comEdicao = mesmoAutor.filter(({ r }) => r.evidencia && r.evidencia.anoEdicao);
  if (comEdicao.length) {
    return comEdicao.slice().sort((a, b) =>
      (b.pontos - a.pontos) ||
      String(a.r.evidencia.anoEdicao).localeCompare(String(b.r.evidencia.anoEdicao)) ||
      (a.i - b.i))[0].r;
  }
  return melhor.r;
}

// Nome de serie sem livro exato ("Harry Potter"): so aceita como serie
// com 2+ volumes prefixados do mesmo autor; responde o mais antigo,
// marcado como primeiro livro, nunca fingindo titulo exato.
function escolherPrimeiroDaSerie(pedido, candidatos) {
  const alvo = normalizarTitulo(pedido);
  const prefixados = (candidatos || []).filter((r) => (r.anos || (r.evidencia && r.evidencia.primeiraPublicacao)) &&
    normalizarTitulo(r.titulo).startsWith(alvo + ' '));
  const porAutor = new Map();
  for (const r of prefixados) {
    const autor = normalizarTitulo(r.autor || '');
    if (!porAutor.has(autor)) porAutor.set(autor, []);
    porAutor.get(autor).push(r);
  }
  const grupos = [...porAutor.values()].filter((g) => g.length >= 2)
    .sort((a, b) => b.length - a.length);
  if (!grupos.length) return null;
  const primeiro = grupos[0].slice().sort((a, b) =>
    String((a.evidencia && a.evidencia.primeiraPublicacao) || a.anos).localeCompare(String((b.evidencia && b.evidencia.primeiraPublicacao) || b.anos)) || ((b.relevancia || 0) - (a.relevancia || 0)))[0];
  return blocoObra({
    fonte: primeiro.fonte, titulo: primeiro.titulo,
    tipoEncontrado: primeiro.tipoEncontrado,
    titulosAlternativos: primeiro.titulosAlternativos,
    anos: primeiro.anos, generos: primeiro.generos, sinopse: primeiro.sinopse,
    elenco: primeiro.elenco, link: primeiro.linksPermitidos[0] || '',
    autor: primeiro.autor, editora: primeiro.editora, paginas: primeiro.paginas,
    primeiroDaSerie: true, serieTitulo: pedido,
    evidencia: { ...(primeiro.evidencia || {}), primeiroVolume: primeiro.titulo }
  });
}

// Serie: TVMaze /search/shows devolve a lista; singlesearch (um palpite
// so) nao e mais usado. Aceita tambem o formato antigo de objeto unico.
async function buscarSerieTVMaze(titulo, fetchImpl = fetch, contexto = '') {
  const url = 'https://api.tvmaze.com/search/shows?q=' + encodeURIComponent(titulo);
  const dados = await fetchJson(fetchImpl, url);
  const lista = Array.isArray(dados)
    ? dados.map((item) => ({ show: item && item.show ? item.show : item, score: item && item.score }))
    : (dados && dados.name ? [{ show: dados, score: 0 }] : []);
  const candidatos = lista.filter((i) => i.show && i.show.name).map(({ show, score }) => {
    const elenco = (((show._embedded || {}).cast) || [])
      .slice(0, 6)
      .map((c) => {
        const pessoa = c.person && c.person.name;
        const personagem = c.character && c.character.name;
        return pessoa && personagem ? `${pessoa} como ${personagem}` : pessoa;
      })
      .filter(Boolean);
    const anos = [String(show.premiered || '').slice(0, 4), String(show.ended || '').slice(0, 4)]
      .filter(Boolean).join('-');
    return {
      ...blocoObra({
        fonte: 'TVMaze', titulo: show.name, tipoEncontrado: 'serie', anos,
        generos: show.genres || [], sinopse: limparHtml(show.summary),
        elenco, link: show.url || '',
        nota: show.rating && show.rating.average ? String(show.rating.average) : '',
        plataforma: (show.network && show.network.name) || (show.webChannel && show.webChannel.name) || '',
        status: show.status || '',
        duracao: show.averageRuntime || show.runtime ? `${show.averageRuntime || show.runtime} min` : '',
        evidencia: {
          estreia: String(show.premiered || '').slice(0, 4),
          periodoSerie: anos
        }
      }),
      relevancia: Number(score) || 0,
      canal: (show.network && show.network.name) || (show.webChannel && show.webChannel.name) || '',
      idFonte: show.id || null
    };
  });
  const escolhido = escolherExato(titulo, candidatos, contexto);
  if (!escolhido) return null;
  // Lista de busca nao traz elenco/temporadas: busca cast e seasons da
  // obra escolhida pra base completa (continuacao nao inventa fato).
  if (escolhido.idFonte && (!escolhido.elenco.length || !escolhido.temporadas)) {
    let elenco = escolhido.elenco;
    let temporadas = escolhido.temporadas || 0;
    let episodios = escolhido.episodios || 0;
    try {
      if (!elenco.length) {
        const cast = await fetchJson(fetchImpl,
          `https://api.tvmaze.com/shows/${escolhido.idFonte}/cast`);
        if (Array.isArray(cast) && cast.length) {
          elenco = cast.slice(0, 6).map((c) => {
            const pessoa = c.person && c.person.name;
            const personagem = c.character && c.character.name;
            return pessoa && personagem ? `${pessoa} como ${personagem}` : pessoa;
          }).filter(Boolean);
        }
      }
    } catch { /* sem elenco, sinopse da lista ja basta */ }
    try {
      const seasons = await fetchJson(fetchImpl,
        `https://api.tvmaze.com/shows/${escolhido.idFonte}/seasons`);
      if (Array.isArray(seasons) && seasons.length) {
        temporadas = seasons.length;
        episodios = seasons.reduce((n, t) => n + (Number(t.episodeOrder) || 0), 0);
      }
    } catch { /* sem temporadas na fonte: nao confirma, nao inventa */ }
    if (elenco.length || temporadas) {
      return blocoObra({
        fonte: escolhido.fonte, titulo: escolhido.titulo,
        tipoEncontrado: escolhido.tipoEncontrado,
        titulosAlternativos: escolhido.titulosAlternativos,
        anos: escolhido.anos, generos: escolhido.generos,
        sinopse: escolhido.sinopse, elenco, temporadas, episodios,
        nota: escolhido.nota, plataforma: escolhido.plataforma,
        status: escolhido.status, duracao: escolhido.duracao,
        link: escolhido.linksPermitidos[0] || '',
        evidencia: escolhido.evidencia
      });
    }
  }
  return escolhido;
}

// Anime/manga: AniList GraphQL publica, sem chave. Page com a lista,
// match exato entre romaji/english/native/synonyms.
async function buscarAniList(titulo, tipo, fetchImpl = fetch, contexto = '') {
  const query = `query ($search: String, $type: MediaType) {
    Page(page: 1, perPage: 10) {
      media(search: $search, type: $type) {
        title { romaji english native }
        synonyms
        startDate { year } endDate { year }
        genres description(asHtml: false) siteUrl episodes chapters averageScore status duration
        characters(sort: ROLE, perPage: 6) { nodes { name { full } } }
      }
    }
  }`;
  const dados = await fetchJson(fetchImpl, 'https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query, variables: { search: titulo, type: tipo === 'manga' ? 'MANGA' : 'ANIME' } })
  });
  const medias = (dados && dados.data && dados.data.Page && dados.data.Page.media) ||
    (dados && dados.data && dados.data.Media ? [dados.data.Media] : []);
  const candidatos = medias.filter(Boolean).map((media, i) => {
    const nome = (media.title && (media.title.english || media.title.romaji || media.title.native)) || '';
    const anos = [media.startDate && media.startDate.year, media.endDate && media.endDate.year]
      .filter(Boolean).join('-');
    const elenco = (((media.characters || {}).nodes) || [])
      .map((n) => n && n.name && n.name.full).filter(Boolean);
    return {
      ...blocoObra({
        fonte: 'AniList', titulo: nome, tipoEncontrado: tipo === 'manga' ? 'manga' : 'anime',
        titulosAlternativos: [
          ...(media.title ? [media.title.romaji, media.title.english, media.title.native] : []),
          ...(media.synonyms || [])
        ], anos, generos: media.genres || [],
        sinopse: limparHtml(media.description), elenco, link: media.siteUrl || '',
        episodios: media.episodes || media.chapters || 0,
        nota: media.averageScore ? String(media.averageScore) + '/100' : '',
        status: media.status || '',
        duracao: media.duration ? `${media.duration} min` : '',
        evidencia: {
          estreia: media.startDate && media.startDate.year ? String(media.startDate.year) : '',
          periodoSerie: anos
        }
      }),
      relevancia: -i
    };
  });
  return escolherExato(titulo, candidatos, contexto);
}

// Filme: TMDB so com chave opcional no env; sem chave, null (fallback).
// Percorre os resultados ate o titulo exato; results[0] nao vale sozinho.
async function buscarFilmeTMDB(titulo, fetchImpl = fetch, chave = process.env.TMDB_API_KEY, contexto = '') {
  if (!chave) return null;
  const busca = await fetchJson(fetchImpl,
    'https://api.themoviedb.org/3/search/movie?language=pt-BR&query=' +
    encodeURIComponent(titulo) + '&api_key=' + encodeURIComponent(chave));
  const resultados = (busca && Array.isArray(busca.results)) ? busca.results : [];
  const candidatos = resultados.filter((f) => f && f.id).map((f, i) => ({
    titulo: f.title || '',
    titulosAlternativos: [f.title, f.original_title],
    anos: String(f.release_date || '').slice(0, 4),
    generos: [], elenco: [], relevancia: -i, bruto: f
  }));
  const escolhido = escolherExato(titulo, candidatos, contexto);
  if (!escolhido) return null;
  const filme = escolhido.bruto;
  const detalhes = await fetchJson(fetchImpl,
    `https://api.themoviedb.org/3/movie/${filme.id}?language=pt-BR&append_to_response=credits&api_key=` +
    encodeURIComponent(chave));
  const base = detalhes || filme;
  // Detalhe tambem precisa ser a mesma obra do match exato.
  if (!tituloExato(titulo, {
    titulo: base.title || filme.title,
    titulosAlternativos: [filme.title, filme.original_title, base.original_title]
  })) return null;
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
    nota: base.vote_average ? String(base.vote_average) + '/10' : '',
    status: base.status || '',
    duracao: base.runtime ? `${base.runtime} min` : '',
    link: 'https://www.themoviedb.org/movie/' + filme.id,
    evidencia: {
      estreia: String(base.release_date || filme.release_date || '').slice(0, 4)
    }
  });
}


// Livro: Open Library (ano da primeira publicacao) -> Google Books.
// Match exato de titulo, igual as outras fontes.
async function buscarLivroOpenLibrary(titulo, fetchImpl = fetch, contexto = '') {
  const url = 'https://openlibrary.org/search.json?title=' + encodeURIComponent(titulo) +
    '&fields=title,alternative_title,first_publish_year,publish_year,author_name,key,number_of_pages_median&limit=20';
  const dados = await fetchJson(fetchImpl, url);
  const docs = (dados && Array.isArray(dados.docs)) ? dados.docs : [];
  const candidatos = docs.filter((d) => d && d.title).map((d, i) => {
    const anosEdicao = (Array.isArray(d.publish_year) ? d.publish_year : [])
      .map((a) => String(a).slice(0, 4)).filter((a) => /^\d{4}$/.test(a)).sort();
    return {
      ...blocoObra({
        fonte: 'Open Library', titulo: d.title, tipoEncontrado: 'livro',
        titulosAlternativos: [d.title, ...(d.alternative_title || [])],
        anos: d.first_publish_year ? String(d.first_publish_year) : '',
        autor: (d.author_name || []).join(', '),
        paginas: d.number_of_pages_median || 0,
        link: d.key ? 'https://openlibrary.org' + d.key : '',
        evidencia: {
          primeiraPublicacao: d.first_publish_year ? String(d.first_publish_year) : '',
          anoEdicao: anosEdicao.length ? anosEdicao[anosEdicao.length - 1] : '',
          autor: (d.author_name || []).join(', '),
          paginasEdicao: d.number_of_pages_median || 0
        }
      }), relevancia: -i
    };
  });
  return escolherLivroExato(titulo, candidatos, contexto) ||
    escolherPrimeiroDaSerie(titulo, candidatos);
}

async function buscarLivroGoogleBooks(titulo, fetchImpl = fetch, contexto = '') {
  const url = 'https://www.googleapis.com/books/v1/volumes?q=' +
    encodeURIComponent('intitle:"' + titulo + '"') + '&maxResults=20';
  const dados = await fetchJson(fetchImpl, url);
  const items = (dados && Array.isArray(dados.items)) ? dados.items : [];
  const candidatos = items.filter((i) => i && i.volumeInfo && i.volumeInfo.title).map((item, i) => {
    const v = item.volumeInfo;
    return {
      ...blocoObra({
        fonte: 'Google Books', titulo: v.title, tipoEncontrado: 'livro',
        titulosAlternativos: [v.title],
        anos: String(v.publishedDate || '').slice(0, 4),
        generos: v.categories || [], sinopse: limparHtml(v.description),
        autor: (v.authors || []).join(', '), editora: v.publisher || '',
        paginas: v.pageCount || 0, link: v.infoLink || v.canonicalVolumeLink || '',
        evidencia: {
          // publishedDate do Google Books e a data DESTA edicao;
          // sem corroboracao, nunca vira primeira publicacao.
          primeiraPublicacao: '',
          anoEdicao: String(v.publishedDate || '').slice(0, 4),
          autor: (v.authors || []).join(', '),
          editora: v.publisher || '',
          paginasEdicao: v.pageCount || 0
        }
      }), relevancia: -i
    };
  });
  // Google Books devolve edicoes: mais antiga continua sendo edicao.
  return escolherLivroExato(titulo, candidatos, contexto) ||
    escolherPrimeiroDaSerie(titulo, candidatos);
}

// Cascata: principal do tipo pedido primeiro, depois as outras fontes
// sucessivamente ate o primeiro MATCH EXATO. Incompativel/erro numa fonte
// nao desiste nem aceita obra errada: pula pra proxima. Log so com
// fonte/tipo/resultado, sem titulo, chave nem numero.
function ordemCascata(tipo) {
  const tmdb = { fonte: 'TMDB', tipo: 'filme' };
  const tvmaze = { fonte: 'TVMaze', tipo: 'serie' };
  const anime = { fonte: 'AniList', tipo: 'anime' };
  const manga = { fonte: 'AniList', tipo: 'manga' };
  const openlibrary = { fonte: 'Open Library', tipo: 'livro' };
  const googlebooks = { fonte: 'Google Books', tipo: 'livro' };
  if (tipo === 'filme') return [tmdb, tvmaze, anime, manga];
  if (tipo === 'anime') return [anime, tvmaze, tmdb, manga];
  if (tipo === 'manga') return [manga, anime, tvmaze, tmdb];
  if (tipo === 'serie') return [tvmaze, tmdb, anime, manga];
  if (tipo === 'livro') return [openlibrary, googlebooks, manga];
  return [];
}

async function buscarObra({ titulo, tipo = 'serie', contexto = '' } = {}, opcoes = {}) {
  const nome = String(titulo || '').trim();
  if (!nome) return null;
  const fetchImpl = opcoes.fetchImpl || fetch;
  const log = typeof opcoes.log === 'function' ? opcoes.log : (linha) => console.log(linha);
  const chaveTmdb = opcoes.tmdbKey !== undefined ? opcoes.tmdbKey : process.env.TMDB_API_KEY;
  const ctx = contexto || opcoes.contexto || '';
  for (const passo of ordemCascata(tipo)) {
    if (passo.fonte === 'TMDB' && !chaveTmdb) {
      log(`[entretenimento] fonte=TMDB tipoPedido=${tipo} resultado=sem-chave`);
      continue;
    }
    let resultado = null;
    try {
      if (passo.fonte === 'TMDB') resultado = await buscarFilmeTMDB(nome, fetchImpl, chaveTmdb, ctx);
      else if (passo.fonte === 'TVMaze') resultado = await buscarSerieTVMaze(nome, fetchImpl, ctx);
      else if (passo.fonte === 'Open Library') resultado = await buscarLivroOpenLibrary(nome, fetchImpl, ctx);
      else if (passo.fonte === 'Google Books') resultado = await buscarLivroGoogleBooks(nome, fetchImpl, ctx);
      else resultado = await buscarAniList(nome, passo.tipo, fetchImpl, ctx);
    } catch {
      log(`[entretenimento] fonte=${passo.fonte} tipo=${passo.tipo} tipoPedido=${tipo} resultado=erro`);
      continue;
    }
    const serieOk = resultado && resultado.primeiroDaSerie &&
      normalizarTitulo(resultado.serieTitulo || '') === normalizarTitulo(nome);
    if (!resultado || (!tituloExato(nome, resultado) && !serieOk)) {
      log(`[entretenimento] fonte=${passo.fonte} tipo=${passo.tipo} tipoPedido=${tipo} resultado=sem-match-exato`);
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
  buscarLivroOpenLibrary, buscarLivroGoogleBooks,
  limparHtml, ordemCascata, tituloCompativel, tituloExato,
  normalizarTitulo, escolherExato
};
