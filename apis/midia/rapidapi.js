// apis/midia/rapidapi.js
// Base comum da RapidAPI: env, host/URL normalizados (blindagem de
// par desencontrado), timeout e destino seguro pra log.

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

module.exports = {
  obterRapidApiKey,
  obterTimeoutMs,
  obterMaxAlbumItens,
  limparValorEnv,
  normalizarHostRapidApi,
  normalizarUrlRapidApi,
  resolverParRapidApi,
  descreverDestinoLog,
  chaveMemoriaFormato
};
