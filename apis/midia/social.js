// apis/midia/social.js
// Midias sociais (Instagram/TikTok/YouTube video e generico):
// link limpo, destino por plataforma, extracao da resposta,
// tentativas em ordem e memoria em RAM do formato que funcionou
// (uma so, neste modulo; limparMemoriaFormatos e a porta dela).

const {
  obterRapidApiKey,
  obterTimeoutMs,
  obterMaxAlbumItens,
  normalizarHostRapidApi,
  normalizarUrlRapidApi,
  resolverParRapidApi,
  descreverDestinoLog,
  chaveMemoriaFormato
} = require('./rapidapi');
const { extrairIdYouTube, criarItemMidia } = require('./youtube');

// API ja assinada que baixa YouTube e busca por nome; o /fetch dela
// tambem baixa TikTok sem marca d'agua, entao vira o padrao do TikTok
// (o padrao antigo, /json de outra API, devolve 404 does-not-exist).
const HOST_TUDO_EM_UM = 'instagram-tiktok-youtube-downloader.p.rapidapi.com';
const URL_TIKTOK_PADRAO = 'https://' + HOST_TUDO_EM_UM + '/fetch';
const URL_FETCH_TUDO_EM_UM = URL_TIKTOK_PADRAO; // /fetch generico: TikTok e reserva do Instagram

