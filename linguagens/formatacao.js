// linguagens/formatacao.js
// Formatacao visual transversal do WhatsApp:
// negrito no tema de cada topico e nas palavras destacadas no meio.
// Emoji fica em linguagens/emoji, aqui nao mexe em emoji.

function semBlocosCodigo(texto) {
  return String(texto || '').replace(/```[\s\S]*?```/g, '');
}

function aplicarForaCodigo(texto, fn) {
  return String(texto || '')
    .split(/(```[\s\S]*?```)/g)
    .map((parte, i) => (i % 2 === 1 ? parte : fn(parte)))
    .join('');
}

// **negrito** vira *negrito* e __italico__ vira _italico_.
// Destaque que o modelo fez no meio da explicacao e mantido.
function converterNegritoItalico(texto) {
  let saida = String(texto || '');
  saida = saida.replace(/\*\*([^*]+)\*\*/g, '*$1*');
  saida = saida.replace(/__([^_]+)__/g, '_$1_');
  return saida;
}

function ehInicioParagrafo(linhas, i) {
  return i === 0 || linhas[i - 1].trim() === '' || /^\s*[-•]\s+/.test(linhas[i]) || /^\s*\d+[.)]\s+/.test(linhas[i]);
}

const PREFIXO = String.raw`^(\s*(?:[-•]\s*)?(?:\d+[.)]\s*)?(?:\p{Extended_Pictographic}(?:\uFE0F)?\s+)?)`;

// Tema ja em negrito no comeco: *QI* ..., - *QE*: ..., 1. *Logica* ...
function temTemaNegrito(linha) {
  return new RegExp(PREFIXO + String.raw`\*[^*]+\*`, 'u').test(linha);
}

// Comeco de frase que nao e topico
const NAO_TEMA = /^(isso|esse|essa|esses|essas|ele|ela|eles|elas|você|voce|quando|porque|mas|então|entao|também|tambem|assim|logo|portanto|porém|porem|aqui|ali|hoje|agora)\b/i;

// Rotulo antes de parenteses, dois pontos ou travessao:
// QI (...), QE: ..., Nivel de consciencia - ...
const RE_ROTULO = new RegExp(
  PREFIXO + String.raw`([A-ZÀ-Ú][^(:\n*]{1,50}?)(?=\s*\(|:|\s+[—-]\s)`,
  'u'
);

// Topico como sujeito da explicacao:
// Logica e..., Inteligencia emocional envolve..., A percepcao muda...
const RE_TOPICO = new RegExp(
  PREFIXO + String.raw`((?:(?:A|O|As|Os)\s+)?[A-ZÀ-Ú][\p{L}]+(?:\s+(?:de|da|do|das|dos|e|[\p{L}]+)){0,4})(?=\s+(?:vai|é|significa|representa|mede|avalia|envolve|trata|foca|mostra|indica|ajuda|permite|exige|depende|acontece|surge|muda|melhora)\b)`,
  'u'
);

function marcarTema(linha, regex) {
  return linha.replace(regex, (trecho, prefixo, tema) =>
    NAO_TEMA.test(tema.trim()) ? trecho : `${prefixo}*${tema}*`
  );
}

// Cria negrito no tema do topico quando o modelo esquece.
// Negrito no meio da frase nao impede: os dois ficam.
function garantirRotulosExplicacao(texto) {
  const linhas = String(texto || '').split('\n');

  return linhas.map((linha, i) => {
    if (!linha.trim() || temTemaNegrito(linha)) return linha;
    if (!ehInicioParagrafo(linhas, i)) return linha;

    const comRotulo = marcarTema(linha, RE_ROTULO);
    if (comRotulo !== linha) return comRotulo;

    return marcarTema(linha, RE_TOPICO);
  }).join('\n');
}

function ajustarFormatacao(texto) {
  return aplicarForaCodigo(texto, (parte) =>
    garantirRotulosExplicacao(converterNegritoItalico(parte))
  );
}

function temNegritoDuplo(texto) {
  return /\*\*[^*]+\*\*/.test(semBlocosCodigo(texto));
}

function temItalicoDuplo(texto) {
  return /__[^_]+__/.test(semBlocosCodigo(texto));
}

module.exports = {
  ajustarFormatacao,
  converterNegritoItalico,
  garantirRotulosExplicacao,
  temNegritoDuplo,
  temItalicoDuplo
};
