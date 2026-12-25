// linguagens/emoji/index.js
// Emoji so no comeco e no final. Corpo de explicacao fica sem emoji,
// com destaque em negrito feito pela formatacao.

const RE_UM_EMOJI = String.raw`\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}(?:\uFE0F)?)*`;
const RE_EMOJI = new RegExp(RE_UM_EMOJI, 'gu');
const RE_CLUSTER_EMOJI = new RegExp(`${RE_UM_EMOJI}(?:[ \\t]+${RE_UM_EMOJI})+`, 'u');
const RE_EMOJI_INICIO = new RegExp(`^${RE_UM_EMOJI}`, 'u');
const RE_EMOJI_FIM = new RegExp(`${RE_UM_EMOJI}$`, 'u');

const segmentos = require('../segmentos');
const { normalizarSemCorte } = require('../../core/texto');

function contarEmojis(texto) {
  RE_EMOJI.lastIndex = 0;
  return (segmentos.textoForaProtegidos(texto).match(RE_EMOJI) || []).length;
}

function temClusterEmojis(texto) {
  return RE_CLUSTER_EMOJI.test(segmentos.textoForaProtegidos(texto));
}

function temEmojiNoMeio(texto) {
  let t = segmentos.textoForaProtegidos(texto).trim();
  t = t.replace(new RegExp(`^${RE_UM_EMOJI}\\s*`, 'u'), '');
  t = t.replace(new RegExp(`\\s*${RE_UM_EMOJI}$`, 'u'), '');
  return contarEmojis(t) > 0;
}