// Limpa parametros de rastreamento ou consulta de URLs de midia
function limparLinkSocial(link) {
  const l = String(link || '').trim(); // Limpa espacos do link
  const insta = l.match(/https?:\/\/(www\.)?instagram\.com\/(reel|p|reels)\/[^/?#]+/i); // Padrao de post/reel do Instagram
  if (insta) return insta[0] + '/'; // Mantem caminho canonico sem query
  const idYt = extrairIdYouTube(l); // Verifica se e link do YouTube
  if (idYt) return 'https://www.youtube.com/watch?v=' + idYt; // Padroniza link do YouTube
  return l.split('?')[0]; // Remove query string de TikTok e demais links
}

// Resolve host, URL e formato da RapidAPI conforme a plataforma do link e variaveis do .env
function resolverDestinoSocial(urlLimpa, preferenciaTipo = '') {
  const u = String(urlLimpa || '').toLowerCase(); // Normaliza URL para deteccao
  const hostGenerico = process.env.RAPIDAPI_HOST_SOCIAL; // Host social generico opcional
  const urlGenerica = process.env.RAPIDAPI_URL_SOCIAL; // URL social generica opcional

  if (u.includes('instagram.com')) {
    return {
      host: resolverParRapidApi([process.env.RAPIDAPI_HOST_INSTAGRAM, hostGenerico], 'instagram-downloader-v2-scraper-reels-igtv-posts-stories.p.rapidapi.com', 'RAPIDAPI_HOST_INSTAGRAM/SOCIAL', normalizarHostRapidApi),
      url: resolverParRapidApi([process.env.RAPIDAPI_URL_INSTAGRAM, urlGenerica], 'https://instagram-downloader-v2-scraper-reels-igtv-posts-stories.p.rapidapi.com/get-post', 'RAPIDAPI_URL_INSTAGRAM/SOCIAL', normalizarUrlRapidApi)
    };
  }
  if (u.includes('tiktok.com')) {
    const host = resolverParRapidApi([process.env.RAPIDAPI_HOST_TIKTOK, hostGenerico], HOST_TUDO_EM_UM, 'RAPIDAPI_HOST_TIKTOK/SOCIAL', normalizarHostRapidApi);
    const url = resolverParRapidApi([process.env.RAPIDAPI_URL_TIKTOK, urlGenerica], URL_TIKTOK_PADRAO, 'RAPIDAPI_URL_TIKTOK/SOCIAL', normalizarUrlRapidApi);
    let parsed = null;
    try { parsed = new URL(url); } catch { parsed = null; }
    // Host de uma API com URL de outra nunca funciona no gateway da
    // RapidAPI: par desencontrado cai pro padrao /fetch direto.
    if (!parsed || parsed.hostname.toLowerCase() !== host) {
      console.log('[MIDIA] tiktok par do .env desencontrado, usando padrao ' + descreverDestinoLog(HOST_TUDO_EM_UM, URL_TIKTOK_PADRAO));
      return { host: HOST_TUDO_EM_UM, url: URL_TIKTOK_PADRAO };
    }
    return { host, url };
  }
  if (u.includes('youtube.com') || u.includes('youtu.be')) {
    const formatoConfig = String(process.env.RAPIDAPI_YT_FORMAT || '').trim(); // Qualidade configurada no .env
    const formatoPadrao = preferenciaTipo === 'resumo' ? 'resumo'
      : preferenciaTipo === 'musica' ? 'mp3' : (formatoConfig || '1080p'); // Resumo: audio/menor qualidade
    return {
      host: normalizarHostRapidApi(process.env.RAPIDAPI_HOST_YT_VIDEO, 'instagram-tiktok-youtube-downloader.p.rapidapi.com', 'RAPIDAPI_HOST_YT_VIDEO'),
      url: normalizarUrlRapidApi(process.env.RAPIDAPI_URL_YT_VIDEO, 'https://instagram-tiktok-youtube-downloader.p.rapidapi.com/youtube/download', 'RAPIDAPI_URL_YT_VIDEO'),
      formatoYouTube: formatoPadrao
    };
  }
  return {
    host: normalizarHostRapidApi(hostGenerico, 'auto-download-all-in-one.p.rapidapi.com', 'RAPIDAPI_HOST_SOCIAL'),
    url: normalizarUrlRapidApi(urlGenerica, 'https://auto-download-all-in-one.p.rapidapi.com/v1/social/autolink', 'RAPIDAPI_URL_SOCIAL')
  }; // Fallback padrao quando plataforma nao e identificada
}

// Extrai candidatos de midia quando a resposta vier no formato { result: { video, audio, music_info } }
function extrairCandidatosTikTokResult(dados, preferenciaTipo = '') {
  const res = dados && dados.result && typeof dados.result === 'object' ? dados.result : null; // Objeto result do TikTok
  if (!res) return null; // Retorna nulo se nao houver objeto result

  const videoObj = res.video && typeof res.video === 'object' ? res.video : null; // Detalhes do video
  const audioObj = res.audio && typeof res.audio === 'object' ? res.audio : null; // Detalhes do audio
  const musicObj = res.music_info && typeof res.music_info === 'object' ? res.music_info : null; // Detalhes da musica

  const urlVideo = videoObj ? (videoObj.url || videoObj.download_url || videoObj.link) : ''; // Link direto do video
  const urlAudio = (audioObj && (audioObj.url || audioObj.download_url || audioObj.link))
    || (musicObj && (musicObj.audio_link || musicObj.url || musicObj.link))
    || ''; // Link direto do audio/musica

  const tituloBase = (videoObj && videoObj.title)
    || (audioObj && audioObj.title)
    || (musicObj && musicObj.title)
    || res.title
    || (dados && dados.title)
    || 'tiktok-midia'; // Titulo principal disponivel

  // Video e audio aqui sao alternativas do mesmo post, nao album: devolve so
  // o formato preferido (ou o que existir), senao baixa e envia os dois.
  const candidatos = []; // Itens montados para retorno
  if (preferenciaTipo === 'musica' || preferenciaTipo === 'resumo') {
    if (urlAudio) candidatos.push(criarItemMidia(urlAudio, 'musica', tituloBase, 'mp3'));
    else if (urlVideo) candidatos.push(criarItemMidia(urlVideo, 'video', tituloBase));
  } else {
    if (urlVideo) candidatos.push(criarItemMidia(urlVideo, 'video', tituloBase));
    else if (urlAudio) candidatos.push(criarItemMidia(urlAudio, 'musica', tituloBase, 'mp3'));
  }

  const filtrados = candidatos.filter(Boolean); // Remove itens nulos
  return filtrados.length ? { titulo: tituloBase, itens: filtrados } : null; // Devolve se encontrou midia
}

// Extrai titulo e lista limitada de itens de midia de respostas variadas da API social e YouTube
function extrairItensDeRespostaSocial(dados, preferenciaTipo = '') {
  const tiktokExtraido = extrairCandidatosTikTokResult(dados, preferenciaTipo); // Tenta formato result.video / result.audio
  if (tiktokExtraido) return tiktokExtraido; // Retorna imediatamente se encontrou no formato TikTok

  const origem = (dados && dados.data && typeof dados.data === 'object') ? dados.data : (dados || {}); // Acessa objeto data quando existir
  const titulo = origem.title || origem.caption || (dados && dados.title) || (dados && dados.caption) || 'midia-social'; // Define titulo geral
  const limiteAlbum = obterMaxAlbumItens(); // Respeita MAX_ALBUM_ITEMS do .env

  let listaBruta = []; // Candidatos encontrados na resposta

  if (Array.isArray(origem.medias)) listaBruta = origem.medias;
  else if (Array.isArray(dados && dados.medias)) listaBruta = dados.medias;
  else if (Array.isArray(origem.media)) listaBruta = origem.media;
  else if (Array.isArray(dados && dados.media)) listaBruta = dados.media;
  else if (Array.isArray(origem.items)) listaBruta = origem.items;
  else if (Array.isArray(origem.urls)) listaBruta = origem.urls;
  else if (origem.medias && typeof origem.medias === 'object') listaBruta = Object.values(origem.medias);
  else if (origem.media && typeof origem.media === 'object') listaBruta = [origem.media];
  else if (dados && dados.media && typeof dados.media === 'object') listaBruta = [dados.media];

  // Pediram so o som: procura audio de verdade (music_url, item
  // type audio/mp3/m4a). So video na resposta NAO vira "musica":
  // devolve semAudio pra quem chama cair pra reserva ou avisar.
  if (preferenciaTipo === 'musica') {
    const musicaOrigem = origem.music && typeof origem.music === 'object' ? origem.music : null;
    const musicaDados = dados && dados.music && typeof dados.music === 'object' ? dados.music : null;
    let urlMusica = origem.music_url
      || (musicaOrigem && (musicaOrigem.download_url || musicaOrigem.url))
      || (dados && dados.music_url)
      || (musicaDados && (musicaDados.download_url || musicaDados.url))
      || origem.audio_url || (dados && dados.audio_url) || '';
    if (!urlMusica) {
      for (const item of listaBruta) {
        if (!item || typeof item !== 'object') continue;
        const rotulo = String(item.type || item.ext || item.quality || item.format || '').toLowerCase();
        const urlItem = item.download_url || item.url || item.link || item.audio_url || '';
        if (/audio|mp3|m4a|aac|ogg/.test(rotulo) || /\.(mp3|m4a|aac|ogg)(\?|$)/i.test(urlItem)) { urlMusica = urlItem; break; }
      }
    }
    const itemMusica = criarItemMidia(urlMusica, 'musica', titulo, 'mp3');
    if (itemMusica) return { titulo, itens: [itemMusica] };
    return { titulo, itens: [], semAudio: true };
  }
  if (preferenciaTipo === 'resumo') {
    const musicaOrigem = origem.music && typeof origem.music === 'object' ? origem.music : null;
    const urlMusica = origem.music_url || (musicaOrigem && (musicaOrigem.download_url || musicaOrigem.url)) || (dados && dados.music_url) || '';
    const itemMusica = criarItemMidia(urlMusica, 'musica', titulo, 'mp3');
    if (itemMusica) return { titulo, itens: [itemMusica] };
  }

  // Resumo: da lista de qualidades, so a menor existente (audio
  // primeiro, depois menor altura/tamanho); nunca a maior/1080p.
  if (preferenciaTipo === 'resumo' && listaBruta.length > 1) {
    const peso = (item) => {
      if (!item || typeof item !== 'object') return 9999;
      const rotulo = String(item.quality || item.qualidade || item.format ||
        item.type || item.ext || '').toLowerCase();
      if (/mp3|m4a|audio/.test(rotulo)) return 0;
      const altura = Number(item.height || item.altura ||
        (rotulo.match(/(\d{3,4})p/) || [])[1] || 0);
      if (altura) return altura;
      const tamanho = Number(item.size || item.filesize || item.tamanho || 0);
      return tamanho ? 1000 + tamanho / 1e9 : 9999;
    };
    listaBruta = [[...listaBruta].sort((a, b) => peso(a) - peso(b))[0]];
  }
  const itens = []; // Lista final de itens validos
  for (const item of listaBruta) {
    if (itens.length >= limiteAlbum) break; // Limita quantidade de itens no album
    const urlItem = typeof item === 'string'
      ? item
      : item && (item.download_url || item.url || item.link || item.video_url || item.image_url); // Extrai URL do item
    const tipoItem = item && typeof item === 'object' ? (item.type || item.ext || origem.type || (dados && dados.type)) : (origem.type || (dados && dados.type)); // Extrai tipo bruto
    const tituloItem = (item && typeof item === 'object' && (item.title || item.caption)) || titulo; // Titulo do item
    const criado = criarItemMidia(urlItem, tipoItem, tituloItem); // Normaliza item
    if (criado) itens.push(criado); // Adiciona item valido
  }

  if (!itens.length) {
    const urlUnica = origem.download_url || origem.url || origem.video_url || origem.image_url || origem.downloadUrl || (dados && (dados.download_url || dados.url)); // Busca URL unica no payload
    const tipoUnico = origem.type || (dados && dados.type) || (preferenciaTipo === 'musica' ? 'musica' : 'video'); // Tipo do item unico
    const criadoUnico = criarItemMidia(urlUnica, tipoUnico, titulo); // Normaliza item unico
    if (criadoUnico) itens.push(criadoUnico); // Adiciona item unico quando disponivel
  }

  return { titulo, itens }; // Retorna titulo e itens normalizados
}

// Prepara URL de GET aplicando placeholder de ID ou query string conforme a plataforma
function montarUrlGetSocial(urlBase, urlLimpa, videoIdYt = '') {
  let urlPreparada = String(urlBase || '').trim(); // Copia URL configurada
  if (videoIdYt) {
    urlPreparada = urlPreparada.replace(/\{id\}|:id/gi, encodeURIComponent(videoIdYt)); // Substitui marcador de ID quando existir
  }
  const separador = urlPreparada.includes('?') ? '&' : '?'; // Define separador de parametros
  const params = new URLSearchParams(); // Colecao de parametros de consulta
  params.set('url', urlLimpa); // Envia URL canonica
  if (videoIdYt) {
    params.set('id', videoIdYt); // Envia tambem ID caso a rota espere esse parametro
  }
  return urlPreparada + separador + params.toString(); // Retorna URL completa pronta para GET
}

// Memoria em RAM do formato que funcionou por host+caminho: a proxima
// chamada comeca por ele e so cai nos outros formatos se ele falhar.
// Evita repetir os 404 conhecidos (ex.: POST num endpoint que so aceita GET).
const formatoQueFuncionou = new Map();

// Limpa a memoria de formatos (testes e eventual troca de API no .env)
function limparMemoriaFormatos() {
  formatoQueFuncionou.clear();
}

// Reordena tentativas colocando primeiro o formato lembrado, se houver,
// mantendo os demais na ordem original como fallback completo
function aplicarFormatoLembrado(destino, tentativas) {
  const lembrado = formatoQueFuncionou.get(chaveMemoriaFormato(destino));
  if (!lembrado) return tentativas;
  const indice = tentativas.findIndex((t) => t.formato === lembrado);
  if (indice <= 0) return tentativas; // Ja e o primeiro ou nao existe mais
  return [tentativas[indice], ...tentativas.filter((_, i) => i !== indice)];
}

// Monta tentativas de requisicao mantendo TikTok em GET e aplicando POST com url + format apenas no YouTube video
function montarTentativasRequisicao(destino, urlLimpa, videoIdYt) {
  const hostLower = String(destino.host || '').toLowerCase(); // Host em minusculo
  const urlLower = String(destino.url || '').toLowerCase(); // URL em minusculo
  let caminhoDestino = '';
  try {
    caminhoDestino = new URL(destino.url).pathname.toLowerCase();
  } catch {
    caminhoDestino = '';
  }

  // TikTok: a API antiga e o /fetch da API tudo-em-um so aceitam
  // GET ?url=; POST nesses caminhos so renderia 404.
  const ehTikTokApi = hostLower.includes('tiktok-video-audio-downloader-api');
  const ehFetchTudoEmUm = caminhoDestino === '/fetch' || caminhoDestino.endsWith('/fetch');
  if (ehTikTokApi || ehFetchTudoEmUm) {
    const urlGetSomenteUrl = destino.url + (destino.url.includes('?') ? '&' : '?') + 'url=' + encodeURIComponent(urlLimpa); // Monta GET simples com parametro url
    return [{ metodo: 'GET', formato: 'get-url', urlComQuery: urlGetSomenteUrl }];
  }

  const ehYoutubeDownloadTudoEmUm = Boolean(videoIdYt) && (
    urlLower.includes('/youtube/download') ||
    hostLower.includes('instagram-tiktok-youtube-downloader')
  ); // Envia POST com url + format apenas para video do YouTube
  if (ehYoutubeDownloadTudoEmUm) {
    // Resumo: MP3, senao menor qualidade crescente; nunca 720/1080.
    const formatosUnicos = destino.formatoYouTube === 'resumo'
      ? ['mp3', '144p', '240p', '360p']
      : (() => {
          const formatoPrincipal = destino.formatoYouTube || '1080p';
          const formatosFallback = ['1080p', '720p', 'mp3'];
          return [formatoPrincipal,
            ...formatosFallback.filter((f) => f !== formatoPrincipal)];
        })();
    return aplicarFormatoLembrado(destino, formatosUnicos.map((fmt) => ({
      metodo: 'POST',
      formato: 'post-format-' + fmt,
      corpo: { url: urlLimpa, format: fmt }
    })));
  }

  const urlGetPadrao = montarUrlGetSocial(destino.url, urlLimpa, videoIdYt); // Monta URL de consulta GET
  const postUrl = { metodo: 'POST', formato: 'post-url', corpo: { url: urlLimpa } };
  const postLink = { metodo: 'POST', formato: 'post-link', corpo: { link: urlLimpa } };
  const getUrl = { metodo: 'GET', formato: 'get-url', urlComQuery: urlGetPadrao };
  // Instagram (/get-post) so aceita GET ?url=: POST devolve 404
  // "Endpoint '/get-post' does not exist". GET primeiro, POSTs de reserva.
  const ehInstagram = String(urlLimpa || '').toLowerCase().includes('instagram.com')
    || caminhoDestino === '/get-post'
    || caminhoDestino.endsWith('/get-post');
  // Link de TikTok em API customizada do env tambem comeca pelo GET
  // ?url=, que e o formato usual dessas APIs; POST fica de reserva.
  const ehTikTokLink = String(urlLimpa || '').toLowerCase().includes('tiktok.com');
  const ordem = (ehInstagram || ehTikTokLink) ? [getUrl, postUrl, postLink] : [postUrl, postLink, getUrl];
  return aplicarFormatoLembrado(destino, ordem);
}

// Log de midia sem segredo: download_url/url assinada, qualquer
// URL e sequencia longa de digitos (telefone) viram [oculto].
function redigirLogMidia(valor) {
  return String(valor || '')
    .replace(/"(download_url|downloadUrl|url|link|video_url|audio_url|music_url)"\s*:\s*"[^"]*"/gi,
      '"$1":"[oculto]"')
    .replace(/https?:\/\/\S+/gi, '[link]')
    .replace(/\d{9,}/g, '[numero]')
    .replace(/\s+/g, ' ');
}

// Detail/message de erro da API sem URL assinada e com tamanho limitado
function limparDetalheErroApi(valor) {
  const texto = String(valor || '')
    .replace(/https?:\/\/\S+/gi, '(link removido)')
    .replace(/\s+/g, ' ')
    .trim();
  return texto.slice(0, 200);
}

// Tenta todos os formatos num destino. Devolve resultado ou erro, e
// sinaliza 404 "endpoint does not exist" pra quem chama decidir se
// vale cair pro destino padrao (env quebrado/desencontrado).
async function tentarDestinoSocial(destino, urlLimpa, videoIdYt, preferenciaTipo, apiKey) {
  const tentativas = montarTentativasRequisicao(destino, urlLimpa, videoIdYt); // Monta tentativas adequadas
  let ultimoErro = null; // Guarda ultimo erro ocorrido entre as tentativas
  let endpointNaoExiste = false; // Gateway disse que o caminho nao existe nesse host

  for (let i = 0; i < tentativas.length; i++) {
    try {
      const t = tentativas[i]; // Seleciona tentativa atual
      const opcoesFetch = {
        method: t.metodo,
        headers: {
          'x-rapidapi-key': apiKey,
          'x-rapidapi-host': destino.host
        },
        signal: AbortSignal.timeout(obterTimeoutMs())
      }; // Configura requisicao base
      if (t.corpo) {
        opcoesFetch.headers['Content-Type'] = 'application/json'; // Define tipo JSON apenas em POST com corpo
        opcoesFetch.body = JSON.stringify(t.corpo); // Serializa payload do POST
      }
      const resp = await fetch(t.urlComQuery || destino.url, opcoesFetch); // Envia requisicao com timeout

      const textoResp = await resp.text(); // Le corpo textual da resposta
      // Resposta pode trazer download_url assinada: log redigido.
      console.log('[MIDIA] social tentativa ' + (i + 1) + ' metodo=' + t.metodo + ' ' + descreverDestinoLog(destino.host, t.urlComQuery || destino.url) + ' HTTP ' + resp.status + ' resposta=' + redigirLogMidia(textoResp).slice(0, 300));

      if (!resp.ok) {
        if (resp.status === 404 && /does not exist|doesn't exist|endpoint[^"]*not found/i.test(textoResp)) {
          endpointNaoExiste = true; // Caminho nao existe nesse host (par desencontrado)
        }
        ultimoErro = new Error('API social retornou HTTP ' + resp.status); // Registra falha HTTP
        ultimoErro.statusHttp = resp.status; // Causa pra quem decide fallback/erro honesto
        // Cota/chave (401/403/429): trocar formato nao resolve e so
        // amplifica gasto de cota. Para na primeira.
        if ([401, 403, 429].includes(resp.status)) break;
        continue; // Tenta proximo formato
      }

      let dados = {}; // Payload JSON parseado
      try {
        dados = JSON.parse(textoResp); // Converte resposta para JSON
      } catch {
        ultimoErro = new Error('API social devolveu resposta que nao e JSON'); // Falha de formato JSON
        continue; // Tenta proximo formato
      }

      // O /fetch responde ok:false + detail mesmo com HTTP 200:
      // falha declarada da API, nao adianta tentar outro formato.
      if (dados && dados.ok === false) {
        const detalhe = limparDetalheErroApi(dados.detail || dados.message || dados.error || dados.msg);
        ultimoErro = new Error(detalhe
          ? 'API social nao conseguiu baixar: ' + detalhe
          : 'API social nao conseguiu baixar essa midia.');
        break;
      }

      const { titulo, itens, semAudio } = extrairItensDeRespostaSocial(dados, preferenciaTipo); // Extrai midias da resposta
      if (semAudio) {
        ultimoErro = new Error('A API so devolveu o video, sem o audio separado.');
        ultimoErro.semAudio = true;
        break;
      }
      if (!itens.length) {
        ultimoErro = new Error('Nenhuma midia encontrada na resposta da API social.'); // Sem itens uteis
        continue; // Tenta proximo formato
      }

      formatoQueFuncionou.set(chaveMemoriaFormato(destino), t.formato); // Lembra o formato pra proxima chamada comecar por ele
      const tipoGeral = itens.length > 1 ? 'album' : itens[0].tipo; // Define album quando houver multiplos itens
      return { resultado: { tipo: tipoGeral, titulo, itens }, erro: null, endpointNaoExiste };
    } catch (e) {
      console.log('[MIDIA] social tentativa ' + (i + 1) + ' metodo=' + tentativas[i].metodo + ' erro=' + redigirLogMidia(String((e && e.message) || e)));
      ultimoErro = e; // Atualiza ultimo erro
      continue; // Segue para proxima tentativa
    }
  }

  return { resultado: null, erro: ultimoErro || new Error('API social nao devolveu midia.'), endpointNaoExiste };
}

// Consulta endpoint social ou de video tentando formatos adequados ao host e registrando respostas no console
async function consultarMidiaSocial(link, preferenciaTipo = '') {
  const urlLimpa = limparLinkSocial(link); // Remove parametros desnecessarios da URL
  if (!/^https?:\/\//i.test(urlLimpa)) {
    throw new Error('URL invalida para midia social.'); // Rejeita URL fora do padrao HTTP/HTTPS
  }
  const apiKey = obterRapidApiKey(); // Le chave da RapidAPI
  if (!apiKey) {
    throw new Error('RAPIDAPI_KEY nao configurada no .env.'); // Bloqueia chamada sem chave
  }

  const destino = resolverDestinoSocial(urlLimpa, preferenciaTipo); // Resolve host, URL e formato
  const videoIdYt = extrairIdYouTube(urlLimpa); // Extrai ID caso o link seja do YouTube
  console.log('[MIDIA] social ' + descreverDestinoLog(destino.host, destino.url)); // Sem link no log

  const primeira = await tentarDestinoSocial(destino, urlLimpa, videoIdYt, preferenciaTipo, apiKey);
  if (primeira.resultado) return primeira.resultado;

  // TikTok com env quebrado: endpoint do env nao existe nesse host,
  // entao cai pro padrao /fetch da API ja assinada em vez de desistir.
  const ehTikTok = urlLimpa.toLowerCase().includes('tiktok.com');
  const jaEhPadrao = destino.host === HOST_TUDO_EM_UM && destino.url === URL_TIKTOK_PADRAO;
  if (ehTikTok && primeira.endpointNaoExiste && !jaEhPadrao) {
    const padrao = { host: HOST_TUDO_EM_UM, url: URL_TIKTOK_PADRAO };
    console.log('[MIDIA] tiktok endpoint do .env nao existe, caindo pro padrao ' + descreverDestinoLog(padrao.host, padrao.url));
    const segunda = await tentarDestinoSocial(padrao, urlLimpa, videoIdYt, preferenciaTipo, apiKey);
    if (segunda.resultado) return segunda.resultado;
    throw segunda.erro;
  }

  // Instagram com a API principal falhando: cai pro /fetch da
  // tudo-em-um ja assinada (mesma reserva do TikTok), uma chamada
  // GET so. Cota (429) nao tenta de novo: so amplificaria o gasto.
  const ehInstagram = urlLimpa.toLowerCase().includes('instagram.com');
  const jaEhFetch = destino.host === HOST_TUDO_EM_UM && destino.url === URL_FETCH_TUDO_EM_UM;
  const statusErro = primeira.erro && primeira.erro.statusHttp;
  if ((ehInstagram || (primeira.erro && primeira.erro.semAudio)) && !jaEhFetch && statusErro !== 429) {
    const reserva = { host: HOST_TUDO_EM_UM, url: URL_FETCH_TUDO_EM_UM };
    console.log('[MIDIA] instagram API principal falhou, caindo pra reserva ' + descreverDestinoLog(reserva.host, reserva.url));
    const segunda = await tentarDestinoSocial(reserva, urlLimpa, videoIdYt, preferenciaTipo, apiKey);
    if (segunda.resultado) return segunda.resultado;
    throw segunda.erro;
  }

  throw primeira.erro; // Propaga erro caso todas falhem
}

module.exports = {
  resolverDestinoSocial,
  limparMemoriaFormatos,
  consultarMidiaSocial,
  montarTentativasRequisicao,
  extrairItensDeRespostaSocial,
  redigirLogMidia
};
