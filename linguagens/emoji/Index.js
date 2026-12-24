// linguagens/emoji/index.js
// Dono unico da mecanica de emoji: regex, contagem, cluster, meta,
// vocabulario por dominio, completacao com sentido e teto.

const RE_UM_EMOJI = String.raw`\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}(?:\uFE0F)?)*`;
const RE_EMOJI = new RegExp(RE_UM_EMOJI, 'gu');
const RE_CLUSTER_EMOJI = new RegExp(`${RE_UM_EMOJI}(?:[ \\t]+${RE_UM_EMOJI})+`, 'u');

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

function quantosEmojisDevemTer(texto) {
  const tamanho = String(texto || '').length;
  if (tamanho <= 200) return 1;
  if (tamanho <= 600) return 2;
  if (tamanho <= 1200) return 3;
  if (tamanho <= 2500) return 4;
  return 5;
}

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
      /^(\s*(?:[-•]\s*)?)(?:\p{Extended_Pictographic}(?:\uFE0F)?[ \t]+){2,}/u,
      `$1${emoji} `
    );
  }).join('\n');
}

function quebrarClusters(texto) {
  return texto.replace(
    /(\p{Extended_Pictographic}(?:\uFE0F)?)(?:[ \t]+\p{Extended_Pictographic}(?:\uFE0F)?)+/gu,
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

function limitarEmojis(texto, maximo = 5) {
  let mantidos = 0;

  return String(texto || '')
    .split(/(```[\s\S]*?```)/g)
    .map((parte, i) => {
      if (i % 2 === 1) return parte;

      const limitada = parte.replace(RE_EMOJI, (emoji) => {
        mantidos += 1;
        return mantidos <= maximo ? emoji : '';
      });

      return limitada
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/ ([.,;:!?])/g, '$1');
    })
    .join('');
}

function ajustarEmojis(texto, dominio = 'geral') {
  const original = String(texto || '');
  const alvo = quantosEmojisDevemTer(original);
  const partes = original.split(/(```[\s\S]*?```)/g);

  const limpas = partes.map((parte, i) => {
    if (i % 2 === 1) return parte;
    return quebrarClusters(corrigirClusterNoRotulo(parte, dominio));
  });

  let faltam = alvo - contarEmojis(
    limpas.filter((_, i) => i % 2 === 0).join('\n')
  );

  const completas = limpas.map((parte, i) => {
    if (i % 2 === 1 || faltam <= 0) return parte;

    const antes = contarEmojis(parte);
    const ajustada = completarComSentido(parte, faltam, dominio);
    faltam -= contarEmojis(ajustada) - antes;
    return ajustada;
  });

  return limitarEmojis(completas.join(''), 5);
}

module.exports = {
  ajustarEmojis,
  contarEmojis,
  temClusterEmojis,
  quantosEmojisDevemTer
};
