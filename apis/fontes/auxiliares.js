// apis/fontes/auxiliares.js
// Auxiliares unicos das fontes de busca (item 7 das duplicacoes):
// comTeto (teto de tempo por fonte) e limparHtml (HTML -> texto).
// Arquivo folha, sem imports: quem usa importa daqui, sem ciclo.

// Corre a promessa com teto de tempo: resolve rapido passa, erro ou
// estouro do teto devolve o fallback do chamador (null ou []).
function comTeto(promessa, timeoutMs, fallback = null) {
  return Promise.race([
    Promise.resolve(promessa).catch(() => fallback),
    new Promise((resolve) => setTimeout(() => resolve(fallback), timeoutMs))
  ]);
}

// Remove tags HTML (script/style inteiros fora) e decodifica
// entidades basicas. Versao forte, unica: sinopse de obra e trecho
// de busca saem limpos do mesmo jeito.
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
    .trim();
}

module.exports = { comTeto, limparHtml };
