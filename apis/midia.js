// apis/midia.js
// Consulta APIs da RapidAPI para MP3 do YouTube, video do YouTube e midias sociais respeitando variaveis do .env.

const { registrarErro } = require('../servicos/erros'); // Registra falhas de consulta de midia

// API ja assinada que baixa YouTube e busca por nome; o /fetch dela
// tambem baixa TikTok sem marca d'agua, entao vira o padrao do TikTok
// (o padrao antigo, /json de outra API, devolve 404 does-not-exist).
const HOST_TUDO_EM_UM = 'instagram-tiktok-youtube-downloader.p.rapidapi.com';
const URL_TIKTOK_PADRAO = 'https://' + HOST_TUDO_EM_UM + '/fetch';

// Retorna chave da RapidAPI atualizada a partir do ambiente
function obterRapidApiKey() {
  return String(process.env.RAPIDAPI_KEY || '').trim(); // Evita valor vazio ou congelado
}

// Retorna o timeout configurado para downloads em milissegundos
function obterTimeoutMs() {
  const valor = Number(process.env.DOWNLOAD_TIMEOUT_MS); // Le limite do .env
  return Number.isFinite(valor) && valor > 0 ? valor : 60000; // Usa 60s como padrao seguro
}

// Retorna o maximo de itens permitidos para album de midia
function obterMaxAlbumItens() {
  const valor = Number(process.env.MAX_ALBUM_ITEMS); // Le limite de itens do .env
  return Number.isFinite(valor) && valor > 0 ? valor : 15; // Usa 15 itens como padrao
}

// Limpa valor colado do painel: espacos e aspas ao redor nao fazem parte do valor
function limparValorEnv(valor) {
  let v = String(valor || '').trim(); // Remove espacos das pontas
  while (v.length >= 2 && ((v[0] === '"' && v.endsWith('"')) || (v[0] === "'" && v.endsWith("'")))) {
    v = v.slice(1, -1).trim(); // Tira aspas coladas ao redor
  }
  return v;
}

// Normaliza host da RapidAPI deixando so o hostname, mesmo se colarem URL inteira
function normalizarHostRapidApi(valor, padrao = '', nomeVar = 'RAPIDAPI_HOST') {
  const bruto = limparValorEnv(valor); // Valor como veio do .env
  if (!bruto) return padrao; // Vazio usa o padrao da plataforma
  let host = bruto;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(host)) {
    try {
      host = new URL(host).hostname; // URL inteira colada: fica so o hostname
    } catch {
      host = '';
    }
  } else {
    host = host.split(/[/?#]/)[0]; // Tira caminho/query colados depois do host
  }
  host = host.split(':')[0].trim().toLowerCase(); // Tira porta e normaliza caixa
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host)) {
    console.log('[MIDIA] ' + nomeVar + ' invalido no .env, usando host padrao ' + (padrao || '(nenhum)')); // Avisa sem expor valor
    return padrao; // Host invalido cai pro padrao em vez de quebrar a chamada
  }
  return host;
}

// Normaliza URL de endpoint da RapidAPI: barras duplicadas no caminho e barra
// final sao limpas; URL invalida/nao absoluta cai pro padrao da plataforma
function normalizarUrlRapidApi(valor, padrao = '', nomeVar = 'RAPIDAPI_URL') {
  const bruto = limparValorEnv(valor); // Valor como veio do .env
  if (!bruto) return padrao; // Vazio usa o padrao da plataforma
  let candidato = bruto;
  if (candidato.startsWith('//')) candidato = 'https:' + candidato; // Sem esquema, assume https
  else if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidato)) candidato = 'https://' + candidato; // Host/caminho colado sem https
  // Protege placeholder {id} do parser de URL, que o codificaria
  const protegido = candidato.replace(/\{id\}/gi, '__JARVES_ID__');
  let parsed;
  try {
    parsed = new URL(protegido); // Valida se e URL absoluta de verdade
  } catch {
    parsed = null;
  }
  const hostValido = parsed && /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i.test(parsed.hostname);
  if (!parsed || !/^https?:$/i.test(parsed.protocol) || !hostValido) {
    console.log('[MIDIA] ' + nomeVar + ' invalida no .env, usando URL padrao ' + (padrao || '(nenhuma)')); // Avisa sem expor valor
    return padrao; // Invalida cai pro padrao em vez de quebrar (ex.: new URL do MP3)
  }
  parsed.pathname = parsed.pathname.replace(/\/{2,}/g, '/'); // Colapsa // do caminho, preservando https://
  if (parsed.pathname.length > 1) parsed.pathname = parsed.pathname.replace(/\/+$/, ''); // Tira barra final do caminho
  return parsed.toString().replace(/__JARVES_ID__/g, '{id}'); // Restaura placeholder
}

