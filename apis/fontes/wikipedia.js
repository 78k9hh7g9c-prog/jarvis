// apis/fontes/wikipedia.js
// Fonte enciclopedica via API da Wikipedia em portugues e ingles.
//
// Busca de TEXTO COMPLETO (generator=search + extracts), nao so
// opensearch de titulo: pergunta em frase ("qual e o maior estado
// do brasil") nao e titulo de verbete nenhum e o opensearch
// devolvia [] sempre -- com Tavily sem base e DDG bloqueando robo
// (captcha), a factual simples recusava por falta de fonte mesmo
// com a resposta na Wikipedia (print 25/12 17:44). Opensearch fica
// so como reserva pra titulo exato.

const https = require('https'); // Cliente HTTPS nativo do Node.js
const { LIMITE_TRECHO, cortarTrecho } = require('./tavily'); // Reutiliza o cortador unico de trechos
const { normalizarTexto } = require('../../core/texto'); // Normalizar unico

// Executa requisicao GET JSON na API da Wikipedia com User-Agent identificavel
function getJsonWikipedia(url, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: {
        'User-Agent': 'JarvisBot/1.0 (contato@local.invalid)',
        'Accept': 'application/json'
      },
      timeout: timeoutMs
    }, (res) => {
      let corpo = ''; // Acumula resposta JSON
      res.on('data', (chunk) => {
        corpo += chunk; // Adiciona fragmento
      });
      res.on('end', () => {
        if ((res.statusCode || 0) < 200 || (res.statusCode || 0) >= 300) {
          return reject(new Error('status_wiki_' + res.statusCode)); // Falha HTTP
        }
        try {
          resolve(JSON.parse(corpo)); // Converte JSON
        } catch {
          reject(new Error('json_invalido_wiki')); // JSON malformado
        }
      });
    });

    req.on('timeout', () => {
      req.destroy(); // Encerra requisicao travada
      reject(new Error('timeout_wiki')); // Sinaliza timeout
    });

    req.on('error', (err) => {
      reject(err); // Repassa erro de rede
    });
  });
}

const PREENCHIMENTO_PERGUNTA = new Set([
  'qual', 'quais', 'quem', 'onde', 'quando', 'como', 'porque', 'por',
  'que', 'o', 'a', 'os', 'as', 'um', 'uma', 'uns', 'umas', 'e', 'de',
  'do', 'da', 'dos', 'das', 'em', 'no', 'na', 'nos', 'nas', 'ao',
  'aos', 'se', 'me', 'diz', 'fala', 'sabe', 'foi', 'era', 'sao', 'eh'
]);

// Pergunta em frase vira consulta de palavras-chave pra Wikipedia:
// tira o preenchimento interrogativo e, em superlativo geografico
// ("maior estado/cidade/pais..."), acrescenta o criterio de area --
// sem isso a busca casa "Estado-Maior"/"maiores bancos" e a base
// volta irrelevante (porta factual corta a resposta certa).
function reformularConsultaWiki(consulta) {
  const tokens = normalizarTexto(consulta).replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
  const conteudo = tokens.filter((t) => !PREENCHIMENTO_PERGUNTA.has(t));
  const base = (conteudo.length ? conteudo : tokens).join(' ');
  const superlativoGeografico =
    /\b(maior|menor)\b/.test(base) &&
    /\b(estado|cidade|municipio|pais|rio|lago|ilha|continente|regiao)\b/.test(base);
  if (!superlativoGeografico || /extensao|area|territorial/.test(base)) return base;
  // Criterio logo apos o substantivo geografico: a ordem muda o
  // ranking da busca ("maior estado extensao territorial brasil"
  // acha a lista por area; criterio no fim acha outra coisa).
  return base.replace(
    /\b(estado|cidade|municipio|pais|rio|lago|ilha|continente|regiao)\b/,
    '$1 extensao territorial');
}

