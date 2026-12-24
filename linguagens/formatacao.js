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

// "Em resumo" marcado sai, a frase continua sem o rotulo
function removerResumoMarcado(texto) {
  return String(texto || '').replace(
    /^(\s*(?:[-•]\s*)?(?:\d+[.)]\s*)?)Em resumo,?\s+/gim,
    '$1'
  );
}

function ehInicioParagrafo(linhas, i) {
  return (
    i === 0 ||
    linhas[i - 1].trim() === '' ||
    /^\s*[-•]\s+/.test(linhas[i]) ||
    /^\s*\d+[.)]\s+/.test(linhas[i])
  );
}

const PREFIXO = String.raw`^(\s*(?:[-•]\s*)?(?:\d+[.)]\s*)?(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}(?:\uFE0F)?)*\s+)?)`;

// Tema ja em negrito no comeco: *QI* ..., - *QE*: ..., 1. *Logica* ...
function temTemaNegrito(linha) {
  return new RegExp(PREFIXO + String.raw`\*[^*]+\*`, 'u').test(linha);
}

// Comeco de frase que nao e topico
const NAO_TEMA = /^(isso|esse|essa|esses|essas|ele|ela|eles|elas|você|voce|quando|porque|mas|então|entao|também|tambem|assim|logo|portanto|porém|porem|aqui|ali|hoje|agora)\b/i;

// Frase comecando em infinitivo nao e tema: "Manter a curiosidade viva ajuda..."
const INFINITIVO = /^[A-ZÀ-Ú][\p{L}]+r\s+(a|o|as|os)\b/u;

// Do candidato a rotulo, fica so o tema:
// "Sensibilidade emocional e comum" -> "Sensibilidade emocional"
// "No lado social, pode rolar alguma dificuldade" -> "No lado social"
function extrairTema(candidato) {
  const limpo = String(candidato || '').trim();

  const antesVirgula = limpo.split(',')[0].trim();
  if (limpo.includes(',') && antesVirgula.split(/\s+/).length <= 6) return antesVirgula;

  const comVerbo = limpo.match(/^(.+?)\s+(é|são|vai|significa|representa|mede|avalia|envolve|indica)\b/i);
  if (comVerbo && comVerbo[1].split(/\s+/).length <= 6) return comVerbo[1].trim();

  return limpo;
}

// Se o modelo negritou a frase inteira do tema, encurta pro tema
function ajustarTemaNegrito(linha) {
  const regex = new RegExp(PREFIXO + String.raw`\*([^*]+)\*`, 'u');
  return linha.replace(regex, (trecho, prefixo, candidato) => {
    const limpo = candidato.trim();
    if (INFINITIVO.test(limpo)) return prefixo + limpo;
    const tema = extrairTema(limpo);
    if (tema === limpo) return trecho;
    return `${prefixo}*${tema}*${limpo.slice(tema.length)}`;
  });
}

// Sigla ou termo com definicao curta entre parenteses no inicio:
// "QE (Quantitative Easing) e um programa..." -> "*QE (Quantitative Easing)* e um programa..."
const RE_SIGLA_PARENTESES = new RegExp(
  PREFIXO + String.raw`([A-ZÀ-Ú0-9]{2,12}\s*\([^()\n]{2,50}\))(?=\s+(?:e|é|são|significa|representa|mede|avalia|envolve|indica|funciona|consiste)\b)`,
  'u'
);

// Rotulo de abertura com virgula: "No aspecto social, a velocidade..."
const RE_ROTULO_VIRGULA = new RegExp(
  PREFIXO + String.raw`((?:No|Na|Nos|Nas|Em|Sobre|Quanto ao|Quanto à)\s+[^,\n*]{1,50}?)(?=,)`,
  'u'
);

// Rotulo antes de parenteses, dois pontos, seta ou travessao:
// QI (...), QE: ..., Memoria de trabalho forte ->, Nivel de consciencia - ...
const RE_ROTULO = new RegExp(
  PREFIXO + String.raw`([A-ZÀ-Ú][^(:\n*]{1,80}?)(?=\s*\(|:|\s+→|\s+[—-]\s)`,
  'u'
);

// Topico como sujeito da explicacao, aceitando numero colado:
// QE160 indica..., Logica e..., Inteligencia emocional envolve...
const RE_TOPICO = new RegExp(
  PREFIXO + String.raw`((?:(?:A|O|As|Os)\s+)?[A-ZÀ-Ú][\p{L}\d]*(?:\s+(?:de|da|do|das|dos|e|[\p{L}]+)){0,4})(?=\s+(?:vai|é|são|significa|representa|mede|avalia|envolve|trata|foca|mostra|indica|ajuda|permite|exige|depende|acontece|surge|muda|melhora)\b)`,
  'u'
);

function marcarTema(linha, regex) {
  return linha.replace(regex, (trecho, prefixo, tema) => {
    const limpo = tema.trim();
    if (NAO_TEMA.test(limpo) || INFINITIVO.test(limpo)) return trecho;
    return `${prefixo}*${limpo}*`;
  });
}

function marcarRotulo(linha) {
  return linha.replace(RE_ROTULO, (trecho, prefixo, candidato) => {
    const limpo = candidato.trim();
    if (NAO_TEMA.test(limpo) || INFINITIVO.test(limpo)) return trecho;
    const tema = extrairTema(limpo);
    if (tema.split(/\s+/).length > 6) return trecho;
    return `${prefixo}*${tema}*${limpo.slice(tema.length)}`;
  });
}

// Cria negrito no tema do topico quando o modelo esquece.
// Negrito no meio da frase nao impede: os dois ficam.
function garantirRotulosExplicacao(texto) {
  const linhas = String(texto || '').split('\n');

  return linhas.map((linha, i) => {
    const ajustada = ajustarTemaNegrito(linha);
    if (!ajustada.trim() || temTemaNegrito(ajustada)) return ajustada;
    if (!ehInicioParagrafo(linhas, i)) return ajustada;

    const comSigla = marcarTema(ajustada, RE_SIGLA_PARENTESES);
    if (comSigla !== ajustada) return comSigla;

    const comVirgula = marcarTema(ajustada, RE_ROTULO_VIRGULA);
    if (comVirgula !== ajustada) return comVirgula;

    const comRotulo = marcarRotulo(ajustada);
    if (comRotulo !== ajustada) return comRotulo;

    return marcarTema(ajustada, RE_TOPICO);
  }).join('\n');
}

function ajustarFormatacao(texto) {
  return aplicarForaCodigo(texto, (parte) =>
    garantirRotulosExplicacao(
      removerResumoMarcado(
        converterNegritoItalico(parte)
      )
    )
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