function paragrafos(texto) {
  return segmentos.textoForaProtegidos(texto)
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

function quantosEmojisDevemTer(texto) {
  return paragrafos(texto).length >= 2 || String(texto || '').length > 600 ? 2 : 1;
}

// Categorias pelos assuntos dos grupos: abertura pelo tema, fechamento
// combinando mas diferente. A escolha olha pergunta + resposta inteira,
// nao so as pontas.
const CATEGORIAS = [
  { nome: 'conscienciologia', abertura: '🌙', fechamento: '✨', re: /conscienciologia|projeciologia|consciencia|projecao astral|viagem astral|parapsiquismo|tenepes|iipc/ },
  { nome: 'entretenimento', abertura: '🎬', fechamento: '🍿', re: /sinopse|serie|filme|cinema|temporada|episodio|elenco|ator|atriz|netflix|streaming|anime|manga|quadrinhos|livro|romance|novela/ },
  { nome: 'musica', abertura: '🎶', fechamento: '🎧', re: /musica|cancao|album|banda|cantor|cantora|letra da|melodia|ritmo|show/ },
  { nome: 'ciencia', abertura: '🔭', fechamento: '🧪', re: /ciencia|cientifico|fisica|quimica|biologia|astronomia|planeta|universo|experimento|pesquisa cientifica|evolucao/ },
  { nome: 'viagem', abertura: '🏖️', fechamento: '✈️', re: /praia|praias|viagem|viajar|turismo|ferias|passeio|destino|hospedagem/ },
  // \b nos termos curtos: "acao" dentro de "avaliacao" e "ativo" em
  // "relativo" nao sao financeiro (resumo do IFBrM abria com 💰).
  { nome: 'financeiro', abertura: '💰', fechamento: '📈', re: /dinheiro|preco|cotacao|\bacao\b|\bacoes\b|\bbolsa\b|investimento|juros|inflacao|banco central|\bcredito\b|\bativo\b|\bativos\b|cripto|bitcoin|selic|ipca|dolar|\beuro\b|cambio|moeda|real frente|ptax/ },
  { nome: 'humor', abertura: '😆', fechamento: '🤣', re: /piada|engracado|humor|zoeira|meme|kkkk|haha/ },
  { nome: 'aviso', abertura: '⚠️', fechamento: '🚨', re: /aviso|alerta|risco|perigo|cuidado|urgente|atencao/ },
  { nome: 'tecnologia', abertura: '💻', fechamento: '⚙️', re: /programacao|codigo|software|computador|internet|aplicativo|bug|erro de sistema|inteligencia artificial|\bia\b/ },
  { nome: 'matematica', abertura: '🧮', fechamento: '📐', re: /matematica|calculo|funcao|geometria|probabilidade|equacao|triangulo|angulo/ },
  { nome: 'estudo', abertura: '📚', fechamento: '✏️', re: /estudo|conhecimento|leitura|aprendizado|escola|faculdade|prova|resumo|documento|sumario|\bpdf\b|artigo/ },
  { nome: 'saude', abertura: '🩺', fechamento: '💚', re: /saude|medico|doenca|sintoma|remedio|terapia|ansiedade|sono/ },
  { nome: 'emocao', abertura: '❤️', fechamento: '🌹', re: /emocao|sentimento|empatia|amor|tristeza|felicidade|relacao|escuta/ },
  { nome: 'tempo', abertura: '⏳', fechamento: '🕰️', re: /tempo|prazo|espera|horario|agenda|calendario/ },
  { nome: 'busca', abertura: '🔎', fechamento: '🧭', re: /busca|pesquisa|fonte|verificar|confirmar|evidencia/ },
  { nome: 'memoria', abertura: '🧠', fechamento: '💭', re: /memoria|lembranca|lembrar|esqueci/ },
  { nome: 'decisao', abertura: '🎯', fechamento: '🧭', re: /decisao|escolha|objetivo|meta|plano/ },
  { nome: 'equilibrio', abertura: '⚖️', fechamento: '🕊️', re: /equilibrio|moderacao|limite|justica|guerra|bombardeio|morte|mortos|sofrimento|crise humanitaria|refugiados|genocidio|massacre|fome|destruicao/ },
  { nome: 'ideia', abertura: '💡', fechamento: '✨', re: /ideia|reflexao|percepcao|atencao|trajetoria|caminho|pratica|experiencia/ },
];

const SENTIDOS_POR_DOMINIO = {
  matematica: 'matematica',
  programacao: 'tecnologia',
  latex: 'matematica',
  geral: null,
};

// Tema serio nunca vira humor pelo formato: meme/post sobre guerra,
// morte ou sofrimento nao abre nem fecha com emoji de risada.
const RE_TEMA_SERIO = /guerra|bombardeio|morte|mortos|sofrimento|crise humanitaria|refugiados|genocidio|massacre|fome|destruicao/;
const EMOJIS_RISADA = new Set(['😆', '🤣', '😂', '😹', '🤭', '😄', '😁']);

function temaSerio(texto, pergunta) {
  return RE_TEMA_SERIO.test(normalizarSemCorte([pergunta, texto].filter(Boolean).join('\n')));
}

function categoriaDoTema(texto, dominio, pergunta) {
  // Dominio explicito (programacao/matematica) manda no emoji: "funcao"
  // de codigo nao vira emoji de matematica.
  const doDominioFixo = SENTIDOS_POR_DOMINIO[String(dominio || '').split('+')[0]];
  if (doDominioFixo) return CATEGORIAS.find((c) => c.nome === doDominioFixo);
  const tema = normalizarSemCorte([pergunta, texto].filter(Boolean).join('\n'));
  const serio = RE_TEMA_SERIO.test(tema);
  let melhor = null;
  CATEGORIAS.forEach((categoria, ordem) => {
    if (serio && categoria.nome === 'humor') return; // formato nao vence assunto serio
    const achados = tema.match(new RegExp(categoria.re.source, 'g'));
    if (!achados) return;
    // Pergunta pesa mais: e ela que diz o assunto da conversa.
    const naPergunta = normalizarSemCorte(pergunta).match(new RegExp(categoria.re.source, 'g'));
    const pontos = achados.length + (naPergunta ? naPergunta.length * 3 : 0);
    if (!melhor || pontos > melhor.pontos || (pontos === melhor.pontos && ordem < melhor.ordem)) {
      melhor = { ...categoria, pontos, ordem };
    }
  });
  if (melhor) return melhor;
  const doDominio = SENTIDOS_POR_DOMINIO[String(dominio || 'geral').split('+')[0]];
  return CATEGORIAS.find((c) => c.nome === doDominio) ||
    { nome: 'geral', abertura: '💡', fechamento: '✨' };
}

function removerEmojisForaCodigo(texto) {
  return segmentos.aplicarForaProtegidos(texto, (parte) => parte
    .replace(RE_EMOJI, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ ([.,;:!?])/g, '$1')
    // So indentacao depois de quebra de linha DENTRO do trecho;
    // espaco no comeco do trecho e o respiro depois de um segmento
    // protegido ("de $x^3$ e" nao vira "dex^3e").
    .replace(/\n[ \t]+/g, '\n'))
    .replace(/\n{3,}/g, '\n\n');
}

function ajustarEmojis(texto, dominio = 'geral', contexto = '') {
  const original = String(texto || '').trim();
  if (!original) return original;

  const aberturaExistente = original.match(RE_EMOJI_INICIO)?.[0] || null;
  const fechamentoExistente = original.match(RE_EMOJI_FIM)?.[0] || null;

  const limpo = removerEmojisForaCodigo(original).trim();
  if (!limpo) return aberturaExistente || '';

  const pergunta = typeof contexto === 'string' ? contexto : (contexto && contexto.pergunta) || '';
  const categoria = categoriaDoTema(limpo, dominio, pergunta);
  // Risada que o modelo ja pos nas pontas nao fica em tema serio.
  const serio = temaSerio(limpo, pergunta);
  const abertura = (serio && EMOJIS_RISADA.has(aberturaExistente))
    ? categoria.abertura
    : (aberturaExistente || categoria.abertura);
  const deveFechar = quantosEmojisDevemTer(limpo) >= 2;
  // Fechamento combina com a abertura, mas nunca repete o mesmo emoji.
  let fechamento = (serio && EMOJIS_RISADA.has(fechamentoExistente))
    ? categoria.fechamento
    : (fechamentoExistente || categoria.fechamento);
  if (fechamento === abertura) fechamento = categoria.fechamento === abertura ? '✨' : categoria.fechamento;

  let saida = limpo.startsWith('```')
    ? `${abertura}\n\n${limpo}`
    : `${abertura} ${limpo}`;

  if (deveFechar) {
    saida = saida.endsWith('```')
      ? `${saida}\n\n${fechamento}`
      : `${saida} ${fechamento}`;
  }

  return saida;
}

module.exports = {
  ajustarEmojis,
  contarEmojis,
  temClusterEmojis,
  temEmojiNoMeio,
  quantosEmojisDevemTer,
  categoriaDoTema,
  CATEGORIAS
};
