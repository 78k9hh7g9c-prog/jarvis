// assuntos/busca-factual.js
// Busca factual em cascata de pastas de assuntos: tema com pasta
// propria consulta a fonte principal oficial primeiro; assunto sem
// pasta, ou pasta que nao achou, desce pro ultimo degrau
// (assuntos/gerais: Tavily/DDG/Wikipedia). Tambem verifica link de
// verdade lendo o conteudo. Busca de midia mora em
// servicos/busca-midia.js.

const { LIMITE_TRECHO, cortarTrecho, buscarNoTavily } = require('../apis/fontes/tavily'); // Fonte primaria Tavily
const { buscarNoDuckDuckGo } = require('../apis/fontes/duckduckgo'); // Fonte complementar DuckDuckGo
const { buscarNaWikipedia } = require('../apis/fontes/wikipedia'); // Fonte enciclopedica Wikipedia
const { lerLink } = require('../servicos/leitura-link'); // Leitura de link (HTML/texto/PDF) com anti-SSRF
const assuntos = require('./index'); // Pastas de assuntos: fonte principal/cascata/precisao por tema
const { comTeto } = require('../apis/fontes/auxiliares'); // Teto unico por fonte
const { palavrasChave, ehPerguntaClassificacao, reformularConsultaClassificacao, fonteJaPostada } = require('../core/texto'); // Consulta simplificada pro retry + lista/classificacao + anti-repeticao

const MAX_TRECHOS_PROVA = 3; // Maximo de trechos retornados na busca factual

// Verifica um link de verdade: abre e le o conteudo (HTML, texto
// puro ou PDF, seguindo redirect com anti-SSRF). Devolve o texto
// lido pra conferir afirmacao/resumir, ou o motivo honesto da falha.
async function verificarLink(link, opcoes = {}) {
  const leitura = await lerLink(link, opcoes);
  return {
    ok: leitura.ok,
    abre: leitura.ok,
    texto: leitura.texto || '',
    tipo: leitura.tipo || '',
    urlFinal: leitura.urlFinal || link,
    motivo: leitura.motivo
  };
}

// Coleta chaves TAVILY_API_KEY_1, TAVILY_API_KEY_2... em ordem sem duplicar
function obterChavesTavily() {
  const chaves = []; // Lista ordenada de chaves
  const numeradas = Object.keys(process.env)
    .filter((k) => /^TAVILY_API_KEY_\d+$/i.test(k))
    .sort((a, b) => {
      const na = Number(a.match(/\d+/)[0]); // Numero da variavel A
      const nb = Number(b.match(/\d+/)[0]); // Numero da variavel B
      return na - nb; // Ordena numericamente
    });

  for (const nomeVar of numeradas) {
    const val = String(process.env[nomeVar] || '').trim(); // Valor da chave
    if (val && !chaves.includes(val)) chaves.push(val); // Evita duplicatas
  }

  const base = String(process.env.TAVILY_API_KEY || '').trim(); // Fallback caso exista variavel unica
  if (base && !chaves.includes(base)) chaves.push(base); // Adiciona se nao estiver na lista

  return chaves; // Devolve chaves prontas para rotacao
}

// Deduplica resultados por URL normalizada e limita ao maximo permitido
function consolidarItens(listaAtual, novosItens, limite = MAX_TRECHOS_PROVA, excluirFontes = []) {
  const mapa = new Set(listaAtual.map((item) => String(item.link || '').trim())); // Registra links ja incluidos
  const saida = listaAtual.slice(); // Copia lista atual
  for (const item of novosItens || []) {
    if (saida.length >= limite) break; // Respeita limite maximo de trechos
    if (excluirFontes.length && fonteJaPostada(item, excluirFontes)) continue;
    const link = String(item && item.link ? item.link : '').trim(); // URL do item
    const trecho = cortarTrecho(item && item.trecho ? item.trecho : '', LIMITE_TRECHO); // Trecho no limite definido
    const titulo = String(item && item.titulo ? item.titulo : '').trim(); // Titulo do resultado
    if (!link || !trecho || mapa.has(link)) continue; // Ignora vazios ou duplicados
    mapa.add(link); // Marca link como adicionado
    saida.push({ titulo, trecho, link,
      ...(item.fonteOficial ? { fonteOficial: true, assunto: item.assunto || '' } : {}) });
  }
  return saida; // Retorna lista consolidada
}

