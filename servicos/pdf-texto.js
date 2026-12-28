// servicos/pdf-texto.js
// Extracao de texto de PDF sem dependencia (quebrado de
// leitura-link.js, que passou de 800 linhas): streams e filtros,
// objetos comprimidos (ObjStm), fontes por fonte ativa (ToUnicode,
// /Differences, encodings, cmap de TrueType embutida), ActualText e
// legibilidade. Nada de OCR/modelo adivinhando letra: o que nao tem
// mapa deterministico sai simbolo, e pulado e contado.

const zlib = require('zlib');

const LIMITE_TEXTO_PDF = 400000; // Extracao interna p/ achar sumario/titulos; amostra do resumo tem teto proprio

// Tetos anti PDF-bomba (descompressao). O teto vale DURANTE a
// expansao (zlib maxOutputLength / contador nos filtros manuais),
// nao depois de alocar: stream que estoura e solto (null) e o
// resto do documento continua lendo. Valores folgados pro livro
// legitimo grande (52MB/362 paginas: imagem nem decodifica, stream
// de pagina fica muito abaixo de 8MB, ObjStm/fonte abaixo de 16MB,
// soma retida de todos os streams abaixo de 256MB).
const MAX_SAIDA_ETAPA_PDF = 16 * 1024 * 1024; // saida de cada filtro
const MAX_STREAM_TEXTO_PDF = 8 * 1024 * 1024; // stream retido comum (teto que ja existia pos-decode)
const MAX_STREAM_ESPECIAL_PDF = 16 * 1024 * 1024; // ObjStm/FontFile retido
const MAX_TOTAL_CADEIA_PDF = 48 * 1024 * 1024; // soma produzida por todos os filtros de um stream
const MAX_TOTAL_STREAMS_PDF = 256 * 1024 * 1024; // soma retida de todos os streams do documento
const MAX_TOTAL_PRODUZIDO_PDF = 512 * 1024 * 1024; // soma produzida no documento (muitos streams-bomba em sequencia)
const MAX_FILTROS_PDF = 8; // cadeia de filtros por stream

function limitesPdf(opcoes) {
  const o = opcoes || {};
  const positivo = (valor, padrao) =>
    Number.isFinite(valor) && valor > 0 ? Math.floor(valor) : padrao;
  return {
    maxSaidaEtapa: positivo(o.maxSaidaEtapa, MAX_SAIDA_ETAPA_PDF),
    maxStreamTexto: positivo(o.maxStreamTexto, MAX_STREAM_TEXTO_PDF),
    maxStreamEspecial: positivo(o.maxStreamEspecial, MAX_STREAM_ESPECIAL_PDF),
    maxTotalCadeia: positivo(o.maxTotalCadeia, MAX_TOTAL_CADEIA_PDF),
    maxTotalStreams: positivo(o.maxTotalStreams, MAX_TOTAL_STREAMS_PDF),
    maxTotalProduzido: positivo(o.maxTotalProduzido, MAX_TOTAL_PRODUZIDO_PDF),
    maxFiltros: positivo(o.maxFiltros, MAX_FILTROS_PDF)
  };
}

// Orcamento compartilhado por um documento: limites + quanto de
// stream decodificado ja esta retido no mapa de objetos.
function orcamentoPdf(opcoes) {
  return { limites: limitesPdf(opcoes), retido: 0, produzido: 0 };
}

function erroTetoPdf() {
  const erro = new Error('teto de descompressao do PDF');
  erro.codigo = 'teto_descompressao_pdf';
  return erro;
}
function ehErroTetoPdf(erro) {
  return Boolean(erro) &&
    (erro.codigo === 'teto_descompressao_pdf' || erro.code === 'ERR_BUFFER_TOO_LARGE');
}

// --- PDF: extracao de texto sem dependencia ---
// Le os streams (FlateDecode via zlib) e os operadores de texto
// Tj/TJ/'/" com strings literais e hexadecimais, aplicando ToUnicode
// CMap quando existir. PDF escaneado (so imagem) nao tem operador de
// texto: volta vazio e quem chama avisa honesto.

function decodificarStringPdf(bruto) {
  // String literal PDF: escapes \( \) \\ \n \r \t e octal \ddd.
  let saida = '';
  for (let i = 0; i < bruto.length; i++) {
    const c = bruto[i];
    if (c !== '\\') { saida += c; continue; }
    const prox = bruto[++i];
    if (prox === undefined) break;
    if (prox === 'n') saida += '\n';
    else if (prox === 'r') saida += '\r';
    else if (prox === 't') saida += '\t';
    else if (prox === 'b') saida += '\b';
    else if (prox === 'f') saida += '\f';
    else if (prox === '(' || prox === ')' || prox === '\\') saida += prox;
    else if (/[0-7]/.test(prox)) {
      let octal = prox;
      while (octal.length < 3 && /[0-7]/.test(bruto[i + 1] || '')) octal += bruto[++i];
      saida += String.fromCharCode(parseInt(octal, 8));
    } else if (prox !== '\n' && prox !== '\r') saida += prox;
  }
  return saida;
}

// Bytes de string PDF (literal ou hex) -> texto: UTF-16BE com BOM,
// senao latin1 (WinAnsi aproxima bem o portugues de PDF antigo).
function bytesPdfParaTexto(bytes) {
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let s = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) s += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    return s;
  }
  return Buffer.from(bytes).toString('latin1');
}


// WinAnsi (CP1252): 0x80-0x9F nao e controle, e pontuacao/simbolo.
// Fonte simples sem ToUnicode/Differences decodifica por aqui, nao
// latin1 cru (aspas curvas viravam controle = simbolo no resumo).
const WINANSI_80_9F = {
  0x80: '\u20AC', 0x82: '\u201A', 0x83: '\u0192', 0x84: '\u201E',
  0x85: '\u2026', 0x86: '\u2020', 0x87: '\u2021', 0x88: '\u02C6',
  0x89: '\u2030', 0x8A: '\u0160', 0x8B: '\u2039', 0x8C: '\u0152',
  0x8E: '\u017D', 0x91: '\u2018', 0x92: '\u2019', 0x93: '\u201C',
  0x94: '\u201D', 0x95: '\u2022', 0x96: '\u2013', 0x97: '\u2014',
  0x98: '\u02DC', 0x99: '\u2122', 0x9A: '\u0161', 0x9B: '\u203A',
  0x9C: '\u0153', 0x9E: '\u017E', 0x9F: '\u0178'
};
function bytesWinAnsiParaTexto(bytes) {
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return bytesPdfParaTexto(bytes);
  let saida = '';
  for (const b of bytes) saida += WINANSI_80_9F[b] || String.fromCharCode(b);
  return saida;
}

// MacRoman (0x80-0xFF): fonte antiga de Mac sem ToUnicode lia
// acento na posicao errada do WinAnsi e virava simbolo.
const MACROMAN_80_FF = '\u00C4\u00C5\u00C7\u00C9\u00D1\u00D6\u00DC\u00E1\u00E0\u00E2\u00E4\u00E3\u00E5\u00E7\u00E9\u00E8\u00EA\u00EB\u00ED\u00EC\u00EE\u00EF\u00F1\u00F3\u00F2\u00F4\u00F6\u00F5\u00FA\u00F9\u00FB\u00FC\u2020\u00B0\u00A2\u00A3\u00A7\u2022\u00B6\u00DF\u00AE\u00A9\u2122\u00B4\u00A8\u2260\u00C6\u00D8\u221E\u00B1\u2264\u2265\u00A5\u00B5\u2202\u2211\u220F\u03C0\u222B\u00AA\u00BA\u03A9\u00E6\u00F8\u00BF\u00A1\u00AC\u221A\u0192\u2248\u2206\u00AB\u00BB\u2026\u00A0\u00C0\u00C3\u00D5\u0152\u0153\u2013\u2014\u201C\u201D\u2018\u2019\u00F7\u25CA\u00FF\u0178\u2044\u20AC\u2039\u203A\uFB01\uFB02\u2021\u00B7\u201A\u201E\u2030\u00C2\u00CA\u00C1\u00CB\u00C8\u00CD\u00CE\u00CF\u00CC\u00D3\u00D4\uF8FF\u00D2\u00DA\u00DB\u00D9\u0131\u02C6\u02DC\u00AF\u02D8\u02D9\u02DA\u00B8\u02DD\u02DB\u02C7';
function bytesMacRomanParaTexto(bytes) {
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return bytesPdfParaTexto(bytes);
  let saida = '';
  for (const b of bytes) saida += b < 0x80 ? String.fromCharCode(b) : MACROMAN_80_FF[b - 0x80];
  return saida;
}
// Fonte Symbol: letra e nome grego na codificacao propria dela.
const SIMBOLOS_SYMBOL = {
  a: 'α', b: 'β', c: 'χ', d: 'δ', e: 'ε', f: 'φ', g: 'γ', h: 'η',
  i: 'ι', j: 'φ', k: 'κ', l: 'λ', m: 'μ', n: 'ν', o: 'ο', p: 'π',
  q: 'θ', r: 'ρ', s: 'σ', t: 'τ', u: 'υ', v: 'ς', w: 'ω', x: 'ξ',
  y: 'ψ', z: 'ζ', A: 'Α', B: 'Β', C: 'Χ', D: 'Δ', E: 'Ε', F: 'Φ',
  G: 'Γ', H: 'Η', I: 'Ι', K: 'Κ', L: 'Λ', M: 'Μ', N: 'Ν', O: 'Ο',
  P: 'Π', Q: 'Θ', R: 'Ρ', S: 'Σ', T: 'Τ', U: 'Υ', W: 'Ω', X: 'Ξ',
  Y: 'Ψ', Z: 'Ζ'
};

