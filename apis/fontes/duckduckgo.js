// apis/fontes/duckduckgo.js
// Fonte complementar de busca web via HTML do DuckDuckGo.

const https = require('https'); // Cliente HTTPS nativo do Node.js
const { LIMITE_TRECHO, cortarTrecho } = require('./tavily'); // Reutiliza o cortador unico de trechos

// Remove tags HTML e decodifica entidades basicas
function limparHtml(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim(); // Devolve texto plano limpo
}

// Decodifica URL de redirecionamento uddg do DuckDuckGo quando existir
function resolverUrlDuckDuckGo(href) {
  const bruto = String(href || '').trim(); // Limpa o atributo href
  if (!bruto) return ''; // Ignora href vazio
  const match = bruto.match(/uddg=([^&]+)/); // Extrai parametro real codificado
  if (match && match[1]) {
    try {
      const decodificada = decodeURIComponent(match[1]); // Decodifica URL final
      return decodificada.startsWith('http') ? decodificada : ''; // Valida esquema HTTP/HTTPS
    } catch {
      return ''; // Falha ao decodificar
    }
  }
  return bruto.startsWith('http') ? bruto : ''; // Retorna URL direta se ja for HTTP/HTTPS
}

// Faz requisicao GET no endpoint HTML do DuckDuckGo
function buscarHtmlDdg(consulta, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const url = 'https://html.duckduckgo.com/html/?q=' + encodeURIComponent(consulta); // Monta URL de busca
    const req = https.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0'
      },
      timeout: timeoutMs
    }, (res) => {
      let html = ''; // Acumula HTML retornado
      res.on('data', (chunk) => {
        html += chunk; // Concatena fragmentos da pagina
      });
      res.on('end', () => {
        resolve(html); // Devolve HTML completo
      });
    });

    req.on('timeout', () => {
      req.destroy(); // Encerra requisicao lenta
      reject(new Error('timeout_ddg')); // Sinaliza timeout
    });

    req.on('error', (err) => {
      reject(err); // Repassa erro de rede
    });
  });
}

// Busca ate 3 trechos no DuckDuckGo no formato padrao { titulo, trecho, link }
async function buscarNoDuckDuckGo(consulta, opcoes = {}) {
  const q = String(consulta || '').trim(); // Limpa consulta
  const maxResultados = Math.min(Math.max(Number(opcoes.maxResultados) || 3, 1), 3); // Limita entre 1 e 3 itens

  if (!q) {
    return []; // Sem consulta retorna vazio
  }

  try {
    const html = await buscarHtmlDdg(q, opcoes.timeoutMs || 10000); // Baixa HTML da busca
    const blocos = html.split(/class="result\b/i).slice(1); // Divide por bloco de resultado
    const itens = []; // Lista final normalizada

    for (const bloco of blocos) {
      if (itens.length >= maxResultados) break; // Para ao atingir o limite
      const linkMatch = bloco.match(/class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i); // Extrai link e titulo
      const snippetMatch = bloco.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|div|td|span)>/i); // Extrai resumo do resultado
      const link = linkMatch ? resolverUrlDuckDuckGo(linkMatch[1]) : ''; // Resolve URL limpa
      const titulo = linkMatch ? limparHtml(linkMatch[2]) : ''; // Limpa titulo
      const trecho = snippetMatch ? cortarTrecho(limparHtml(snippetMatch[1]), LIMITE_TRECHO) : ''; // Limpa e corta trecho

      if (link && trecho) {
        itens.push({ titulo, trecho, link }); // Adiciona resultado valido
      }
    }

    return itens; // Retorna ate 3 itens
  } catch {
    return []; // Em erro devolve vazio sem inventar nada
  }
}

module.exports = {
  buscarNoDuckDuckGo
};