// Busca factual com cascata de pastas de assuntos: tema com pasta
// propria (tecnologia, conscienciologia) consulta a FONTE PRINCIPAL
// oficial primeiro e para nela se trouxer base; assunto sem pasta, ou
// pasta que nao achou, desce pro ultimo degrau: assuntos/gerais
// (Tavily/DDG/Wikipedia em paralelo, teto ~3s/fonte). Consolida
// dedupe por link, max 3. deps injetavel pros testes.
async function buscarParaProvar(termo, limite = MAX_TRECHOS_PROVA, opcoes = {}) {
  const q = String(termo || '').trim();
  const maxItens = Math.min(Math.max(Number(limite) || MAX_TRECHOS_PROVA, 1), MAX_TRECHOS_PROVA);
  if (!q) return [];
  const timeoutMs = Number(opcoes.timeoutMs) > 0 ? Number(opcoes.timeoutMs) : 3000;
  const deps = opcoes.deps || {};
  const fnTavily = deps.buscarNoTavily || buscarNoTavily;
  const fnDdg = deps.buscarNoDuckDuckGo || buscarNoDuckDuckGo;
  const fnWiki = deps.buscarNaWikipedia || buscarNaWikipedia;
  const excluirFontes = Array.isArray(opcoes.excluirFontes) ? opcoes.excluirFontes : [];
  let viuFonteRepetida = false;
  const consolidar = (novosItens) => {
    if (excluirFontes.length && (novosItens || []).some((item) =>
      fonteJaPostada(item, excluirFontes))) viuFonteRepetida = true;
    return consolidarItens([], novosItens || [], maxItens, excluirFontes)
      .slice(0, maxItens);
  };
  const buscarTavilyComRotacao = async (consulta, extras = {}) => {
    for (const chave of obterChavesTavily()) {
      const res = await fnTavily(consulta, chave,
        { maxResultados: maxItens, timeoutMs, ...extras });
      if (res.itens && res.itens.length) return res.itens;
      if (!res.erroChave && !res.erroRede) return [];
    }
    return [];
  };

  // 1) Fonte principal do assunto (sites/registros oficiais dele).
  const fontePreferida = opcoes.fontePreferida ||
    assuntos.detectarAssunto(q, opcoes.contextoAssunto || {});
  if (fontePreferida) {
    const buscarNosDominios = async (consulta, dominios) => {
      const viaTavily = await buscarTavilyComRotacao(consulta,
        { includeDomains: dominios });
      if (viaTavily.length) return viaTavily;
      // Sem Tavily/base: DDG restrito aos dominios oficiais (site:).
      const filtro = dominios.map((d) => 'site:' + d).join(' OR ');
      const viaDdg = await fnDdg(consulta + ' (' + filtro + ')',
        { maxResultados: maxItens, timeoutMs });
      return (viaDdg || []).filter((item) => {
        try {
          const host = new URL(item.link).hostname.replace(/^www\./, '');
          return dominios.some((d) => host === d || host.endsWith('.' + d));
        } catch { return false; }
      });
    };
    const oficiais = await comTeto(assuntos.buscarFontePrincipal(fontePreferida, {
      timeoutMs, buscarNosDominios, getJson: deps.getJson
    }), timeoutMs, null);
    if (oficiais && oficiais.length) {
      const novosOficiais = consolidar(oficiais);
      if (novosOficiais.length) return novosOficiais;
    }
    // Sem base oficial nova (ou so fonte ja postada): segue a
    // cascata geral abaixo procurando outra, sem inventar.
  }

  // 2) Ultimo degrau: pasta de fontes gerais.
  const depsGerais = {
    timeoutMs,
    buscarTavily: (consulta) => buscarTavilyComRotacao(consulta),
    buscarDdg: (consulta) => fnDdg(consulta, { maxResultados: maxItens, timeoutMs }),
    buscarWiki: (consulta) => fnWiki(consulta, { maxResultados: maxItens, timeoutMs })
  };
  // Lista/classificacao ("racas de molosso"): busca reformulada
  // (termo + racas/exemplos/classificacao/registro) traz a lista
  // da fonte; pergunta em frase volta fraca e o modelo completa
  // de cabeca com item errado (chow chow como molosso).
  const consultaGerais = ehPerguntaClassificacao(q)
    ? reformularConsultaClassificacao(q) : q;
  let gerais = await assuntos.buscarFontesGerais(consultaGerais, depsGerais);
  if (!gerais || !consolidar(gerais).length) {
    // Pergunta em frase pode voltar vazia de todas as fontes;
    // tenta uma vez so com as palavras-chave antes de desistir.
    // Sem base mesmo assim: recusa honesta continua (anti-invencao).
    const simplificada = palavrasChave(q).join(' ');
    if (simplificada && simplificada !== q.toLowerCase()) {
      gerais = await assuntos.buscarFontesGerais(simplificada, depsGerais);
    }
  }
  const novosGerais = consolidar(gerais || []);
  if (!novosGerais.length && viuFonteRepetida) {
    novosGerais.soFontesRepetidas = true;
  }
  return novosGerais;
}

module.exports = {
  LIMITE_TRECHO,
  MAX_TRECHOS_PROVA,
  cortarTrecho,
  verificarLink,
  buscarParaProvar,
  buscarFatos: buscarParaProvar,
};
