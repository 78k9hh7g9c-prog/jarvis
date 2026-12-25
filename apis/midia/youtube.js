// apis/midia/youtube.js
// YouTube: ID do link, MP3 (API MP3 do env) e busca por nome
// (so descobre o videoId), com duracao/views normalizadas.
// normalizarTipoMidia/criarItemMidia moram aqui porque o MP3 os usa
// e o social os importa — assim nao ha ciclo social <-> youtube.

const {
  obterRapidApiKey,
  obterTimeoutMs,
  normalizarHostRapidApi,
  normalizarUrlRapidApi,
  descreverDestinoLog,
  chaveMemoriaFormato
} = require('./rapidapi');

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
  criarItemMidia,
  consultarMp3YouTube,
  limparMemoriaBusca,
  buscarYoutubePorNome,
  resolverDestinoBusca,
  extrairResultadosBusca,
  formatarDuracao
};
