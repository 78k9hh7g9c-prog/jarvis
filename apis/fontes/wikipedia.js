// apis/fontes/wikipedia.js
// Fonte enciclopedica via API da Wikipedia em portugues e ingles.

const https = require('https'); // Cliente HTTPS nativo do Node.js
const { LIMITE_TRECHO, cortarTrecho } = require('./tavily'); // Reutiliza o cortador unico de trechos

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

// Busca ate 2 verbetes relacionados em um idioma especifico da Wikipedia
async function buscarEmIdioma(consulta, lang = 'pt', limite = 2, timeoutMs = 8000) {
  const buscaUrl = 'https://' + lang + '.wikipedia.org/w/api.php?action=opensearch&search=' + encodeURIComponent(consulta) + '&limit=' + limite + '&namespace=0&format=json'; // Consulta titulos relevantes
  const dadosBusca = await getJsonWikipedia(buscaUrl, timeoutMs); // Executa busca de titulos
  const titulos = Array.isArray(dadosBusca && dadosBusca[1]) ? dadosBusca[1] : []; // Lista de titulos encontrados
  const itens = []; // Resultados normalizados

  for (const titulo of titulos) {
    if (itens.length >= limite) break; // Respeita o limite solicitado
    const resumoUrl = 'https://' + lang + '.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(titulo); // Endpoint de resumo da pagina
    try {
      const resumo = await getJsonWikipedia(resumoUrl, timeoutMs); // Busca resumo do verbete
      const textoBase = resumo && resumo.extract ? resumo.extract : ''; // Extrai texto do resumo
      const urlPagina = resumo && resumo.content_urls && resumo.content_urls.desktop && resumo.content_urls.desktop.page
        ? resumo.content_urls.desktop.page
        : 'https://' + lang + '.wikipedia.org/wiki/' + encodeURIComponent(String(titulo).replace(/ /g, '_')); // Monta URL da pagina

      if (textoBase) {
        itens.push({
          titulo: String((resumo && resumo.title) || titulo).trim(),
          trecho: cortarTrecho(textoBase, LIMITE_TRECHO),
          link: urlPagina
        }); // Salva item padronizado
      }
    } catch {
      // Ignora verbete individual que falhar e continua nos demais
    }
  }

  return itens; // Retorna itens encontrados no idioma
}

// Busca ate 3 trechos na Wikipedia (prioriza pt e complementa em en se necessario)
async function buscarNaWikipedia(consulta, opcoes = {}) {
  const q = String(consulta || '').trim(); // Limpa consulta
  const maxResultados = Math.min(Math.max(Number(opcoes.maxResultados) || 3, 1), 3); // Limita entre 1 e 3 itens

  if (!q) {
    return []; // Sem consulta retorna vazio
  }

  try {
    const ptItens = await buscarEmIdioma(q, 'pt', maxResultados, opcoes.timeoutMs || 8000); // Busca primeiro na Wikipedia em portugues
    if (ptItens.length >= maxResultados) {
      return ptItens.slice(0, maxResultados); // Ja tem resultados suficientes em pt
    }
    const enItens = await buscarEmIdioma(q, 'en', maxResultados - ptItens.length, opcoes.timeoutMs || 8000); // Complementa em ingles quando faltar
    return ptItens.concat(enItens).slice(0, maxResultados); // Devolve ate 3 itens sem duplicar
  } catch {
    return []; // Em erro devolve vazio
  }
}

module.exports = {
  buscarNaWikipedia
};