function stringLiteralParaBytes(conteudoLatin1) {
  const decodificada = decodificarStringPdf(conteudoLatin1);
  const bytes = [];
  for (const ch of decodificada) bytes.push(ch.charCodeAt(0) & 0xff);
  return bytes;
}

function hexParaBytes(hex) {
  const limpo = String(hex || '').replace(/\s+/g, '');
  const par = limpo.length % 2 ? limpo + '0' : limpo;
  const bytes = [];
  for (let i = 0; i < par.length; i += 2) bytes.push(parseInt(par.slice(i, i + 2), 16));
  return bytes;
}

// --- Legibilidade: fonte codificada sem mapa vira simbolo; simbolo
// nao e texto e nao pode ir pro resumo gastar token/inventar. ---
// Ligatura tipografica vira as letras dela (ﬁ -> fi): e o mesmo
// texto, nao letra inventada. Hifen suave e largura zero somem;
// NBSP vira espaco comum.
const LIGATURAS = { '\uFB00': 'ff', '\uFB01': 'fi', '\uFB02': 'fl', '\uFB03': 'ffi',
  '\uFB04': 'ffl', '\uFB05': 'st', '\uFB06': 'st' };
function normalizarTextoExtraido(texto) {
  return String(texto || '')
    .replace(/[\uFB00-\uFB06]/g, (c) => LIGATURAS[c] || c)
    .replace(/[\u00AD\u200B-\u200D\uFEFF]/g, '')
    .replace(/\u00A0/g, ' ');
}

function pontuarLegibilidade(texto) {
  const t = String(texto || '');
  let letras = 0, digitos = 0, espacos = 0, pontuacao = 0, simbolos = 0;
  for (const ch of t) {
    const c = ch.codePointAt(0);
    if (/[A-Za-zÀ-ÖØ-öø-ÿĀ-ſͰ-ϿЀ-ӿ]/.test(ch)) letras++;
    else if (c >= 0x30 && c <= 0x39) digitos++;
    else if (/\s/.test(ch)) espacos++;
    else if ('.,;:!?()[]{}"\'«»-–—/\\%@#&*+=<>|~^`$€£¥°§ªº_'.includes(ch)) pontuacao++;
    else simbolos++; // controle, PUA, FFFD, bloco de simbolos
  }
  const total = letras + digitos + espacos + pontuacao + simbolos;
  if (!total) return { score: 0, letras, simbolos, total };
  const razaoChars = (letras + digitos + espacos + pontuacao * 0.6) / total;
  const palavras = t.split(/[^A-Za-zÀ-ÖØ-öø-ÿĀ-ſͰ-ϿЀ-ӿ]+/).filter((w) => w.length >= 3);
  let score = razaoChars;
  if (palavras.length >= 3) {
    const comVogal = palavras.filter((w) => /[aeiouàáâãèéêìíîòóôõùúûäëïöüAEIOUÀÁÂÃÈÉÊÌÍÎÒÓÔÕÙÚÛÄËÏÖÜ]/.test(w)).length;
    score = razaoChars * 0.7 + (comVogal / palavras.length) * 0.3;
  }
  return { score, letras, simbolos, total };
}

function linhaLegivel(linha) {
  const l = String(linha || '').trim();
  if (!l) return false;
  const p = pontuarLegibilidade(l);
  if (l.length < 8) return p.simbolos <= p.letras + 1;
  return p.score >= 0.52 && p.simbolos <= Math.max(2, p.total * 0.3);
}

// Descarta linha ilegivel (simbolo de fonte codificada), mantem a
// legivel. Contagens sao de caracteres das linhas, sem conteudo.
function filtrarLinhasLegiveis(texto) {
  const mantidas = [];
  let legiveis = 0, ilegiveis = 0;
  const ehSimbolo = (ch) => {
    const c = ch.codePointAt(0);
    return c === 0xFFFD || (c >= 0xE000 && c <= 0xF8FF) || (c < 0x20 && ch !== '\t');
  };
  for (const linha of String(texto || '').split('\n')) {
    const l = linha.trim();
    if (!l) continue;
    if (linhaLegivel(l)) {
      // Simbolo solto no meio de linha boa sai (contado), a linha fica.
      const simbolos = [...l].filter(ehSimbolo).length;
      ilegiveis += simbolos;
      const limpa = [...l].filter((ch) => !ehSimbolo(ch)).join('').replace(/ {2,}/g, ' ').trim();
      if (limpa) { mantidas.push(limpa); legiveis += limpa.length; }
      continue;
    }
    // Linha mista (tabela/figura com fonte sem mapa ao lado de texto
    // bom): salva os trechos legiveis entre os simbolos, conta o resto.
    const trechos = l.split(/[\uFFFD\uE000-\uF8FF\x00-\x1F]+/)
      .map((t) => t.trim()).filter((t) => t.length >= 4 && linhaLegivel(t));
    if (trechos.length) {
      const salvo = trechos.join(' ');
      mantidas.push(salvo);
      legiveis += salvo.length;
      ilegiveis += Math.max(0, l.length - salvo.length);
    } else {
      ilegiveis += l.length;
    }
  }
  return { texto: mantidas.join('\n'), legiveis, ilegiveis };
}

// Nome de glifo (/Differences) -> Unicode. Cobre uniXXXX/uXXXX,
// ligaturas, pontuacao e letra+diacritico (aacute, ccedilla...).
const GLIFOS = {
  space: ' ', exclam: '!', quotedbl: '"', numbersign: '#', dollar: '$',
  percent: '%', ampersand: '&', quotesingle: "'", parenleft: '(',
  parenright: ')', asterisk: '*', plus: '+', comma: ',', hyphen: '-',
  period: '.', slash: '/', colon: ':', semicolon: ';', less: '<',
  equal: '=', greater: '>', question: '?', at: '@', bracketleft: '[',
  backslash: '\\', bracketright: ']', asciicircum: '^', underscore: '_',
  grave: '`', braceleft: '{', bar: '|', braceright: '}', asciitilde: '~',
  bullet: '•', ellipsis: '…', endash: '–', emdash: '—', quoteleft: '‘',
  quoteright: '’', quotedblleft: '“', quotedblright: '”', guilsinglleft: '‹',
  guilsinglright: '›', guillemotleft: '«', guillemotright: '»',
  Euro: '€', sterling: '£', yen: '¥', cent: '¢', currency: '¤',
  copyright: '©', registered: '®', trademark: '™', degree: '°',
  plusminus: '±', multiply: '×', divide: '÷', fraction: '⁄',
  dagger: '†', daggerdbl: '‡', perthousand: '‰', minute: '′', second: '″',
  fi: 'fi', fl: 'fl', ff: 'ff', ffi: 'ffi', ffl: 'ffl',
  ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', oslash: 'ø', Oslash: 'Ø',
  eth: 'ð', Eth: 'Ð', thorn: 'þ', Thorn: 'Þ', germandbls: 'ß',
  lslash: 'ł', Lslash: 'Ł', dcroat: 'đ', Dcroat: 'Đ', dotlessi: 'ı',
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5',
  six: '6', seven: '7', eight: '8', nine: '9',
  masculine: 'º', ordfeminine: 'ª', section: '§', paragraph: '¶',
  exclamdown: '¡', questiondown: '¿', brokenbar: '¦', dieresis: '¨',
  macron: '¯', acute: '´', cedilla: '¸', tilde: '˜', circumflex: 'ˆ',
  ring: '˚', breve: '˘', caron: 'ˇ', ogonek: '˛', dotaccent: '˙',
  hungarumlaut: '˝', Delta: 'Δ', Omega: 'Ω', pi: 'π', mu: 'µ',
  alpha: 'α', beta: 'β', gamma: 'γ', lambda: 'λ', sigma: 'σ'
};
const COMBINANTES = {
  acute: '\u0301', grave: '\u0300', circumflex: '\u0302', tilde: '\u0303', dieresis: '\u0308',
  cedilla: '\u0327', ring: '\u030A', macron: '\u0304', breve: '\u0306', caron: '\u030C',
  ogonek: '\u0328', dotaccent: '\u0307', hungarumlaut: '\u030B', slash: '\u0338'
};
function nomeGlifoParaUnicode(nome) {
  const n = String(nome || '').split('.')[0].replace(/_/g, '');
  if (!n) return '';
  if (GLIFOS[n] !== undefined) return GLIFOS[n];
  if (n.length === 1) return n;
  const uni = n.match(/^uni((?:[0-9A-Fa-f]{4})+)$/);
  if (uni) {
    let saida = '';
    for (let i = 0; i < uni[1].length; i += 4) saida += String.fromCharCode(parseInt(uni[1].slice(i, i + 4), 16));
    return saida;
  }
  const u = n.match(/^u([0-9A-Fa-f]{4,6})$/);
  if (u) return String.fromCodePoint(parseInt(u[1], 16));
  const m = n.match(/^([A-Za-z])(acute|grave|circumflex|tilde|dieresis|cedilla|ring|macron|breve|caron|ogonek|dotaccent|hungarumlaut|slash)$/);
  if (m) return (m[1] + COMBINANTES[m[2]]).normalize('NFC');
  return '';
}

