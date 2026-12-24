// linguagens/emoji/index.js
// Emoji so no comeco e no final. Corpo de explicacao fica sem emoji,
// com destaque em negrito feito pela formatacao.

const RE_UM_EMOJI = String.raw`\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}(?:\uFE0F)?)*`;
const RE_EMOJI = new RegExp(RE_UM_EMOJI, 'gu');
const RE_CLUSTER_EMOJI = new RegExp(`${RE_UM_EMOJI}(?:[ \\t]+${RE_UM_EMOJI})+`, 'u');
const RE_EMOJI_INICIO = new RegExp(`^${RE_UM_EMOJI}`, 'u');
const RE_EMOJI_FIM = new RegExp(`${RE_UM_EMOJI}$`, 'u');

function semBlocosCodigo(texto) {
  return String(texto || '').replace(/```[\s\S]*?```/g, '');
}

function contarEmojis(texto) {
  RE_EMOJI.lastIndex = 0;
  return (semBlocosCodigo(texto).match(RE_EMOJI) || []).length;
}

function temClusterEmojis(texto) {
  return RE_CLUSTER_EMOJI.test(semBlocosCodigo(texto));
}

function temEmojiNoMeio(texto) {
  let t = semBlocosCodigo(texto).trim();
  t = t.replace(new RegExp(`^${RE_UM_EMOJI}\\s*`, 'u'), '');
  t = t.replace(new RegExp(`\\s*${RE_UM_EMOJI}$`, 'u'), '');
  return contarEmojis(t) > 0;
}

function paragrafos(texto) {
  return semBlocosCodigo(texto)
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

function quantosEmojisDevemTer(texto) {
  return paragrafos(texto).length >= 2 || String(texto || '').length > 600 ? 2 : 1;
}

const SENTIDOS_GERAL = [
  [/quantitative easing|politica monetaria|banco central|bce|fed|juros|inflacao|deflacao|liquidez/, '🏦'],
  [/experiencia|trajetoria|caminho|pratica/, '🧭'],
  [/reflexao|ideia|aprendizado/, '💡'],
  [/empatia|relacao|escuta/, '🤝'],
  [/moderacao|equilibrio|limite/, '⚖️'],
  [/inteligencia emocional|emocao|sentimento/, '❤️'],
  [/consciencia|percepcao|atencao/, '👁️'],
  [/\bqi\b|inteligencia|logica|raciocinio/, '🧮'],
  [/decisao|escolha|objetivo/, '🎯'],
  [/risco|perigo|alerta|colateral/, '⚠️'],
  [/tempo|prazo|espera/, '⏳'],
  [/dinheiro|custo|preco|ativo|ativos|credito/, '💰'],
  [/busca|pesquisa|fonte/, '🔎'],
  [/memoria|lembranca/, '🧠'],
  [/estudo|conhecimento|leitura/, '📚'],
];

const SENTIDOS_POR_DOMINIO = {
  matematica: [
    [/funcao|grafico/, '📈'],
    [/geometria|angulo|triangulo/, '📐'],
    [/probabilidade|chance/, '🎲'],
    [/calculo/, '🧮'],
  ],
  programacao: [
    [/erro|bug/, '🐛'],
    [/seguranca|senha|permissao/, '🔐'],
    [/banco de dados|dados/, '🗄️'],
    [/funcao|processo|sistema/, '⚙️'],
  ],
  latex: [],
  geral: [],
};

function emojiDoTrecho(trecho, dominio) {
  const limpo = String(trecho || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  const regras = [
    ...(SENTIDOS_POR_DOMINIO[dominio] || []),
    ...SENTIDOS_GERAL,
  ];

  let melhor = null;

  regras.forEach(([re, emoji], ordem) => {
    const achado = limpo.match(re);
    if (!achado) return;

    const indice = achado.index ?? 0;
    if (!melhor || indice < melhor.indice || (indice === melhor.indice && ordem < melhor.ordem)) {
      melhor = { emoji, indice, ordem };
    }
  });

  return melhor ? melhor.emoji : null;
}

function rotulosNegrito(texto) {
  return [...semBlocosCodigo(texto).matchAll(/\*([^*]+)\*/g)].map((m) => m[1]);
}

function escolherEmojiAbertura(texto, dominio) {
  const ps = paragrafos(texto);
  const rotulos = rotulosNegrito(texto);

  return emojiDoTrecho((ps[0] || '').slice(0, 120), dominio)
    || (rotulos[0] ? emojiDoTrecho(rotulos[0], dominio) : null);
}

function escolherEmojiFechamento(texto, dominio) {
  const ps = paragrafos(texto);
  const rotulos = rotulosNegrito(texto);
  const ultimo = ps[ps.length - 1] || '';

  return emojiDoTrecho(ultimo.slice(0, 120), dominio)
    || (rotulos.length ? emojiDoTrecho(rotulos[rotulos.length - 1], dominio) : null);
}

function removerEmojisForaCodigo(texto) {
  return String(texto || '')
    .split(/(```[\s\S]*?```)/g)
    .map((parte, i) => {
      if (i % 2 === 1) return parte;

      return parte
        .replace(RE_EMOJI, '')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/ ([.,;:!?])/g, '$1')
        .replace(/^[ \t]+/gm, '');
    })
    .join('')
    .replace(/\n{3,}/g, '\n\n');
}

function ajustarEmojis(texto, dominio = 'geral') {
  const original = String(texto || '').trim();
  if (!original) return original;

  const aberturaExistente = original.match(RE_EMOJI_INICIO)?.[0] || null;
  const fechamentoExistente = original.match(RE_EMOJI_FIM)?.[0] || null;

  const limpo = removerEmojisForaCodigo(original).trim();
  if (!limpo) return aberturaExistente || '';

  const abertura = aberturaExistente || escolherEmojiAbertura(limpo, dominio) || '💡';
  const deveFechar = quantosEmojisDevemTer(limpo) >= 2;
  const fechamento = fechamentoExistente || escolherEmojiFechamento(limpo, dominio) || abertura;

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
  quantosEmojisDevemTer
};