// Escolhe o primeiro host/URL valido entre especifico, generico e padrao
function resolverParRapidApi(candidatos, padrao, nomeVar, normalizar) {
  for (const candidato of candidatos) {
    if (!limparValorEnv(candidato)) continue; // Pula var vazia
    const normalizado = normalizar(candidato, '', nomeVar); // '' sinaliza invalido
    if (normalizado) return normalizado; // Primeiro valido vence
  }
  return padrao; // Nenhum valido: padrao da plataforma
}

// Host + caminho final chamado, sem chave e sem query, pra log de diagnostico
function descreverDestinoLog(host, url) {
  let caminho = '';
  try {
    caminho = new URL(url).pathname; // So o caminho, query com link do usuario fica fora
  } catch {
    caminho = '(url invalida)';
  }
  return 'host=' + host + ' caminho=' + caminho;
}

// Extrai o ID de 11 caracteres de um link ou texto do YouTube
function extrairIdYouTube(entrada = '') {
  const texto = String(entrada || '').trim(); // Remove espacos nas pontas
  if (/^[a-zA-Z0-9_-]{11}$/.test(texto)) return texto; // Retorna se ja for ID direto
  const padroes = [
    /(?:youtube\.com\/watch\?v=|youtube\.com\/shorts\/|youtube\.com\/live\/)([a-zA-Z0-9_-]{11})/i,
    /youtu\.be\/([a-zA-Z0-9_-]{11})/i,
    /youtube\.com\/embed\/([a-zA-Z0-9_-]{11})/i
  ]; // Formatos usuais de URL do YouTube
  for (const regex of padroes) {
    const match = texto.match(regex); // Procura padrao correspondente
    if (match && match[1]) return match[1]; // Devolve ID encontrado
  }
  return ''; // Retorna vazio quando nao ha ID valido
}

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
    const formatoPadrao = preferenciaTipo === 'musica' ? 'mp3' : (formatoConfig || '1080p'); // Define formato do YouTube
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

// Normaliza o tipo de midia (gif, image, musica ou video) a partir do tipo bruto e URL
function normalizarTipoMidia(tipoBruto = '', url = '') {
  const t = String(tipoBruto || '').toLowerCase(); // Tipo informado pela API
  const limpaUrl = String(url || '').split('?')[0].toLowerCase(); // URL sem query string
  if (t.includes('gif') || limpaUrl.endsWith('.gif')) return 'gif'; // Identifica GIF
  if (
    t.includes('image') ||
    t.includes('photo') ||
    t.includes('img') ||
    /\.(jpg|jpeg|png|webp)$/i.test(limpaUrl)
  ) {
    return 'image'; // Identifica imagem estatica
  }
  if (
    t.includes('audio') ||
    t.includes('mp3') ||
    t.includes('music') ||
    /\.(mp3|m4a|ogg|aac|wav)$/i.test(limpaUrl)
  ) {
    return 'musica'; // Identifica audio ou musica
  }
  return 'video'; // Padrao para conteudo em video
}

// Monta objeto padronizado de item de midia quando houver URL valida
function criarItemMidia(url, tipoBruto, titulo, extensao = '') {
  const urlFinal = String(url || '').trim(); // Garante string limpa
  if (!urlFinal) return null; // Ignora item sem URL
  const item = {
    tipo: normalizarTipoMidia(tipoBruto, urlFinal),
    url: urlFinal,
    titulo: String(titulo || 'midia').trim()
  };
  if (extensao) item.extensao = extensao; // Inclui extensao quando explicita
  return item; // Devolve item estruturado
}