// Texto completo: generator=search acha o verbete pelo conteudo e
// extracts traz o trecho (sem exintro, pra lista por area trazer
// quem e o maior logo no comeco do corpo).
async function buscarTextoCompleto(consulta, lang, limite, timeoutMs, getJson) {
  const q = reformularConsultaWiki(consulta);
  if (!q) return [];
  const url = 'https://' + lang + '.wikipedia.org/w/api.php?action=query' +
    '&generator=search&gsrsearch=' + encodeURIComponent(q) +
    '&gsrlimit=' + Math.min(limite * 2, 6) + '&gsrnamespace=0' +
    '&prop=extracts&explaintext=1&exchars=1200&exlimit=' + limite +
    '&format=json';
  const dados = await getJson(url, timeoutMs);
  const paginas = Object.values((dados && dados.query && dados.query.pages) || {})
    .sort((a, b) => (a.index || 0) - (b.index || 0));
  return paginas
    .filter((p) => p && p.title && String(p.extract || '').trim())
    .slice(0, limite)
    .map((p) => ({
      titulo: String(p.title).trim(),
      trecho: cortarTrecho(p.extract, LIMITE_TRECHO),
      link: 'https://' + lang + '.wikipedia.org/wiki/' +
        encodeURIComponent(String(p.title).replace(/ /g, '_'))
    }));
}

// Reserva: opensearch de titulo + resumo (titulo exato conhecido).
async function buscarPorTitulo(consulta, lang, limite, timeoutMs, getJson) {
  const buscaUrl = 'https://' + lang + '.wikipedia.org/w/api.php?action=opensearch&search=' + encodeURIComponent(consulta) + '&limit=' + limite + '&namespace=0&format=json';
  const dadosBusca = await getJson(buscaUrl, timeoutMs);
  const titulos = Array.isArray(dadosBusca && dadosBusca[1]) ? dadosBusca[1] : [];
  const itens = [];

  for (const titulo of titulos) {
    if (itens.length >= limite) break;
    const resumoUrl = 'https://' + lang + '.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(titulo);
    try {
      const resumo = await getJson(resumoUrl, timeoutMs);
      const textoBase = resumo && resumo.extract ? resumo.extract : '';
      const urlPagina = resumo && resumo.content_urls && resumo.content_urls.desktop && resumo.content_urls.desktop.page
        ? resumo.content_urls.desktop.page
        : 'https://' + lang + '.wikipedia.org/wiki/' + encodeURIComponent(String(titulo).replace(/ /g, '_'));

      if (textoBase) {
        itens.push({
          titulo: String((resumo && resumo.title) || titulo).trim(),
          trecho: cortarTrecho(textoBase, LIMITE_TRECHO),
          link: urlPagina
        });
      }
    } catch {
      // Ignora verbete individual que falhar e continua nos demais
    }
  }

  return itens;
}

async function buscarEmIdioma(consulta, lang = 'pt', limite = 2, timeoutMs = 8000, getJson = getJsonWikipedia) {
  const completo = await buscarTextoCompleto(consulta, lang, limite, timeoutMs, getJson)
    .catch(() => []);
  if (completo.length) return completo;
  return buscarPorTitulo(consulta, lang, limite, timeoutMs, getJson);
}

// Busca ate 3 trechos na Wikipedia (prioriza pt e complementa em en se necessario)
async function buscarNaWikipedia(consulta, opcoes = {}) {
  const q = String(consulta || '').trim();
  const maxResultados = Math.min(Math.max(Number(opcoes.maxResultados) || 3, 1), 3);
  const getJson = opcoes.getJson || getJsonWikipedia;

  if (!q) {
    return [];
  }

  try {
    const ptItens = await buscarEmIdioma(q, 'pt', maxResultados, opcoes.timeoutMs || 8000, getJson);
    // Com base em pt, nao complementa em en: a segunda chamada
    // sequencial estourava o teto de ~3s da cascata e o comTeto
    // descartava ate o que ja tinha achado (wiki=0 no log).
    if (ptItens.length) {
      return ptItens.slice(0, maxResultados);
    }
    const enItens = await buscarEmIdioma(q, 'en', maxResultados - ptItens.length, opcoes.timeoutMs || 8000, getJson)
      .catch(() => []);
    return ptItens.concat(enItens).slice(0, maxResultados);
  } catch {
    return [];
  }
}

module.exports = {
  buscarNaWikipedia,
  reformularConsultaWiki
};
