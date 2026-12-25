// apis/fontes/tavily.js
// Fonte de busca web via API Tavily com limite de tamanho por trecho.

const https = require('https'); // Cliente HTTPS nativo do Node.js

const LIMITE_TRECHO = 1500; // Tamanho maximo de cada trecho devolvido

// Limpa espacos extras e corta o texto no limite sem quebrar no meio da palavra
function cortarTrecho(texto, limite = LIMITE_TRECHO) {
  const limpo = String(texto || '').replace(/\s+/g, ' ').trim(); // Normaliza espacos em branco
  if (!limpo) return ''; // Retorna vazio quando nao ha texto
  if (limpo.length <= limite) return limpo; // Mantem intacto se ja estiver no limite
  const fatia = limpo.slice(0, limite); // Corta no limite maximo
  const ultimoEspaco = fatia.lastIndexOf(' '); // Procura ultimo espaco para corte limpo
  return (ultimoEspaco > 200 ? fatia.slice(0, ultimoEspaco) : fatia) + '...'; // Finaliza com reticencias
}

// Envia requisicao POST JSON para a API do Tavily com timeout configuravel
function postarTavily(apiKey, corpo, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(corpo); // Serializa o corpo da busca em JSON
    const req = https.request('https://api.tavily.com/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
        'Authorization': 'Bearer ' + apiKey
      },
      timeout: timeoutMs
    }, (res) => {
      let dados = ''; // Acumula os bytes da resposta
      res.on('data', (chunk) => {
        dados += chunk; // Adiciona cada bloco recebido
      });
      res.on('end', () => {
        const status = res.statusCode || 0; // Guarda o codigo HTTP
        let json = null; // Objeto JSON parseado
        try {
          json = dados ? JSON.parse(dados) : null; // Converte resposta para JSON
        } catch {
          json = null; // Mantem nulo se a resposta nao for JSON valido
        }
        resolve({ status, json, raw: dados }); // Devolve status e payload
      });
    });

    req.on('timeout', () => {
      req.destroy(); // Interrompe requisicao travada
      reject(new Error('timeout_tavily')); // Sinaliza estouro de tempo
    });

    req.on('error', (err) => {
      reject(err); // Repassa erro de rede ou TLS
    });

    req.write(payload); // Envia o JSON da consulta
    req.end(); // Finaliza o envio da requisicao
  });
}

// Busca ate 3 trechos no Tavily usando uma chave especifica
async function buscarNoTavily(consulta, apiKey, opcoes = {}) {
  const q = String(consulta || '').trim(); // Limpa a consulta de entrada
  const chave = String(apiKey || '').trim(); // Limpa a chave da API
  const maxResultados = Math.min(Math.max(Number(opcoes.maxResultados) || 3, 1), 3); // Limita entre 1 e 3 itens

  if (!q) {
    return { itens: [], erroChave: false, erroRede: false, motivo: 'consulta_vazia' }; // Sem consulta nao ha busca
  }
  if (!chave) {
    return { itens: [], erroChave: true, erroRede: false, motivo: 'chave_ausente' }; // Sem chave valida
  }

  try {
    const corpo = {
      query: q,
      search_depth: opcoes.searchDepth || 'basic',
      max_results: maxResultados,
      include_answer: false,
      include_raw_content: false
    };
    // Busca restrita aos dominios oficiais do assunto (pastas assuntos/).
    if (Array.isArray(opcoes.includeDomains) && opcoes.includeDomains.length) {
      corpo.include_domains = opcoes.includeDomains;
    }
    const resp = await postarTavily(chave, corpo, opcoes.timeoutMs || 12000);

    if ([401, 403, 429].includes(resp.status)) {
      return { itens: [], erroChave: true, erroRede: false, motivo: 'status_' + resp.status }; // Erro de chave ou cota
    }
    if (resp.status >= 500 || resp.status < 200) {
      return { itens: [], erroChave: false, erroRede: true, motivo: 'status_' + resp.status }; // Falha temporaria do servidor
    }

    const lista = Array.isArray(resp.json && resp.json.results) ? resp.json.results : []; // Extrai array de resultados
    const itens = lista.slice(0, maxResultados).map((item) => ({
      titulo: String(item.title || '').trim(),
      trecho: cortarTrecho(item.content || '', LIMITE_TRECHO),
      link: String(item.url || '').trim()
    })).filter((item) => item.link && item.trecho); // Mantem apenas resultados com link e trecho

    return { itens, erroChave: false, erroRede: false, motivo: 'ok' }; // Retorna itens normalizados
  } catch (err) {
    return { itens: [], erroChave: false, erroRede: true, motivo: err && err.message ? err.message : 'erro_tavily' }; // Falha de rede ou timeout
  }
}

module.exports = {
  LIMITE_TRECHO,
  cortarTrecho,
  buscarNoTavily
};
