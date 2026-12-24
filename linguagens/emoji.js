// linguagens/emoji.js
// Emoji é linguagem visual transversal: vale para geral, matemática,
// programação e LaTeX, mas o vocabulário muda conforme o domínio.

const RE_EMOJI = /\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/gu;

const SENTIDOS_GERAL = [
  [/experiencia|trajetoria|caminho|pratica/, '🧭'],
  [/reflexao|ideia|aprendizado/, '💡'],
  [/empatia|relacao|escuta/, '🤝'],
  [/moderacao|equilibrio|limite/, '⚖️'],
  [/emocao|sentimento|\bqe\b/, '❤️'],
  [/consciencia|percepcao|atencao/, '👁️'],
  [/decisao|escolha|objetivo/, '🎯'],
  [/risco|perigo|alerta/, '⚠️'],
  [/tempo|prazo|espera/, '⏳'],
  [/dinheiro|custo|preco/, '💰'],
  [/busca|pesquisa|fonte/, '🔎'],
  [/memoria|lembranca/, '🧠'],
  [/estudo|conhecimento|leitura/, '📚'],
];

const SENTIDOS_POR_DOMINIO = {
  matematica: [
    [/funcao|grafico/, '📈'],
    [/geometria|angulo|triangulo/, '📐'],
    [/probabilidade|chance/, '🎲'],
    [/logica|calculo|raciocinio|\bqi\b/, '🧮'],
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

function contarEmojis(texto) {
  RE_EMOJI.lastIndex = 0;
  return (texto.match(RE_EMOJI) || []).length;
}

function emojiDoRotulo(rotulo, dominio) {
  const limpo = rotulo
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  const regras = [
    ...(SENTIDOS_POR_DOMINIO[dominio] || []),
    ...SENTIDOS_GERAL,
  ];

  const regra = regras.find(([re]) => re.test(limpo));
  return regra ? regra[1] : null;
}

function corrigirClusterNoRotulo(texto, dominio) {
  return texto.split('\n').map((linha) => {
    const rotulo = linha.match(/\*([^*]+)\*/)?.[1];
    if (!rotulo) return linha;

    const emoji = emojiDoRotulo(rotulo, dominio);
    if (!emoji) return linha;

    return linha.replace(
      /^(\s*(?:[-•]\s*)?)(?:\p{Extended_Pictographic}(?:\uFE0F)?\s+){2,}/u,
      `$1${emoji} `
    );
  }).join('\n');
}

function quebrarClusters(texto) {
  return texto.replace(
    /(\p{Extended_Pictographic}(?:\uFE0F)?)(?:\s+\p{Extended_Pictographic}(?:\uFE0F)?)+/gu,
    '$1'
  );
}

function completarComSentido(texto, faltam, dominio) {
  if (faltam <= 0) return texto;

  return texto.split('\n').map((linha) => {
    if (faltam <= 0 || contarEmojis(linha) > 0) return linha;

    const rotulo = linha.match(/\*([^*]+)\*/)?.[1];
    if (!rotulo) return linha;

    const emoji = emojiDoRotulo(rotulo, dominio);
    if (!emoji) return linha;

    faltam--;
    return linha.replace(/^(\s*(?:[-•]\s*)?)/, `$1${emoji} `);
  }).join('\n');
}

function ajustarEmojis(texto, alvo = 3, dominio = 'geral') {
  const partes = String(texto || '').split(/(```[\s\S]*?```)/g);

  const limpas = partes.map((parte, i) => {
    if (i % 2 === 1) return parte;
    return quebrarClusters(corrigirClusterNoRotulo(parte, dominio));
  });

  let faltam = alvo - contarEmojis(
    limpas.filter((_, i) => i % 2 === 0).join('\n')
  );

  return limpas.map((parte, i) => {
    if (i % 2 === 1 || faltam <= 0) return parte;

    const antes = contarEmojis(parte);
    const ajustada = completarComSentido(parte, faltam, dominio);
    faltam -= contarEmojis(ajustada) - antes;
    return ajustada;
  }).join('');
}

module.exports = { ajustarEmojis };
