// entretenimento/obra.js
// Sinopse/resumo de obra (serie, filme, livro, anime): a foto citada e a
// conversa mandam no titulo, e elenco/trama/datas so saem com base da
// busca factual. Sem base, nao confirma — nunca inventa obra.

function normalizar(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function limparPedido(texto) {
  return normalizar(texto)
    .replace(/\bjarv\w*\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Pedido de sinopse/resumo de obra. "resume isso ai" de link/PDF nao cai
// aqui: precisa citar obra ou vir com foto (contexto da foto citada).
function ehPedidoSinopseObra(texto, opcoes = {}) {
  const t = limparPedido(texto);
  if (!t) return false;
  const pedeSinopse = /\b(sinopse|resumo|resenha|historia|trama|enredo|sobre o que e|do que se trata)\b/.test(t);
  if (!pedeSinopse) return false;
  if (/\b(serie|filme|livro|anime|manga|novela|temporada|obra)\b/.test(t)) return true;
  // Com foto na mensagem/citada, "sinopse disso" e da obra da foto.
  if (opcoes.temFoto && /\b(sinopse|resumo|resenha|trama|enredo)\b/.test(t)) return true;
  return false;
}

function ehFalaMais(texto) {
  const t = limparPedido(texto);
  return /^(fala|conta|diz|explica|detalha|continua|segue)( mais| ai| disso| dela| dele| sobre isso)?( por favor| pfv)?$/.test(t) ||
    /^(mais|e ai|e depois|quero saber mais|me conta mais)$/.test(t);
}

// Titulo lido da foto: entre aspas, em caixa alta no poster (HAPPY!) ou
// depois de "titulo:"/"serie:" na descricao da visao. Sem titulo legivel,
// devolve '' — nao chuta a partir da palavra traduzida do pedido.
function extrairTituloDaFoto(descricao) {
  const texto = String(descricao || '');
  const rotulado = texto.match(/(?:t[ií]tulo|title|s[eé]rie|filme|obra)\s*[:\-–]\s*["“']?([^\n"”']{2,60})/i);
  if (rotulado) {
    const titulo = rotulado[1].replace(/\s+/g, ' ').trim().replace(/[.,;]+$/, '');
    if (titulo && !/^(nao|não|ilegivel|ilegível|desconhecid)/i.test(titulo)) return titulo;
  }
  const entreAspas = texto.match(/["“]([^"”]{2,60})["”]/);
  if (entreAspas && /[A-Za-zÀ-ÿ]/.test(entreAspas[1])) return entreAspas[1].trim();
  const caixaAlta = texto.match(/\b([A-Z][A-Z0-9]{2,}(?:\s+[A-Z][A-Z0-9]+){0,3}[!?:]?)(?![A-Z0-9])/);
  if (caixaAlta && !/^(OFF|ON|TV|HD|SD|NETFLIX|SYFY)$/.test(caixaAlta[1].replace(/[!?:]+$/, ''))) {
    return caixaAlta[1].trim();
  }
  return '';
}

const PALAVRAS_PEDIDO = new Set([
  'sinopse', 'resumo', 'resenha', 'historia', 'trama', 'enredo', 'serie',
  'filme', 'livro', 'anime', 'manga', 'novela', 'temporada', 'obra', 'da',
  'do', 'de', 'dessa', 'desse', 'disso', 'dela', 'dele', 'essa', 'esse',
  'isso', 'me', 'manda', 'conta', 'fala', 'quero', 'saber', 'sobre', 'o',
  'a', 'e', 'que', 'qual', 'pra', 'para', 'mim', 'ai', 'por', 'favor'
]);

// Consulta factual da obra: titulo da foto vence a palavra do pedido
// ("feliz" citando o poster de Happy! busca Happy!, nao uma obra "Feliz").
function montarConsultaObra({ texto = '', descricaoFoto = '', textoCitado = '', tituloContexto = '' } = {}) {
  const tituloFoto = extrairTituloDaFoto(descricaoFoto);
  const titulo = tituloFoto || String(tituloContexto || '').trim();
  const tipo = /\bfilme\b/.test(limparPedido(texto)) ? 'filme'
    : /\blivro\b/.test(limparPedido(texto)) ? 'livro'
    : /\banime\b/.test(limparPedido(texto)) ? 'anime'
    : /\bmanga\b/.test(limparPedido(texto)) ? 'manga'
    : 'serie';
  if (titulo) {
    return { titulo, tipo, consulta: `${titulo} ${tipo} sinopse elenco anos temporadas` };
  }
  const termos = limparPedido([texto, textoCitado].join(' '))
    .split(' ')
    .filter((p) => p && !PALAVRAS_PEDIDO.has(p));
  if (!termos.length) return { titulo: '', tipo, consulta: '' };
  const nome = termos.join(' ');
  return { titulo: nome, tipo, consulta: `${nome} ${tipo} sinopse elenco anos temporadas` };
}

function temBaseObra(baseFactual) {
  return Boolean(baseFactual && baseFactual.blocoRefinado && !baseFactual.semBase);
}

function respostaSemBaseObra(titulo) {
  return titulo
    ? `🎬 Não consegui confirmar a sinopse de ${titulo} nas fontes agora, então não vou inventar elenco, trama nem datas. Manda o nome certinho ou tenta de novo daqui a pouco. 🍿`
    : '🎬 Não consegui confirmar qual é a obra nem achar base pra sinopse, então não vou inventar. Manda o nome certinho ou uma foto legível do pôster. 🍿';
}

const ROTULO_TIPO = { filme: 'filme', serie: 'série', anime: 'anime', manga: 'mangá', livro: 'livro' };

function montarPromptObra({ texto = '', titulo = '', descricaoFoto = '', contextoFotoFala = '', baseFactual = null, continuacao = false, tipoPedido = '', tipoEncontrado = '' } = {}) {
  const corrigiu = tipoPedido && tipoEncontrado && tipoPedido !== tipoEncontrado;
  return [
    continuacao
      ? 'A pessoa pediu pra falar mais da obra da conversa. Continue SOMENTE com o material de busca abaixo.'
      : 'A pessoa pediu a sinopse de uma obra. Responda SOMENTE com o material de busca abaixo.',
    corrigiu
      ? `A pessoa chamou de ${ROTULO_TIPO[tipoPedido] || tipoPedido}, mas a fonte confirma que e ${ROTULO_TIPO[tipoEncontrado] || tipoEncontrado}: abra corrigindo o tipo com naturalidade (ex.: "Achei como ${ROTULO_TIPO[tipoEncontrado] || tipoEncontrado}, nao ${ROTULO_TIPO[tipoPedido] || tipoPedido}:") e siga com a sinopse da fonte.`
      : '',
    'Use o titulo exato da obra como aparece no material/foto; palavra traduzida no pedido (ex.: "feliz" para Happy!) nao e outro titulo.',
    'Nao invente elenco, personagens, trama, anos, temporadas nem onde assistir: o que nao estiver no material, diga que nao confirmou.',
    titulo ? `\nObra identificada: ${titulo}` : '',
    contextoFotoFala ? `\nContexto foto + fala:\n${contextoFotoFala}` : (descricaoFoto ? `\nDescricao da foto citada/mandada: ${String(descricaoFoto).slice(0, 1200)}` : ''),
    `\nPedido: ${texto}`,
    `\nMaterial refinado da busca:\n${(baseFactual && baseFactual.blocoRefinado) || ''}`
  ].filter(Boolean).join('\n');
}

module.exports = {
  ehPedidoSinopseObra,
  ehFalaMais,
  extrairTituloDaFoto,
  montarConsultaObra,
  temBaseObra,
  respostaSemBaseObra,
  montarPromptObra
};