// Destino de CMap: hex de 2+ bytes e UTF-16BE (ligatura <00660069>
// = "fi"); 1 byte e o proprio caractere.
function destinoCMap(hex) {
  const bytes = hexParaBytes(hex);
  if (bytes.length === 1) return String.fromCharCode(bytes[0]);
  if (bytes.length % 2 === 0) {
    let saida = '';
    for (let i = 0; i < bytes.length; i += 2) saida += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    return saida;
  }
  return Buffer.from(bytes).toString('latin1');
}

// Um ToUnicode CMap: bfchar, bfrange sequencial e bfrange em array,
// com tamanho(s) de codigo do codespace. Antes, tudo ia pra mapas
// globais e qualquer mapa era aplicado a qualquer fonte: com varias
// fontes subset, o mapa errado casava e virava simbolo.
function extrairCMap(textoStream) {
  const fonte = String(textoStream || '');
  if (!/begin(bf|cid)(char|range)/.test(fonte)) return null;
  const mapa = new Map();
  const tamanhos = new Set();
  for (const sec of fonte.matchAll(/begincodespacerange([\s\S]*?)endcodespacerange/g)) {
    for (const m of sec[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      tamanhos.add(Math.max(1, m[1].length / 2));
    }
  }
  for (const sec of fonte.matchAll(/begin(?:bf|cid)char([\s\S]*?)end(?:bf|cid)char/g)) {
    for (const m of sec[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      const tamanho = Math.max(1, m[1].length / 2);
      tamanhos.add(tamanho);
      const destino = destinoCMap(m[2]);
      // Destino NUL/FFFD e .notdef: nao e letra, fica sem mapa.
      if (destino && !/^[\u0000\uFFFD]+$/.test(destino)) {
        mapa.set(tamanho + ':' + parseInt(m[1], 16), destino);
      }
    }
  }
  for (const sec of fonte.matchAll(/begin(?:bf|cid)range([\s\S]*?)end(?:bf|cid)range/g)) {
    for (const m of sec[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(\[[\s\S]*?\]|<[0-9A-Fa-f]+>)/g)) {
      const tamanho = Math.max(1, m[1].length / 2);
      tamanhos.add(tamanho);
      const ini = parseInt(m[1], 16);
      const fim = parseInt(m[2], 16);
      if (fim < ini || fim - ini > 10000) continue;
      if (m[3].startsWith('[')) {
        const destinos = [...m[3].matchAll(/<([0-9A-Fa-f]+)>/g)];
        destinos.forEach((d, i) => {
          if (ini + i <= fim) mapa.set(tamanho + ':' + (ini + i), destinoCMap(d[1]));
        });
      } else {
        const baseHex = m[3].slice(1, -1);
        const base = parseInt(baseHex, 16);
        const largura = baseHex.length;
        for (let c = ini; c <= fim; c++) {
          mapa.set(tamanho + ':' + c, destinoCMap((base + (c - ini)).toString(16).padStart(largura, '0')));
        }
      }
    }
  }
  if (!mapa.size) return null;
  return { mapa, tamanhos: [...tamanhos].sort((a, b) => b - a) };
}

// Filtros de stream alem do Flate: ASCII85, ASCIIHex, RunLength e
// LZW, com predictor PNG/TIFF do DecodeParms. Sem isso, stream
// codificado em cadeia virava lixo e o texto sumia inteiro.
function decodificarAscii85(dados, limite = MAX_SAIDA_ETAPA_PDF) {
  const texto = dados.toString('latin1').replace(/^<~/, '').replace(/~>[\s\S]*$/, '');
  const saida = [];
  let grupo = [];
  const fechar = (n) => {
    if (saida.length + n > limite) throw erroTetoPdf();
    let valor = 0;
    for (let i = 0; i < 5; i++) valor = valor * 85 + (i < grupo.length ? grupo[i] : 84);
    const bytes = [(valor >>> 24) & 255, (valor >>> 16) & 255, (valor >>> 8) & 255, valor & 255];
    for (let i = 0; i < n; i++) saida.push(bytes[i]);
    grupo = [];
  };
  for (const ch of texto) {
    if (/\s/.test(ch)) continue;
    if (ch === 'z' && !grupo.length) {
      if (saida.length + 4 > limite) throw erroTetoPdf();
      saida.push(0, 0, 0, 0); continue;
    }
    const v = ch.charCodeAt(0) - 33;
    if (v < 0 || v > 84) continue;
    grupo.push(v);
    if (grupo.length === 5) fechar(4);
  }
  if (grupo.length > 1) fechar(grupo.length - 1);
  return Buffer.from(saida);
}
function decodificarAsciiHex(dados, limite = MAX_SAIDA_ETAPA_PDF) {
  // Contador durante a conversao: hex gigante nao vira array gigante
  // antes do teto ser conferido.
  const saida = [];
  let nibble = -1;
  for (let i = 0; i < dados.length; i++) {
    const ch = String.fromCharCode(dados[i]);
    if (ch === '>') break;
    if (!/[0-9A-Fa-f]/.test(ch)) continue;
    const valor = parseInt(ch, 16);
    if (nibble < 0) { nibble = valor; continue; }
    if (saida.length + 1 > limite) throw erroTetoPdf();
    saida.push((nibble << 4) | valor);
    nibble = -1;
  }
  if (nibble >= 0) {
    if (saida.length + 1 > limite) throw erroTetoPdf();
    saida.push(nibble << 4);
  }
  return Buffer.from(saida);
}
function decodificarRunLength(dados, limite = MAX_SAIDA_ETAPA_PDF) {
  const saida = [];
  for (let i = 0; i < dados.length;) {
    const n = dados[i++];
    if (n === 128) break;
    if (n < 128) {
      const quantos = Math.min(n + 1, dados.length - i);
      if (saida.length + quantos > limite) throw erroTetoPdf();
      for (let j = 0; j < quantos; j++) saida.push(dados[i++]);
    } else {
      const b = dados[i++];
      if (saida.length + (257 - n) > limite) throw erroTetoPdf();
      for (let j = 0; j < 257 - n; j++) saida.push(b);
    }
  }
  return Buffer.from(saida);
}
function decodificarLzw(dados, earlyChange = 1, limite = MAX_SAIDA_ETAPA_PDF) {
  const saida = [];
  let bitPos = 0;
  const lerCodigo = (largura) => {
    let valor = 0;
    for (let i = 0; i < largura; i++) {
      const byte = dados[Math.floor(bitPos / 8)];
      if (byte === undefined) return null;
      valor = (valor << 1) | ((byte >> (7 - (bitPos % 8))) & 1);
      bitPos++;
    }
    return valor;
  };
  let tabela, proximo, largura, anterior;
  const reiniciar = () => {
    tabela = [];
    for (let i = 0; i < 256; i++) tabela.push([i]);
    tabela.push(null, null); // 256 clear, 257 EOD
    proximo = 258; largura = 9; anterior = null;
  };
  reiniciar();
  while (true) {
    const codigo = lerCodigo(largura);
    if (codigo === null || codigo === 257) break;
    if (codigo === 256) { reiniciar(); continue; }
    let entrada;
    if (tabela[codigo]) entrada = tabela[codigo];
    else if (codigo === proximo && anterior) entrada = [...anterior, anterior[0]];
    else break;
    if (saida.length + entrada.length > limite) throw erroTetoPdf();
    saida.push(...entrada);
    if (anterior && proximo < 4096) {
      tabela[proximo++] = [...anterior, entrada[0]];
      const limite = earlyChange ? (1 << largura) - 1 : (1 << largura);
      if (proximo >= limite && largura < 12) largura++;
    }
    anterior = entrada;
  }
  return Buffer.from(saida);
}
function aplicarPredictor(dados, dic, limite = MAX_SAIDA_ETAPA_PDF) {
  const mPred = dic.match(/\/Predictor\s+(\d+)/);
  const predictor = mPred ? Number(mPred[1]) : 1;
  if (predictor <= 1) return dados;
  const numero = (nome, padrao) => {
    const m = dic.match(new RegExp('/' + nome + '\\s+(\\d+)'));
    return m ? Number(m[1]) : padrao;
  };
  const colunas = numero('Columns', 1);
  const cores = numero('Colors', 1);
  const bits = numero('BitsPerComponent', 8);
  const bytesLinha = Math.ceil(colunas * cores * bits / 8);
  const bpp = Math.max(1, Math.ceil(cores * bits / 8));
  // /Columns absurdo alocava a linha inteira sem dado nenhum atras:
  // linha maior que o teto (ou nao-finita) solta o stream.
  if (!Number.isFinite(bytesLinha) || bytesLinha > limite) throw erroTetoPdf();
  if (predictor === 2) { // TIFF: diferenca horizontal
    const saida = Buffer.from(dados);
    for (let i = 0; i + bytesLinha <= saida.length; i += bytesLinha) {
      for (let j = bpp; j < bytesLinha; j++) {
        saida[i + j] = (saida[i + j] + saida[i + j - bpp]) & 255;
      }
    }
    return saida;
  }
  // PNG: cada linha comeca com o tipo de filtro (0-4).
  const saida = [];
  let anterior = Buffer.alloc(bytesLinha);
  for (let i = 0; i + bytesLinha + 1 <= dados.length; i += bytesLinha + 1) {
    const filtro = dados[i];
    const linha = Buffer.from(dados.slice(i + 1, i + 1 + bytesLinha));
    for (let j = 0; j < bytesLinha; j++) {
      const esquerda = j >= bpp ? linha[j - bpp] : 0;
      const acima = anterior[j];
      const diag = j >= bpp ? anterior[j - bpp] : 0;
      let previsto = 0;
      if (filtro === 1) previsto = esquerda;
      else if (filtro === 2) previsto = acima;
      else if (filtro === 3) previsto = Math.floor((esquerda + acima) / 2);
      else if (filtro === 4) {
        const p = esquerda + acima - diag;
        const pa = Math.abs(p - esquerda), pb = Math.abs(p - acima), pc = Math.abs(p - diag);
        previsto = pa <= pb && pa <= pc ? esquerda : pb <= pc ? acima : diag;
      }
      linha[j] = (linha[j] + previsto) & 255;
    }
    saida.push(linha);
    anterior = linha;
  }
  return Buffer.concat(saida);
}
// Decodifica um stream com teto em toda etapa: cada filtro produz
// no maximo maxSaidaEtapa (e nunca mais que o resto do teto total
// da cadeia), a soma produzida na cadeia nao passa de
// maxTotalCadeia e o resultado retido nao passa de maxStreamTexto
// (ObjStm/FontFile: maxStreamEspecial). Estourou qualquer teto:
// devolve null e quem chama solta so esse stream, sem derrubar o
// documento. Erro de formato (nao teto) mantem o comportamento
// antigo de devolver o cru, se ele couber no teto de retencao.
function decodificarStreamPdf(dicionario, dados, opcoes) {
  const orcamentoDoc = opcoes && opcoes.limites ? opcoes : null;
  const limites = orcamentoDoc ? orcamentoDoc.limites : limitesPdf(opcoes);
  const dic = String(dicionario || '');
  const especial = /\/Type\s*\/ObjStm\b|\/FontFile/.test(dic);
  const limiteRetido = especial ? limites.maxStreamEspecial : limites.maxStreamTexto;
  const cruSeCouber = () => (dados.length <= limiteRetido ? dados : null);
  const filtros = [];
  const mArray = dic.match(/\/Filter\s*\[([^\]]*)\]/);
  const mNome = dic.match(/\/Filter\s*\/([A-Za-z0-9]+)/);
  if (mArray) for (const m of mArray[1].matchAll(/\/([A-Za-z0-9]+)/g)) filtros.push(m[1]);
  else if (mNome) filtros.push(mNome[1]);
  if (filtros.length > limites.maxFiltros) return null;
  let produzido = 0; // bytes produzidos somando todas as etapas
  const tetoEtapa = () => Math.min(
    limites.maxSaidaEtapa,
    limites.maxTotalCadeia - produzido,
    orcamentoDoc ? limites.maxTotalProduzido - orcamentoDoc.produzido : Infinity);
  const registrarEtapa = (saida) => {
    produzido += saida.length;
    if (orcamentoDoc) orcamentoDoc.produzido += saida.length;
    if (produzido > limites.maxTotalCadeia) throw erroTetoPdf();
    return saida;
  };
  // Etapa que estourou produziu ate o teto antes de abortar: conta
  // esse teto no documento, senao mil streams-bomba expandem um
  // teto cada sem nunca somar.
  const contarEstouro = (teto) => {
    if (orcamentoDoc && teto > 0) orcamentoDoc.produzido += teto;
  };
  const inflar = (entrada, teto) => {
    try {
      return zlib.inflateSync(entrada, { maxOutputLength: teto });
    } catch (erro) {
      // Teto nao tenta de novo em raw: e a mesma bomba expandindo
      // outra vez ate o teto.
      if (ehErroTetoPdf(erro)) throw erro;
      return zlib.inflateRawSync(entrada, { maxOutputLength: teto });
    }
  };
  if (!filtros.length) {
    // Sem /Filter declarado: tenta Flate como antes (PDF malformado).
    const teto = tetoEtapa();
    if (teto <= 0) return null;
    try {
      const saida = registrarEtapa(inflar(dados, teto));
      return saida.length <= limiteRetido ? saida : null;
    } catch (erro) {
      if (ehErroTetoPdf(erro)) { contarEstouro(teto); return null; }
      return cruSeCouber();
    }
  }
  let atual = dados;
  for (const filtro of filtros) {
    const teto = tetoEtapa();
    if (teto <= 0) return null;
    try {
      if (filtro === 'FlateDecode' || filtro === 'Fl') {
        atual = registrarEtapa(aplicarPredictor(inflar(atual, teto), dic, teto));
      } else if (filtro === 'ASCII85Decode' || filtro === 'A85') {
        atual = registrarEtapa(decodificarAscii85(atual, teto));
      } else if (filtro === 'ASCIIHexDecode' || filtro === 'AHx') {
        atual = registrarEtapa(decodificarAsciiHex(atual, teto));
      } else if (filtro === 'RunLengthDecode' || filtro === 'RL') {
        atual = registrarEtapa(decodificarRunLength(atual, teto));
      } else if (filtro === 'LZWDecode' || filtro === 'LZW') {
        const mEarly = dic.match(/\/EarlyChange\s+(\d+)/);
        atual = registrarEtapa(aplicarPredictor(
          decodificarLzw(atual, mEarly ? Number(mEarly[1]) : 1, teto), dic, teto));
      } else {
        // DCT/JBIG2/JPX/CCITT sao imagem: sem texto, segue cru, mas
        // contando na cadeia e sem passar do teto de retencao.
        if (atual.length > teto) return null;
        atual = registrarEtapa(atual);
      }
    } catch (erro) {
      if (ehErroTetoPdf(erro)) { contarEstouro(teto); return null; }
      return cruSeCouber();
    }
  }
  return atual.length <= limiteRetido ? atual : null;
}

// Objetos do PDF: numero -> { dicionario, stream decodificado }.
// /Length direto fatia o stream exato (binario pode conter
// "endstream"/"endobj"); objetos comprimidos em ObjStm (PDF
// moderno: dicionario de fonte/pagina mora la dentro) entram no
// mapa tambem, senao a fonte fica invisivel e o texto vira simbolo.
function extrairObjetosPdf(bruto, orcamento = orcamentoPdf()) {
  const objetos = new Map();
  const re = /(\d+)\s+\d+\s+obj\b/g;
  let m;
  while ((m = re.exec(bruto))) {
    const num = Number(m[1]);
    const inicioCorpo = re.lastIndex;
    const idxEnd = bruto.indexOf('endobj', inicioCorpo);
    if (idxEnd < 0) break;
    const corpo = bruto.slice(inicioCorpo, idxEnd);
    const idxStream = corpo.search(/\bstream\r?\n/);
    let dicionario = corpo;
    let stream = null;
    if (idxStream >= 0) {
      dicionario = corpo.slice(0, idxStream);
      const inicioDados = idxStream + corpo.slice(idxStream).match(/^\s*stream\r?\n/)[0].length;
      const mLen = dicionario.match(/\/Length\s+(\d+)(?!\s+\d+\s+R)/);
      let dadosTexto;
      if (mLen && inicioDados + Number(mLen[1]) <= corpo.length) {
        dadosTexto = corpo.slice(inicioDados, inicioDados + Number(mLen[1]));
      } else {
        const resto = corpo.slice(inicioDados);
        const fimStream = resto.lastIndexOf('endstream');
        dadosTexto = (fimStream >= 0 ? resto.slice(0, fimStream) : resto).replace(/\r?\n$/, '');
      }
      // Imagem (capa/ilustracao de livro grande) nao tem texto:
      // nao decodifica nem guarda -- era o que estourava a memoria
      // num PDF de 52MB cheio de imagem (print Lu 2026-12-27).
      const ehImagem = /\/Subtype\s*\/Image\b/.test(dicionario) ||
        /\/Filter\s*(\[[^\]]*)?\/(DCTDecode|JPXDecode|JBIG2Decode|CCITTFaxDecode)\b/.test(dicionario);
      if (!ehImagem) {
        const dados = Buffer.from(dadosTexto, 'latin1');
        const decodificado = decodificarStreamPdf(dicionario, dados, orcamento);
        // Teto por stream ja valeu na descompressao; aqui vale o
        // teto total retido: muitos streams medios tambem nao
        // seguram a hospedagem. Estourou, solta so esse stream.
        if (decodificado &&
            orcamento.retido + decodificado.length <= orcamento.limites.maxTotalStreams) {
          orcamento.retido += decodificado.length;
          stream = decodificado.toString('latin1');
        }
      }
    }
    objetos.set(num, { dicionario, stream });
    re.lastIndex = idxEnd + 6;
  }
  // Objetos comprimidos: cabecalho "num offset num offset..." e os
  // corpos em seguida (sem stream proprio).
  for (const obj of [...objetos.values()]) {
    if (!obj.stream || !/\/Type\s*\/ObjStm\b/.test(obj.dicionario)) continue;
    const mN = obj.dicionario.match(/\/N\s+(\d+)/);
    const mFirst = obj.dicionario.match(/\/First\s+(\d+)/);
    if (!mN || !mFirst) continue;
    const n = Number(mN[1]), first = Number(mFirst[1]);
    const cabecalho = obj.stream.slice(0, first).trim().split(/\s+/).map(Number);
    for (let i = 0; i < n && i * 2 + 1 < cabecalho.length; i++) {
      const numObj = cabecalho[i * 2];
      const ini = first + cabecalho[i * 2 + 1];
      const fim = i + 1 < n && cabecalho[i * 2 + 3] !== undefined
        ? first + cabecalho[i * 2 + 3] : obj.stream.length;
      if (!objetos.has(numObj)) {
        objetos.set(numObj, { dicionario: obj.stream.slice(ini, fim), stream: null });
      }
    }
  }
  return objetos;
}

function extrairDiferencas(textoDicionario) {
  const m = String(textoDicionario || '').match(/\/Differences\s*\[([\s\S]*?)\]/);
  if (!m) return null;
  const mapa = new Map();
  let codigo = null;
  for (const tok of m[1].matchAll(/(\d+)|\/([^\s\/\[\]<>]+)/g)) {
    if (tok[1] !== undefined) codigo = Number(tok[1]);
    else if (codigo !== null) {
      const nome = tok[2].replace(/#([0-9A-Fa-f]{2})/g,
        (_, h) => String.fromCharCode(parseInt(h, 16)));
      const unicode = nomeGlifoParaUnicode(nome);
      if (unicode) mapa.set(codigo, unicode);
      codigo++;
    }
  }
  return mapa.size ? mapa : null;
}

// cmap da TrueType embutida (FontFile2): GID -> Unicode. Fonte
// Type0 subset sem ToUnicode ainda tem o mapa dentro da fonte;
// CID vira GID por /CIDToGIDMap (Identity ou stream), GID vira
// letra pela cmap. Deterministico, sem adivinhar.
function cmapTrueType(dados) {
  if (!dados || dados.length < 12) return null;
  const u16 = (o) => dados.readUInt16BE(o);
  const u32 = (o) => dados.readUInt32BE(o);
  let cmapOff = -1;
  const numTabelas = u16(4);
  for (let i = 0; i < numTabelas; i++) {
    const off = 12 + i * 16;
    if (off + 16 > dados.length) break;
    if (dados.toString('latin1', off, off + 4) === 'cmap') cmapOff = u32(off + 8);
  }
  if (cmapOff < 0 || cmapOff + 4 > dados.length) return null;
  const subTabelas = [];
  const nSub = u16(cmapOff + 2);
  for (let i = 0; i < nSub; i++) {
    const off = cmapOff + 4 + i * 8;
    if (off + 8 > dados.length) break;
    const plataforma = u16(off), codificacao = u16(off + 2);
    const subOff = cmapOff + u32(off + 4);
    if (subOff + 2 > dados.length) continue;
    const formato = u16(subOff);
    if (formato !== 4 && formato !== 12) continue;
    // Unicode (0,*) e Windows BMP/full (3,1 / 3,10) valem; Mac (1,*) nao.
    const prioridade = plataforma === 0 ? 0 : (plataforma === 3 && codificacao === 10) ? 1
      : (plataforma === 3 && codificacao === 1) ? 2 : 9;
    if (prioridade < 9) subTabelas.push({ subOff, formato, prioridade });
  }
  subTabelas.sort((a, b) => a.prioridade - b.prioridade);
  for (const { subOff, formato } of subTabelas) {
    const gidParaUnicode = new Map();
    const registrar = (gid, unicode) => {
      if (!gid || unicode < 0x20 || (unicode >= 0xE000 && unicode <= 0xF8FF)) return;
      const atual = gidParaUnicode.get(gid);
      // Empate: prefere ASCII/latim basico a simbolo exotico.
      if (atual === undefined || (unicode < 0x250 && atual >= 0x250)) {
        gidParaUnicode.set(gid, unicode);
      }
    };
    try {
      if (formato === 12) {
        const nGrupos = u32(subOff + 12);
        for (let i = 0; i < nGrupos; i++) {
          const off = subOff + 16 + i * 12;
          if (off + 12 > dados.length) break;
          const ini = u32(off), fim = u32(off + 4), gidIni = u32(off + 8);
          if (fim - ini > 100000) continue;
          for (let u = ini; u <= fim; u++) registrar(gidIni + (u - ini), u);
        }
      } else {
        const segCount = u16(subOff + 6) / 2;
        const fimOff = subOff + 14;
        const iniOff = fimOff + 2 * segCount + 2;
        const deltaOff = iniOff + 2 * segCount;
        const rangeOff = deltaOff + 2 * segCount;
        for (let i = 0; i < segCount; i++) {
          const fim = u16(fimOff + 2 * i);
          const ini = u16(iniOff + 2 * i);
          const delta = dados.readInt16BE(deltaOff + 2 * i);
          const range = u16(rangeOff + 2 * i);
          if (ini === 0xFFFF && fim === 0xFFFF) continue;
          for (let u = ini; u <= fim; u++) {
            let gid;
            if (range === 0) gid = (u + delta) & 0xFFFF;
            else {
              const pos = rangeOff + 2 * i + range + 2 * (u - ini);
              if (pos + 2 > dados.length) continue;
              gid = u16(pos);
              if (gid) gid = (gid + delta) & 0xFFFF;
            }
            registrar(gid, u);
          }
        }
      }
    } catch { continue; }
    if (gidParaUnicode.size) return gidParaUnicode;
  }
  return null;
}

// Mapa CID -> Unicode pela fonte embutida do descendente Type0.
function mapaDaFonteEmbutida(dic, objetos) {
  const refDesc = dic.match(/\/DescendantFonts\s*\[\s*(\d+)\s+\d+\s+R/);
  const descendente = refDesc ? objetos.get(Number(refDesc[1])) : null;
  const dicDesc = descendente ? descendente.dicionario : dic;
  const refDescritor = dicDesc.match(/\/FontDescriptor\s+(\d+)\s+\d+\s+R/) ||
    dic.match(/\/FontDescriptor\s+(\d+)\s+\d+\s+R/);
  const descritor = refDescritor ? objetos.get(Number(refDescritor[1])) : null;
  if (!descritor) return null;
  const refArquivo = descritor.dicionario.match(/\/FontFile2\s+(\d+)\s+\d+\s+R/);
  const arquivo = refArquivo ? objetos.get(Number(refArquivo[1])) : null;
  if (!arquivo || !arquivo.stream) return null;
  const gidParaUnicode = cmapTrueType(Buffer.from(arquivo.stream, 'latin1'));
  if (!gidParaUnicode) return null;
  const mapa = new Map();
  const refCidGid = dicDesc.match(/\/CIDToGIDMap\s+(\d+)\s+\d+\s+R/);
  const streamCidGid = refCidGid ? objetos.get(Number(refCidGid[1])) : null;
  if (streamCidGid && streamCidGid.stream) {
    const bytes = Buffer.from(streamCidGid.stream, 'latin1');
    for (let cid = 0; cid * 2 + 1 < bytes.length; cid++) {
      const gid = bytes.readUInt16BE(cid * 2);
      const unicode = gidParaUnicode.get(gid);
      if (unicode !== undefined) mapa.set('2:' + cid, String.fromCodePoint(unicode));
    }
  } else {
    // Identity (ou ausente em Type0): CID = GID.
    for (const [gid, unicode] of gidParaUnicode) {
      mapa.set('2:' + gid, String.fromCodePoint(unicode));
    }
  }
  return mapa.size ? mapa : null;
}

// Decodificador por fonte: ToUnicode da propria fonte, senao
// /Differences, senao WinAnsi (simples) ou pares CID (Type0).
// Nome do recurso (/F1) -> fontes candidatas (pagina pode reusar o
// mesmo nome pra outra fonte; desempate e por legibilidade).
function decodificadoresDeFontes(bruto, objetos) {
  const porObjeto = new Map();
  const decodificadorDoObjeto = (num, profundidade = 0) => {
    if (porObjeto.has(num)) return porObjeto.get(num);
    const obj = objetos.get(num);
    if (!obj || profundidade > 3) return null;
    const dic = obj.dicionario;
    const baseFont = (dic.match(/\/BaseFont\s*\/([^\s\/<>()\[\]]+)/) || [])[1] || '';
    const dec = {
      mapa: null, tamanhos: [1], diferencas: null,
      macRoman: /\/Encoding\s*\/MacRomanEncoding\b/.test(dic) ||
        /\/BaseEncoding\s*\/MacRomanEncoding\b/.test(dic),
      simbolica: /(^|\+)Symbol\b/.test(baseFont),
      tipo0: /\/Subtype\s*\/(Type0|CIDFontType0|CIDFontType2)\b/.test(dic) ||
        /\/Encoding\s*\/Identity-[HV]\b/.test(dic)
    };
    porObjeto.set(num, dec);
    const refToUnicode = dic.match(/\/ToUnicode\s+(\d+)\s+\d+\s+R/);
    if (refToUnicode) {
      const alvo = objetos.get(Number(refToUnicode[1]));
      const cmap = alvo && alvo.stream ? extrairCMap(alvo.stream) : null;
      if (cmap) { dec.mapa = cmap.mapa; dec.tamanhos = cmap.tamanhos; }
    }
    if (!dec.mapa) {
      const refDescendente = dic.match(/\/DescendantFonts\s*\[\s*(\d+)\s+\d+\s+R/);
      if (refDescendente) {
        const filho = decodificadorDoObjeto(Number(refDescendente[1]), profundidade + 1);
        if (filho && filho.mapa) { dec.mapa = filho.mapa; dec.tamanhos = filho.tamanhos; }
        if (filho && filho.tipo0) dec.tipo0 = true;
      }
    }
    if (!dec.mapa && dec.tipo0) {
      const embutido = mapaDaFonteEmbutida(dic, objetos);
      if (embutido) { dec.mapa = embutido; dec.tamanhos = [2]; }
    }
    dec.diferencas = extrairDiferencas(dic);
    if (!dec.diferencas) {
      const refEncoding = dic.match(/\/Encoding\s+(\d+)\s+\d+\s+R/);
      const alvo = refEncoding ? objetos.get(Number(refEncoding[1])) : null;
      if (alvo) {
        dec.diferencas = extrairDiferencas(alvo.dicionario);
        if (/\/BaseEncoding\s*\/MacRomanEncoding\b/.test(alvo.dicionario)) dec.macRoman = true;
      }
    }
    return dec;
  };

  const todos = [];
  for (const [num, obj] of objetos) {
    if (/\/BaseFont\b|\/Subtype\s*\/(Type0|Type1|MMType1|TrueType|CIDFontType0|CIDFontType2)\b/.test(obj.dicionario)) {
      const dec = decodificadorDoObjeto(num);
      if (dec && !todos.includes(dec)) todos.push(dec);
    }
  }
  const porNome = new Map();
  for (const bloco of bruto.matchAll(/\/Font\s*<<([\s\S]*?)>>/g)) {
    for (const m of bloco[1].matchAll(/\/([A-Za-z0-9_+\-.]+)\s+(\d+)\s+\d+\s+R/g)) {
      const dec = decodificadorDoObjeto(Number(m[2]));
      if (!dec) continue;
      if (!porNome.has(m[1])) porNome.set(m[1], []);
      if (!porNome.get(m[1]).includes(dec)) porNome.get(m[1]).push(dec);
      if (!todos.includes(dec)) todos.push(dec);
    }
  }
  return { porNome, todos };
}

function decodificarComFonte(bytes, dec) {
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return bytesPdfParaTexto(bytes);
  if (!dec) return bytesWinAnsiParaTexto(bytes);
  if (dec.mapa) {
    let saida = '';
    for (let i = 0; i < bytes.length;) {
      let casou = false;
      for (const tamanho of dec.tamanhos) {
        if (i + tamanho > bytes.length) continue;
        let codigo = 0;
        for (let j = 0; j < tamanho; j++) codigo = (codigo << 8) | bytes[i + j];
        const chave = tamanho + ':' + codigo;
        if (dec.mapa.has(chave)) { saida += dec.mapa.get(chave); i += tamanho; casou = true; break; }
      }
      if (!casou) { saida += '\uFFFD'; i += dec.tamanhos[0] === 2 && i + 1 < bytes.length ? 2 : 1; }
    }
    return saida;
  }
  if (dec.diferencas) {
    let saida = '';
    for (const b of bytes) {
      saida += dec.diferencas.get(b) ||
        (dec.macRoman ? bytesMacRomanParaTexto([b]) : bytesWinAnsiParaTexto([b]));
    }
    return saida;
  }
  if (dec.simbolica) {
    let saida = '';
    for (const b of bytes) {
      const ch = String.fromCharCode(b);
      saida += SIMBOLOS_SYMBOL[ch] || bytesWinAnsiParaTexto([b]);
    }
    return saida;
  }
  if (dec.macRoman) return bytesMacRomanParaTexto(bytes);
  if (dec.tipo0) {
    // CID sem ToUnicode: par com byte alto zero ainda e o caractere;
    // o resto nao tem como saber -> simbolo, que a legibilidade corta.
    let saida = '';
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      saida += bytes[i] === 0 ? bytesWinAnsiParaTexto([bytes[i + 1]]) : '\uFFFD';
    }
    if (bytes.length % 2) saida += '\uFFFD';
    return saida;
  }
  return bytesWinAnsiParaTexto(bytes);
}

// Bytes -> texto pela fonte ativa; sem fonte conhecida, o decodifi-
// cador que produzir texto legivel vence (empate fica no WinAnsi).
// Fonte conhecida mas ilegivel e outra muito melhor: recurso reusado
// entre paginas, vale a legivel.
function decodificarBytesPdf(bytes, candidatas, todos) {
  const avaliar = (lista) => {
    let melhor = null;
    for (const dec of lista) {
      const texto = decodificarComFonte(bytes, dec);
      const score = pontuarLegibilidade(texto).score;
      if (!melhor || score > melhor.score + 0.02) melhor = { texto, score };
    }
    return melhor;
  };
  if (candidatas && candidatas.length) {
    const melhor = avaliar(candidatas);
    if (melhor.score >= 0.35 || !todos.length) return normalizarTextoExtraido(melhor.texto);
    const alternativa = avaliar([null, ...todos]);
    return normalizarTextoExtraido(
      alternativa.score > melhor.score + 0.25 ? alternativa.texto : melhor.texto);
  }
  return normalizarTextoExtraido(avaliar([null, ...todos]).texto);
}

// /ActualText de Properties (recurso da pagina): nome -> texto de
// substituicao declarado pelo proprio PDF.
function propriedadesActualText(bruto) {
  const mapa = new Map();
  const re = /\/ActualText\s*(\((?:\\.|[^\\()])*\)|<([0-9A-Fa-f\s]+)>)/g;
  let m;
  while ((m = re.exec(bruto))) {
    // Nome do recurso e o /Nome<< imediatamente antes do dict.
    const antes = bruto.slice(Math.max(0, m.index - 80), m.index);
    const nomes = [...antes.matchAll(/\/([A-Za-z0-9_+\-.]+)\s*<</g)];
    if (!nomes.length) continue;
    const nome = nomes[nomes.length - 1][1];
    const texto = m[2] !== undefined
      ? bytesPdfParaTexto(hexParaBytes(m[2]))
      : bytesPdfParaTexto(stringLiteralParaBytes(m[1].slice(1, -1)));
    if (texto && !mapa.has(nome)) mapa.set(nome, texto);
  }
  return mapa;
}

function textoDoStreamConteudo(conteudo, fontes) {
  if (!/\b(BT|Tj|TJ)\b/.test(conteudo)) return '';
  const porNome = (fontes && fontes.porNome) || new Map();
  const todos = (fontes && fontes.todos) || [];
  const actualText = (fontes && fontes.actualText) || new Map();
  let fonteAtual = null; // nome do recurso ativo via /F1 12 Tf
  const decodificar = (bytes) => decodificarBytesPdf(
    bytes, fonteAtual ? porNome.get(fonteAtual) : null, todos);
  let saida = '';
  // Conteudo marcado: /Artifact (cabecalho/rodape/pagina) nao e
  // texto do documento; /ActualText e o texto que o PDF declara no
  // lugar dos glifos (ligatura/quebra) — emite ele e pula o miolo.
  const pilhaMarcada = [];
  const suprimindo = () => pilhaMarcada.length && pilhaMarcada[pilhaMarcada.length - 1];
  let ultimoY = null;
  let ultimoBytes = null;
  const re = /\/([A-Za-z0-9_+\-.]+)\s+(<<[\s\S]*?>>|\/[A-Za-z0-9_+\-.]+)?\s*(BDC|BMC)\b|\bEMC\b|\/([A-Za-z0-9_+\-.]+)\s+-?[\d.]+\s+Tf|(-?[\d.]+)\s+(-?[\d.]+)\s+(Td|TD)\b|(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+Tm\b|\((?:\\.|[^\\()])*\)|<([0-9A-Fa-f\s]+)>|\b(Tj|'|"|ET)\b|(T\*)/g;
  const processarTrecho = (trecho) => {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(trecho))) {
      const tok = m[0];
      if (m[3]) { // BDC/BMC
        const tag = m[1];
        const props = m[2] || '';
        let textoSubstituto = '';
        const mActual = props.match(/\/ActualText\s*(\((?:\\.|[^\\()])*\)|<([0-9A-Fa-f\s]+)>)/);
        if (mActual) {
          textoSubstituto = mActual[2] !== undefined
            ? bytesPdfParaTexto(hexParaBytes(mActual[2]))
            : bytesPdfParaTexto(stringLiteralParaBytes(mActual[1].slice(1, -1)));
        } else if (props.startsWith('/') && actualText.has(props.slice(1))) {
          textoSubstituto = actualText.get(props.slice(1));
        }
        if (textoSubstituto && !suprimindo()) {
          saida += normalizarTextoExtraido(textoSubstituto);
        }
        pilhaMarcada.push(Boolean(suprimindo() || tag === 'Artifact' || textoSubstituto));
      } else if (tok === 'EMC') {
        pilhaMarcada.pop();
      } else if (m[4]) {
        fonteAtual = m[4];
      } else if (m[7]) { // Td/TD: deslocamento pequeno na linha = espaco
        const tx = Number(m[5]), ty = Number(m[6]);
        if (!suprimindo()) saida += Math.abs(ty) > 2 ? '\n' : (tx !== 0 ? ' ' : '');
      } else if (m[8] !== undefined) { // Tm: mudou o y, mudou a linha
        const y = Number(m[13]);
        if (!suprimindo() && ultimoY !== null) {
          saida += Math.abs(y - ultimoY) > 2 ? '\n' : ' ';
        }
        ultimoY = y;
      } else if (tok.startsWith('(')) {
        ultimoBytes = stringLiteralParaBytes(tok.slice(1, -1));
      } else if (tok.startsWith('<')) {
        ultimoBytes = hexParaBytes(m[14]);
      } else if (tok === 'Tj' || tok === "'" || tok === '"') {
        if (ultimoBytes && !suprimindo()) saida += decodificar(ultimoBytes);
        if (tok !== 'Tj' && !suprimindo()) saida += '\n';
        ultimoBytes = null;
      } else if ((tok === 'T*' || tok === 'ET') && !suprimindo()) {
        saida += '\n';
        if (tok === 'ET') ultimoY = null;
      }
    }
  };
  // Arrays TJ: [...] TJ com numeros de kerning. Negativo grande
  // afasta as letras = espaco entre palavras; ajuste pequeno e
  // kerning/tracking dentro da palavra, nao quebra.
  const reArray = /\[([\s\S]*?)\]\s*TJ/g;
  const arrays = [];
  let ma;
  while ((ma = reArray.exec(conteudo))) arrays.push({ inicio: ma.index, fim: reArray.lastIndex, corpo: ma[1] });
  let cursor = 0;
  for (const arr of arrays) {
    processarTrecho(conteudo.slice(cursor, arr.inicio));
    if (!suprimindo()) {
      const reItem = /\((?:\\.|[^\\()])*\)|<([0-9A-Fa-f\s]+)>|(-?\d+(?:\.\d+)?)/g;
      let mi;
      while ((mi = reItem.exec(arr.corpo))) {
        const tok = mi[0];
        if (tok.startsWith('(')) saida += decodificar(stringLiteralParaBytes(tok.slice(1, -1)));
        else if (tok.startsWith('<')) saida += decodificar(hexParaBytes(mi[1]));
        else if (Number(tok) <= -180) saida += ' ';
      }
    }
    cursor = arr.fim;
  }
  processarTrecho(conteudo.slice(cursor));
  return saida;
}

// Paginas reais pela arvore /Pages -> /Kids -> /Page, na ordem do
// documento, cada uma com seu /Contents. E o que permite agrupar
// pagina inteira por audio sem cortar no meio (modelo da Lu).
function extrairPaginasPdf(objetos, fontes) {
  const refsDe = (dic, nome) => {
    const m = String(dic || '').match(new RegExp('/' + nome + '\\s*(\\[[^\\]]*\\]|\\d+\\s+\\d+\\s+R)'));
    if (!m) return [];
    return [...m[1].matchAll(/(\d+)\s+\d+\s+R/g)].map((r) => Number(r[1]));
  };
  let raiz = null;
  for (const obj of objetos.values()) {
    if (/\/Type\s*\/Catalog\b/.test(obj.dicionario)) {
      raiz = refsDe(obj.dicionario, 'Pages')[0] || null;
      if (raiz) break;
    }
  }
  const folhas = [];
  const visitar = (num, profundidade) => {
    if (profundidade > 12 || folhas.length > 5000) return;
    const obj = objetos.get(num);
    if (!obj) return;
    const kids = refsDe(obj.dicionario, 'Kids');
    if (kids.length && !/\/Type\s*\/Page(?![a-zA-Z])/.test(obj.dicionario)) {
      for (const kid of kids) visitar(kid, profundidade + 1);
    } else {
      folhas.push(num);
    }
  };
  if (raiz) visitar(raiz, 0);
  if (!folhas.length) {
    for (const [num, obj] of objetos) {
      if (/\/Type\s*\/Page(?![a-zA-Z])/.test(obj.dicionario)) folhas.push(num);
    }
  }
  const paginas = [];
  let legiveis = 0, ilegiveis = 0;
  folhas.forEach((num, i) => {
    const obj = objetos.get(num);
    const textos = [];
    for (const ref of refsDe(obj.dicionario, 'Contents')) {
      const conteudo = objetos.get(ref);
      if (conteudo && conteudo.stream) textos.push(textoDoStreamConteudo(conteudo.stream, fontes));
    }
    const filtrado = filtrarLinhasLegiveis(textos.join('\n'));
    legiveis += filtrado.legiveis;
    ilegiveis += filtrado.ilegiveis;
    paginas.push({ numero: i + 1, texto: filtrado.texto.trim() });
  });
  return { paginas, legiveis, ilegiveis };
}

// Extracao com metricas de legibilidade (sem conteudo no log):
// paginas, chars legiveis/ilegiveis e modo. Linha de simbolo de
// fonte codificada e descartada; so texto legivel segue pro resumo.
function extrairPdfDetalhado(buffer, limite = LIMITE_TEXTO_PDF, opcoes) {
  // limite tambem aceita o objeto de opcoes (tetos injetaveis).
  if (limite && typeof limite === 'object') { opcoes = limite; limite = LIMITE_TEXTO_PDF; }
  const vazio = { texto: '', paginas: 0, paginasTexto: [], paginasReais: false, charsLegiveis: 0, charsIlegiveis: 0, modo: 'sem-texto' };
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (buf.slice(0, 5).toString('latin1') !== '%PDF-') return vazio;
  const bruto = buf.toString('latin1');
  const orcamento = orcamentoPdf(opcoes);
  const objetos = extrairObjetosPdf(bruto, orcamento);
  const fontes = { ...decodificadoresDeFontes(bruto, objetos), actualText: propriedadesActualText(bruto) };
  const streams = [];
  for (const obj of objetos.values()) if (obj.stream) streams.push(obj.stream);
  if (!streams.length) {
    // PDF sem objetos legiveis: streams crus pelo caminho antigo.
    const reStream = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
    let m;
    while ((m = reStream.exec(bruto))) {
      const decodificado = decodificarStreamPdf('', Buffer.from(m[1], 'latin1'), orcamento);
      if (decodificado &&
          orcamento.retido + decodificado.length <= orcamento.limites.maxTotalStreams) {
        orcamento.retido += decodificado.length;
        streams.push(decodificado.toString('latin1'));
      }
    }
  }
  // Paginas reais primeiro: livro grande nao varre todos os
  // streams duas vezes (memoria/tempo na hospedagem).
  const porPaginaCedo = extrairPaginasPdf(objetos, fontes);
  if (porPaginaCedo.paginas.length && porPaginaCedo.legiveis >= 180) {
    const partesCedo = porPaginaCedo.paginas.map((pg) => pg.texto).filter(Boolean);
    const textoCedo = partesCedo.join('\n')
      .replace(/([a-zà-ÿ])-[ \t]*\n[ \t]*([a-zà-ÿ])/g, '$1$2')
      .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim().slice(0, limite);
    return {
      texto: textoCedo, paginas: porPaginaCedo.paginas.length,
      paginasTexto: porPaginaCedo.paginas, paginasReais: true,
      charsLegiveis: porPaginaCedo.legiveis,
      charsIlegiveis: porPaginaCedo.ilegiveis,
      modo: porPaginaCedo.ilegiveis === 0 ? 'legivel' : 'parcial'
    };
  }
  const partes = [];
  let charsLegiveis = 0, charsIlegiveis = 0, streamsTexto = 0;
  for (const stream of streams) {
    const texto = textoDoStreamConteudo(stream, fontes);
    if (!texto.trim()) continue;
    streamsTexto++;
    const filtrado = filtrarLinhasLegiveis(texto);
    charsLegiveis += filtrado.legiveis;
    charsIlegiveis += filtrado.ilegiveis;
    if (filtrado.texto.trim()) partes.push(filtrado.texto);
  }
  if (!streamsTexto) {
    // PDF sem stream comprimido: operadores podem estar no corpo cru.
    const texto = textoDoStreamConteudo(bruto, fontes);
    if (texto.trim()) {
      streamsTexto = 1;
      const filtrado = filtrarLinhasLegiveis(texto);
      charsLegiveis += filtrado.legiveis;
      charsIlegiveis += filtrado.ilegiveis;
      if (filtrado.texto.trim()) partes.push(filtrado.texto);
    }
  }
  const paginasContadas = (bruto.match(/\/Type\s*\/Page(?![a-zA-Z])/g) || []).length;
  // Paginas reais vencem a varredura de streams quando cobrem o
  // texto (a varredura mistura XObject/anotacao e perde a ordem).
  const porPagina = extrairPaginasPdf(objetos, fontes);
  const paginasReais = porPagina.paginas.length > 0 &&
    porPagina.legiveis >= Math.max(180, charsLegiveis * 0.6);
  if (paginasReais) {
    partes.length = 0;
    for (const pagina of porPagina.paginas) if (pagina.texto) partes.push(pagina.texto);
    charsLegiveis = porPagina.legiveis;
    charsIlegiveis = porPagina.ilegiveis;
  }
  const texto = partes.join('\n')
    // Palavra hifenizada na quebra de linha volta a ser uma so.
    .replace(/([a-zà-ÿ])-[ \t]*\n[ \t]*([a-zà-ÿ])/g, '$1$2')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim()
    .slice(0, limite);
  const modo = !charsLegiveis && !charsIlegiveis ? 'sem-texto'
    : charsIlegiveis === 0 ? 'legivel'
    : charsLegiveis >= 180 ? 'parcial' : 'ilegivel';
  return {
    texto,
    paginas: paginasReais ? porPagina.paginas.length : (paginasContadas || streamsTexto),
    paginasTexto: paginasReais ? porPagina.paginas : [],
    paginasReais,
    charsLegiveis, charsIlegiveis, modo
  };
}

function extrairTextoPdf(buffer, limite = LIMITE_TEXTO_PDF, opcoes) {
  return extrairPdfDetalhado(buffer, limite, opcoes).texto;
}

// Outline (marcadores) do PDF: /Title dos itens de sumario. O /Title
// solto dos metadados nao basta: so vale com 3+ titulos distintos.
function extrairOutlinePdf(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (buf.slice(0, 5).toString('latin1') !== '%PDF-') return [];
  const bruto = buf.toString('latin1');
  const titulos = [];
  const vistos = new Set();
  const re = /\/Title\s*(\((?:\\.|[^\\()])*\)|<([0-9A-Fa-f\s]+)>)/g;
  let m;
  while ((m = re.exec(bruto))) {
    const titulo = (m[2] ? bytesPdfParaTexto(hexParaBytes(m[2])) : bytesPdfParaTexto(stringLiteralParaBytes(m[1].slice(1, -1))))
      .replace(/\s+/g, ' ').trim();
    const chave = titulo.toLowerCase();
    if (titulo.length < 3 || titulo.length > 160 || vistos.has(chave)) continue;
    if (!linhaLegivel(titulo)) continue;
    vistos.add(chave);
    titulos.push(titulo);
    if (titulos.length >= 120) break;
  }
  return titulos.length >= 3 ? titulos : [];
}

module.exports = {
  LIMITE_TEXTO_PDF,
  MAX_SAIDA_ETAPA_PDF,
  MAX_STREAM_TEXTO_PDF,
  MAX_STREAM_ESPECIAL_PDF,
  MAX_TOTAL_CADEIA_PDF,
  MAX_TOTAL_STREAMS_PDF,
  MAX_TOTAL_PRODUZIDO_PDF,
  MAX_FILTROS_PDF,
  decodificarStreamPdf,
  extrairTextoPdf,
  extrairPdfDetalhado,
  pontuarLegibilidade,
  extrairOutlinePdf
};
