// linguagens/formatacao.js
// Formatacao visual transversal do WhatsApp:
// negrito no tema de cada topico e nas palavras destacadas no meio.
// Emoji fica em linguagens/emoji, aqui nao mexe em emoji.

const segmentos = require('./segmentos');

// Codigo/LaTeX sao segmentos protegidos: formatacao so mexe fora deles.
// Trava de markdown cru no WhatsApp: tabela com | vira topicos
// "campo: valor", titulo #/## vira *negrito* e separador --- some
// (vira linha em branco). Roda so fora de segmento protegido, entao
// codigo/LaTeX com | ou # dentro ficam intactos.
function celulasTabela(linha) {
  return linha.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
}

function ehLinhaSeparadoraTabela(linha) {
  if (!linha.includes('-')) return false;
  const celulas = celulasTabela(linha);
  return celulas.length > 0 && celulas.every((c) => /^:?-{2,}:?$/.test(c));
}

function ehLinhaTabela(linha) {
  const t = linha.trim();
  return t.includes('|') && (t.startsWith('|') || t.endsWith('|') || ehLinhaSeparadoraTabela(t));
}

function converterTabela(linhasTabela) {
  const linhas = linhasTabela.filter((l) => !ehLinhaSeparadoraTabela(l));
  if (!linhas.length) return [];
  const cabecalho = celulasTabela(linhas[0]);
  const dados = linhas.slice(1).map(celulasTabela);
  if (!dados.length) {
    return ['• ' + cabecalho.filter(Boolean).join(' — ')];
  }
  return dados.map((celulas) => {
    const pares = celulas.map((valor, i) => {
      const campo = (cabecalho[i] || '').replace(/\*\*/g, '').trim();
      return campo ? `*${campo}:* ${valor}` : valor;
    }).filter(Boolean);
    return '• ' + pares.join(' — ');
  });
}

function converterMarkdownCru(texto) {
  const linhas = String(texto || '').split('\n');
  const saida = [];
  for (let i = 0; i < linhas.length; i++) {
    const linha = linhas[i];
    // Separador horizontal sozinho: some, fica o respiro.
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(linha)) {
      if (saida.length && saida[saida.length - 1].trim() !== '') saida.push('');
      continue;
    }
    // Titulo markdown vira negrito do WhatsApp.
    const titulo = linha.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/);
    if (titulo) {
      const limpo = titulo[1].replace(/\*\*/g, '').trim();
      saida.push(limpo ? `*${limpo}*` : '');
      continue;
    }
    // Bloco de tabela: linhas seguidas com | nas pontas/separadora.
    if (ehLinhaTabela(linha)) {
      const bloco = [linha];
      while (i + 1 < linhas.length && ehLinhaTabela(linhas[i + 1])) {
        bloco.push(linhas[++i]);
      }
      if (bloco.length >= 2 || bloco.some(ehLinhaSeparadoraTabela)) {
        saida.push(...converterTabela(bloco));
        continue;
      }
      saida.push(linha);
      continue;
    }
    saida.push(linha);
  }
  return saida.join('\n');
}

// **negrito** vira *negrito* e __italico__ vira _italico_.
// Destaque que o modelo fez no meio da explicacao e mantido.
// Subtitulo aberto e nao fechado ("**Deficiencia como questao
// social" no print da Lu) tambem vira negrito do WhatsApp, fechando
// no fim da linha; residuo **/__ colado em palavra some. Operador
// com espacos ("2 ** 3") nao e markdown e fica.
function converterNegritoItalico(texto) {
  let saida = String(texto || '');
  saida = saida.replace(/\*\*([^*]+)\*\*/g, '*$1*');
  saida = saida.replace(/__([^_]+)__/g, '_$1_');
  saida = saida.split('\n').map((linha) => {
    const aberto = linha.match(/^(\s*(?:[-•]\s*)?)\*\*(.+?)\s*$/);
    if (aberto && aberto[2].length <= 90 && !/[.!?;]$/.test(aberto[2])) {
      return aberto[1] + '*' + aberto[2].trim() + '*';
    }
    const abertoItalico = linha.match(/^(\s*(?:[-•]\s*)?)__(.+?)\s*$/);
    if (abertoItalico && abertoItalico[2].length <= 90 && !/[.!?;]$/.test(abertoItalico[2])) {
      return abertoItalico[1] + '_' + abertoItalico[2].trim() + '_';
    }
    return linha;
  }).join('\n');
  saida = saida.replace(/\*\*(?=\S)|(?<=\S)\*\*/g, '');
  saida = saida.replace(/__(?=\S)|(?<=\S)__/g, '');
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
  return segmentos.aplicarForaProtegidos(texto, (parte) =>
    garantirRotulosExplicacao(
      removerResumoMarcado(
        converterNegritoItalico(converterMarkdownCru(parte))
      )
    )
  );
}

function temNegritoDuplo(texto) {
  return /\*\*[^*]+\*\*/.test(segmentos.textoForaProtegidos(texto));
}

function temItalicoDuplo(texto) {
  return /__[^_]+__/.test(segmentos.textoForaProtegidos(texto));
}

module.exports = {
  ajustarFormatacao,
  converterMarkdownCru,
  converterNegritoItalico,
  garantirRotulosExplicacao,
  temNegritoDuplo,
  temItalicoDuplo
};