// Consulta endpoint de conversao para MP3 de um video do YouTube
async function consultarMp3YouTube(idOuLink) {
  const videoId = extrairIdYouTube(idOuLink); // Extrai ID de 11 caracteres
  if (!videoId) {
    throw new Error('ID ou link do YouTube invalido para MP3.'); // Rejeita entrada sem ID valido
  }
  const apiKey = obterRapidApiKey(); // Le chave da RapidAPI
  if (!apiKey) {
    throw new Error('RAPIDAPI_KEY nao configurada no .env.'); // Bloqueia chamada sem credencial
  }

  const hostMp3 = normalizarHostRapidApi(process.env.RAPIDAPI_HOST_MP3, 'youtube-mp36.p.rapidapi.com', 'RAPIDAPI_HOST_MP3'); // Host do servico MP3
  const urlMp3 = normalizarUrlRapidApi(process.env.RAPIDAPI_URL_MP3, 'https://youtube-mp36.p.rapidapi.com/dl', 'RAPIDAPI_URL_MP3'); // URL do servico MP3
  const endpoint = new URL(urlMp3); // Monta URL de requisicao (normalizada, nao quebra)
  endpoint.searchParams.set('id', videoId); // Passa ID do video na query
  console.log('[MIDIA] mp3 ' + descreverDestinoLog(hostMp3, urlMp3)); // Loga destino sem chave/query

  const resp = await fetch(endpoint.toString(), {
    method: 'GET',
    headers: {
      'x-rapidapi-key': apiKey,
      'x-rapidapi-host': hostMp3
    },
    signal: AbortSignal.timeout(obterTimeoutMs())
  }); // Executa chamada HTTP com timeout

  if (!resp.ok) {
    throw new Error('API MP3 retornou HTTP ' + resp.status); // Sinaliza falha HTTP
  }

  const dados = await resp.json(); // Decodifica resposta JSON
  const urlDownload = dados && (dados.link || dados.url || dados.dlink); // Busca link direto do audio
  if (!urlDownload) {
    throw new Error((dados && dados.msg) || 'API MP3 nao retornou link de audio.'); // Falha quando nao ha link
  }

  const titulo = (dados && (dados.title || dados.ti)) || ('audio-' + videoId); // Define titulo do arquivo
  const item = criarItemMidia(urlDownload, 'musica', titulo, 'mp3'); // Cria item de audio padronizado

  return {
    tipo: 'musica',
    titulo,
    itens: item ? [item] : []
  }; // Devolve estrutura padrao de retorno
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
  if (preferenciaTipo === 'musica') {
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

  // Pediram so o som: o /fetch traz music_url (ou music.download_url)
  // junto do video; devolve o audio, nao o video.
  if (preferenciaTipo === 'musica') {
    const musicaOrigem = origem.music && typeof origem.music === 'object' ? origem.music : null;
    const musicaDados = dados && dados.music && typeof dados.music === 'object' ? dados.music : null;
    const urlMusica = origem.music_url
      || (musicaOrigem && (musicaOrigem.download_url || musicaOrigem.url))
      || (dados && dados.music_url)
      || (musicaDados && (musicaDados.download_url || musicaDados.url))
      || '';
    const itemMusica = criarItemMidia(urlMusica, 'musica', titulo, 'mp3');
    if (itemMusica) return { titulo, itens: [itemMusica] };
  }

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

// Chave da memoria: host + caminho do endpoint (sem query, sem chave)
function chaveMemoriaFormato(destino) {
  let caminho = '';
  try {
    caminho = new URL(destino.url).pathname;
  } catch {
    caminho = String(destino.url || '');
  }
  return String(destino.host || '').toLowerCase() + caminho;
}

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
    const formatoPrincipal = destino.formatoYouTube || '1080p'; // Formato principal configurado
    const formatosFallback = ['1080p', '720p', 'mp3']; // Fallbacks caso a qualidade escolhida nao exista
    const formatosUnicos = [formatoPrincipal, ...formatosFallback.filter((f) => f !== formatoPrincipal)]; // Evita duplicar formato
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
      console.log('[MIDIA] social tentativa ' + (i + 1) + ' metodo=' + t.metodo + ' ' + descreverDestinoLog(destino.host, t.urlComQuery || destino.url) + ' HTTP ' + resp.status + ' resposta=' + textoResp.slice(0, 300)); // Loga metodo, destino, status e trecho inicial

      if (!resp.ok) {
        if (resp.status === 404 && /does not exist|doesn't exist|endpoint[^"]*not found/i.test(textoResp)) {
          endpointNaoExiste = true; // Caminho nao existe nesse host (par desencontrado)
        }
        ultimoErro = new Error('API social retornou HTTP ' + resp.status); // Registra falha HTTP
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

      const { titulo, itens } = extrairItensDeRespostaSocial(dados, preferenciaTipo); // Extrai midias da resposta
      if (!itens.length) {
        ultimoErro = new Error('Nenhuma midia encontrada na resposta da API social.'); // Sem itens uteis
        continue; // Tenta proximo formato
      }

      formatoQueFuncionou.set(chaveMemoriaFormato(destino), t.formato); // Lembra o formato pra proxima chamada comecar por ele
      const tipoGeral = itens.length > 1 ? 'album' : itens[0].tipo; // Define album quando houver multiplos itens
      return { resultado: { tipo: tipoGeral, titulo, itens }, erro: null, endpointNaoExiste };
    } catch (e) {
      console.log('[MIDIA] social tentativa ' + (i + 1) + ' metodo=' + tentativas[i].metodo + ' erro=' + String((e && e.message) || e)); // Loga erro da tentativa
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
  console.log('[MIDIA] social link limpo=' + urlLimpa + ' ' + descreverDestinoLog(destino.host, destino.url)); // Loga link, host e caminho usados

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

  throw primeira.erro; // Propaga erro caso todas falhem
}

// Roteia consulta de midia para MP3 do YouTube ou midia social com log de erro padronizado
async function buscarMidia(entrada, preferenciaTipo = '') {
  const videoId = extrairIdYouTube(entrada); // Verifica se entrada e video do YouTube
  if (videoId && preferenciaTipo === 'musica') {
    try {
      return await consultarMp3YouTube(videoId); // Busca audio MP3 quando pedido explicitamente
    } catch (e) {
      registrarErro('midia-mp3', e, { videoId }); // Registra falha no servico de erros
      throw e; // Repassa erro para camada chamadora
    }
  }

  try {
    return await consultarMidiaSocial(entrada, preferenciaTipo); // Busca midia via endpoint social/plataforma
  } catch (eSocial) {
    registrarErro('midia-social', eSocial, { url: entrada, preferenciaTipo }); // Registra falha no servico de erros
    throw eSocial; // Repassa erro para camada chamadora
  }
}

// --- Busca no YouTube por nome (so descobre o videoId) ---
// Quem gera o MP3 continua sendo exclusivamente a API MP3 do env
// (consultarMp3YouTube). Esta busca usa a mesma conta RapidAPI e o
// endpoint /youtube/search da API ja assinada.
const HOST_BUSCA_PADRAO = 'instagram-tiktok-youtube-downloader.p.rapidapi.com';
const URL_BUSCA_PADRAO = 'https://' + HOST_BUSCA_PADRAO + '/youtube/search';

// Resolve o par SEARCH do env com a mesma blindagem dos outros pares.
// Par desencontrado (host de uma API, URL de outra) ou caminho que nao
// e /youtube/search cai pro padrao, em vez de repetir o 404 do YT.
function resolverDestinoBusca() {
  const host = normalizarHostRapidApi(process.env.RAPIDAPI_HOST_SEARCH, HOST_BUSCA_PADRAO, 'RAPIDAPI_HOST_SEARCH');
  const url = normalizarUrlRapidApi(process.env.RAPIDAPI_URL_SEARCH, URL_BUSCA_PADRAO, 'RAPIDAPI_URL_SEARCH');
  let parsed = null;
  try { parsed = new URL(url); } catch { parsed = null; }
  const caminhoOk = parsed && /\/youtube\/search\/?$/.test(parsed.pathname);
  const hostOk = parsed && parsed.hostname.toLowerCase() === host;
  if (!caminhoOk || !hostOk) {
    console.log('[MIDIA] busca par SEARCH desencontrado no .env, usando padrao ' + descreverDestinoLog(HOST_BUSCA_PADRAO, URL_BUSCA_PADRAO));
    return { host: HOST_BUSCA_PADRAO, url: URL_BUSCA_PADRAO };
  }
  return { host, url };
}

// Duracao em segundos a partir de numero, "3:45", "1:02:03" ou ISO8601 "PT3M45S"
function parseDuracaoSeg(valor) {
  if (typeof valor === 'number' && Number.isFinite(valor) && valor > 0) return Math.round(valor);
  const t = String(valor || '').trim();
  if (!t) return 0;
  const iso = t.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (iso) return (Number(iso[1] || 0) * 3600) + (Number(iso[2] || 0) * 60) + Number(iso[3] || 0);
  const partes = t.match(/^(\d+):([0-5]\d)(?::([0-5]\d))?$/);
  if (partes) {
    return partes[3] !== undefined
      ? Number(partes[1]) * 3600 + Number(partes[2]) * 60 + Number(partes[3])
      : Number(partes[1]) * 60 + Number(partes[2]);
  }
  const numero = Number(t.replace(/[^\d.]/g, ''));
  return Number.isFinite(numero) && numero > 0 ? Math.round(numero) : 0;
}

// Views a partir de numero ou texto tipo "1.2M views" / "1.234.567 visualizacoes"
function parseViews(valor) {
  if (typeof valor === 'number' && Number.isFinite(valor)) return valor;
  const t = String(valor || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!t) return 0;
  const m = t.match(/([\d.,]+)\s*(mil|k|mi|m|bi|b)?/);
  if (!m) return 0;
  let n = parseFloat(m[1].replace(/\.(?=\d{3}\b)/g, '').replace(',', '.'));
  if (!Number.isFinite(n)) return 0;
  const sufixo = m[2] || '';
  if (sufixo === 'mil' || sufixo === 'k') n *= 1e3;
  else if (sufixo === 'mi' || sufixo === 'm') n *= 1e6;
  else if (sufixo === 'bi' || sufixo === 'b') n *= 1e9;
  return Math.round(n);
}

function textoDeCampo(v) {
  if (typeof v === 'string') return v.trim();
  if (v && typeof v === 'object') return String(v.name || v.title || v.nome || '').trim();
  return '';
}

// Extrai resultados de variantes de resposta: listas em
// data/results/items/videos/result/content, itens com id/videoId/url,
// title/titulo, channel/author/..., duration/lengthSeconds, views/viewCount.
function extrairResultadosBusca(dados) {
  const achados = [];
  const vistos = new Set();
  const visitar = (no, profundidade) => {
    if (!no || profundidade > 4 || achados.length >= 10) return;
    if (Array.isArray(no)) { for (const item of no) visitar(item, profundidade + 1); return; }
    if (typeof no !== 'object') return;
    const idBruto = no.videoId || no.video_id || no.id || '';
    const id = extrairIdYouTube(String(idBruto || '')) ||
      extrairIdYouTube(String(no.url || no.link || no.href || ''));
    const titulo = textoDeCampo(no.title || no.titulo || no.name);
    if (id && titulo && !vistos.has(id)) {
      vistos.add(id);
      const duracaoSeg = parseDuracaoSeg(
        no.durationSeconds ?? no.lengthSeconds ?? no.duration ?? no.length ?? no.durationText ?? no.duracao
      );
      achados.push({
        id,
        titulo,
        canal: textoDeCampo(no.channelTitle || no.channel || no.author || no.uploader || no.channelName || no.canal),
        duracaoSeg,
        duracaoTexto: duracaoSeg ? formatarDuracao(duracaoSeg) : textoDeCampo(no.durationText || no.duration),
        views: parseViews(no.views ?? no.viewCount ?? no.viewsText ?? no.visualizacoes),
        link: 'https://www.youtube.com/watch?v=' + id
      });
      return;
    }
    for (const chave of ['data', 'results', 'items', 'videos', 'result', 'content', 'contents', 'list']) {
      if (no[chave]) visitar(no[chave], profundidade + 1);
    }
  };
  visitar(dados, 0);
  return achados;
}

function formatarDuracao(seg) {
  const s = Math.max(0, Math.round(Number(seg) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return (h ? h + ':' : '') + mm + ':' + String(r).padStart(2, '0');
}

// Memoria em RAM do parametro de busca que funcionou, por host+caminho.
// Ao vivo (2026-12-24 04:08) o log provou: /youtube/search exige
// query+page juntos (sem page = HTTP 422 "missing page"; query+page =
// HTTP 200). Entao query+page=1 e a primeira tentativa; as variantes
// ficam so como reserva em 422/400 — chamada rejeitada nao e cobrada.
const parametroBuscaQueFuncionou = new Map();
const PARAMETROS_BUSCA = ['query', 'q', 'search', 'keyword', 'keywords', 'term', 'text', 'name', 'title', 'search_query'];

// Limpa a memoria do parametro de busca (testes)
function limparMemoriaBusca() {
  parametroBuscaQueFuncionou.clear();
}

// Trecho curto da mensagem de erro da API, sem chave e sem URL assinada
function trechoErroApi(texto) {
  let msg = '';
  try {
    const dados = JSON.parse(texto);
    const bruto = dados && (dados.detail || dados.message || dados.error || dados.msg);
    msg = typeof bruto === 'string' ? bruto : (bruto ? JSON.stringify(bruto) : '');
  } catch {
    msg = String(texto || '');
  }
  return msg.replace(/https?:\/\/\S+/g, '[url]').replace(/\s+/g, ' ').trim().slice(0, 160);
}

// GET /youtube/search: devolve ate 10 resultados {id,titulo,canal,duracaoSeg,views,link}
async function buscarYoutubePorNome(termo) {
  const apiKey = obterRapidApiKey();
  if (!apiKey) throw new Error('RAPIDAPI_KEY nao configurada no .env.');
  const destino = resolverDestinoBusca();
  const chave = chaveMemoriaFormato(destino);
  const lembrado = parametroBuscaQueFuncionou.get(chave);
  // Tentativas: lembrado primeiro; depois query+page=1, o formato que
  // o log ao vivo provou ser o certo; variantes sozinhas e search+page
  // so como reserva, se um dia a API mudar o parametro exigido.
  const tentativas = [];
  const vistos = new Set();
  const adicionar = (parametro, comPagina) => {
    const id = parametro + (comPagina ? '+page' : '');
    if (!vistos.has(id)) { vistos.add(id); tentativas.push({ parametro, comPagina }); }
  };
  if (lembrado) adicionar(lembrado.parametro, lembrado.comPagina);
  adicionar('query', true);
  for (const p of PARAMETROS_BUSCA) adicionar(p, false);
  adicionar('search', true);

  let ultimoStatus = 0;
  let dados = null;
  for (const tentativa of tentativas) {
    const endpoint = new URL(destino.url);
    endpoint.searchParams.set(tentativa.parametro, String(termo || ''));
    if (tentativa.comPagina) endpoint.searchParams.set('page', '1');
    const resp = await fetch(endpoint.toString(), {
      method: 'GET',
      headers: { 'x-rapidapi-key': apiKey, 'x-rapidapi-host': destino.host },
      signal: AbortSignal.timeout(Math.min(obterTimeoutMs(), 30000))
    });
    ultimoStatus = resp.status;
    const rotulo = tentativa.parametro + (tentativa.comPagina ? '+page' : '');
    if (resp.ok) {
      console.log('[MIDIA] busca metodo=GET parametro=' + rotulo + ' ' + descreverDestinoLog(destino.host, destino.url) + ' HTTP ' + resp.status);
      parametroBuscaQueFuncionou.set(chave, tentativa);
      dados = await resp.json();
      break;
    }
    const trecho = trechoErroApi(resp.text ? await resp.text().catch(() => '') : '');
    console.log('[MIDIA] busca metodo=GET parametro=' + rotulo + ' ' + descreverDestinoLog(destino.host, destino.url) + ' HTTP ' + resp.status + (trecho ? ' erro="' + trecho + '"' : ''));
    // So 400/422 indicam parametro errado/faltando; outro erro nao se
    // resolve trocando o nome (401/403/429/5xx param aqui).
    if (resp.status !== 400 && resp.status !== 422) break;
    if (lembrado && tentativa === tentativas[0]) parametroBuscaQueFuncionou.delete(chave);
  }
  if (!dados) throw new Error('API de busca retornou HTTP ' + ultimoStatus);
  const resultados = extrairResultadosBusca(dados);
  if (!resultados.length && dados && typeof dados === 'object' && !Array.isArray(dados)) {
    // 200 sem resultado reconhecivel: loga so as chaves (sem valores) pra diagnostico
    const chaves = Object.keys(dados).slice(0, 10).join(',');
    const algumaLista = ['data','results','items','videos','result','content'].some((k) => Array.isArray(dados[k]) && dados[k].length);
    if (algumaLista) {
      console.log('[MIDIA] busca formato nao reconhecido chaves=' + chaves);
      throw new Error('API de busca respondeu em formato nao reconhecido.');
    }
  }
  return { resultados };
}


module.exports = {
  extrairIdYouTube,
  normalizarTipoMidia,
  normalizarHostRapidApi,
  normalizarUrlRapidApi,
  resolverDestinoSocial,
  limparMemoriaFormatos,
  limparMemoriaBusca,
  consultarMp3YouTube,
  consultarMidiaSocial,
  buscarMidia,
  buscarYoutubePorNome,
  resolverDestinoBusca,
  extrairResultadosBusca,
  formatarDuracao
};
