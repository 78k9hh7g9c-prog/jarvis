// servicos/leitura-link.js
// Leitura de link em todos os modos textuais: HTML/artigo, texto puro
// e PDF (extracao propria, sem dependencia). Redirect/encurtado segue
// revalidando cada salto contra SSRF (url-segura). Falha, login e
// paywall voltam como motivo honesto, nunca texto inventado.

const http = require('http');
const https = require('https');
const zlib = require('zlib');
const { validarUrlPublica, criarLookupFixo } = require('./url-segura');

const LIMITE_BYTES = 20 * 1024 * 1024; // Teto do download (PDF de TCC cabe; gigante nao trava)
const LIMITE_TEXTO = 60000;
const LIMITE_TEXTO_PDF = 400000; // Extracao interna p/ achar sumario/titulos; amostra do resumo tem teto proprio
const TIMEOUT_PADRAO_MS = 120000; // Download: ate 2 min (pedido da Bun)
const TIMEOUT_CONEXAO_MS = 20000; // Conectar+esperar headers: servidor morto nao segura 2 min

function htmlParaTexto(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|section|article|h1|h2|h3|h4|h5|li|tr|br|blockquote)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (m, n) => {
      const c = Number(n);
      return c > 31 && c < 0x110000 ? String.fromCodePoint(c) : ' ';
    })
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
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
function pontuarLegibilidade(texto) {
  const t = String(texto || '');
  let letras = 0, digitos = 0, espacos = 0, pontuacao = 0, simbolos = 0;
  for (const ch of t) {
    const c = ch.codePointAt(0);
    if (/[A-Za-zÀ-ÖØ-öø-ÿĀ-ſ]/.test(ch)) letras++;
    else if (c >= 0x30 && c <= 0x39) digitos++;
    else if (/\s/.test(ch)) espacos++;
    else if ('.,;:!?()[]{}"\'«»-–—/\\%@#&*+=<>|~^`$€£¥°§ªº_'.includes(ch)) pontuacao++;
    else simbolos++; // controle, PUA, FFFD, bloco de simbolos
  }
  const total = letras + digitos + espacos + pontuacao + simbolos;
  if (!total) return { score: 0, letras, simbolos, total };
  const razaoChars = (letras + digitos + espacos + pontuacao * 0.6) / total;
  const palavras = t.split(/[^A-Za-zÀ-ÖØ-öø-ÿĀ-ſ]+/).filter((w) => w.length >= 3);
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
  for (const linha of String(texto || '').split('\n')) {
    const l = linha.trim();
    if (!l) continue;
    if (linhaLegivel(l)) { mantidas.push(linha); legiveis += l.length; }
    else ilegiveis += l.length;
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
  const n = String(nome || '').replace(/_/g, '');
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
  if (!fonte.includes('beginbf')) return null;
  const mapa = new Map();
  const tamanhos = new Set();
  for (const sec of fonte.matchAll(/begincodespacerange([\s\S]*?)endcodespacerange/g)) {
    for (const m of sec[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      tamanhos.add(Math.max(1, m[1].length / 2));
    }
  }
  for (const sec of fonte.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of sec[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      tamanhos.add(Math.max(1, m[1].length / 2));
      const destino = destinoCMap(m[2]);
      if (destino) mapa.set(parseInt(m[1], 16), destino);
    }
  }
  for (const sec of fonte.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of sec[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(\[[\s\S]*?\]|<[0-9A-Fa-f]+>)/g)) {
      tamanhos.add(Math.max(1, m[1].length / 2));
      const ini = parseInt(m[1], 16);
      const fim = parseInt(m[2], 16);
      if (fim < ini || fim - ini > 10000) continue;
      if (m[3].startsWith('[')) {
        const destinos = [...m[3].matchAll(/<([0-9A-Fa-f]+)>/g)];
        destinos.forEach((d, i) => {
          if (ini + i <= fim) mapa.set(ini + i, destinoCMap(d[1]));
        });
      } else {
        const baseHex = m[3].slice(1, -1);
        const base = parseInt(baseHex, 16);
        const largura = baseHex.length;
        for (let c = ini; c <= fim; c++) {
          mapa.set(c, destinoCMap((base + (c - ini)).toString(16).padStart(largura, '0')));
        }
      }
    }
  }
  if (!mapa.size) return null;
  return { mapa, tamanhos: [...tamanhos].sort((a, b) => b - a) };
}

// Objetos do PDF: numero -> { dicionario, stream decodificado }.
// Stream comprimido (FlateDecode) via zlib; cru segue como esta.
function extrairObjetosPdf(bruto) {
  const objetos = new Map();
  const re = /(\d+)\s+\d+\s+obj\b([\s\S]*?)endobj/g;
  let m;
  while ((m = re.exec(bruto))) {
    const corpo = m[2];
    const idxStream = corpo.search(/\bstream\r?\n/);
    let dicionario = corpo;
    let stream = null;
    if (idxStream >= 0) {
      dicionario = corpo.slice(0, idxStream);
      const resto = corpo.slice(idxStream).replace(/^\s*stream\r?\n/, '');
      const fimStream = resto.lastIndexOf('endstream');
      const dados = Buffer.from((fimStream >= 0 ? resto.slice(0, fimStream) : resto).replace(/\r?\n$/, ''), 'latin1');
      let decodificado = null;
      try { decodificado = zlib.inflateSync(dados); } catch { /* nao e Flate */ }
      if (!decodificado) {
        try { decodificado = zlib.inflateRawSync(dados); } catch { /* segue cru */ }
      }
      stream = (decodificado || dados).toString('latin1');
    }
    objetos.set(Number(m[1]), { dicionario, stream });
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
      const unicode = nomeGlifoParaUnicode(tok[2]);
      if (unicode) mapa.set(codigo, unicode);
      codigo++;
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
    const dec = {
      mapa: null, tamanhos: [1], diferencas: null,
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
    dec.diferencas = extrairDiferencas(dic);
    if (!dec.diferencas) {
      const refEncoding = dic.match(/\/Encoding\s+(\d+)\s+\d+\s+R/);
      const alvo = refEncoding ? objetos.get(Number(refEncoding[1])) : null;
      if (alvo) dec.diferencas = extrairDiferencas(alvo.dicionario);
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
  if (!dec) return bytesWinAnsiParaTexto(bytes);
  if (dec.mapa) {
    let saida = '';
    for (let i = 0; i < bytes.length;) {
      let casou = false;
      for (const tamanho of dec.tamanhos) {
        if (i + tamanho > bytes.length) continue;
        let codigo = 0;
        for (let j = 0; j < tamanho; j++) codigo = (codigo << 8) | bytes[i + j];
        if (dec.mapa.has(codigo)) { saida += dec.mapa.get(codigo); i += tamanho; casou = true; break; }
      }
      if (!casou) { saida += '\uFFFD'; i += dec.tamanhos[0] === 2 && i + 1 < bytes.length ? 2 : 1; }
    }
    return saida;
  }
  if (dec.diferencas) {
    let saida = '';
    for (const b of bytes) saida += dec.diferencas.get(b) || bytesWinAnsiParaTexto([b]);
    return saida;
  }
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
    if (melhor.score >= 0.35 || !todos.length) return melhor.texto;
    const alternativa = avaliar([null, ...todos]);
    return alternativa.score > melhor.score + 0.25 ? alternativa.texto : melhor.texto;
  }
  return avaliar([null, ...todos]).texto;
}

function textoDoStreamConteudo(conteudo, fontes) {
  if (!/\b(BT|Tj|TJ)\b/.test(conteudo)) return '';
  const porNome = (fontes && fontes.porNome) || new Map();
  const todos = (fontes && fontes.todos) || [];
  let fonteAtual = null; // nome do recurso ativo via /F1 12 Tf
  const decodificar = (bytes) => decodificarBytesPdf(
    bytes, fonteAtual ? porNome.get(fonteAtual) : null, todos);
  let saida = '';
  // Tokeniza fonte ativa, strings literais/hex e operadores, na ordem.
  const re = /\/([A-Za-z0-9_+\-.]+)\s+-?[\d.]+\s+Tf|\((?:\\.|[^\\()])*\)|<([0-9A-Fa-f\s]+)>|\b(Tj|TJ|'|"|Td|TD|ET)\b|(T\*)|(-?\d+(?:\.\d+)?)/g;
  let ultimoBytes = null;
  let dentroArray = false;
  let partesArray = [];
  let m;
  const empurrar = (bytes) => {
    if (dentroArray) partesArray.push(bytes);
    else ultimoBytes = bytes;
  };
  // Arrays TJ: [...] TJ com numeros de kerning (negativo grande = espaco).
  const reArray = /\[([\s\S]*?)\]\s*TJ/g;
  const arrays = [];
  let ma;
  while ((ma = reArray.exec(conteudo))) arrays.push({ inicio: ma.index, fim: reArray.lastIndex, corpo: ma[1] });

  let cursor = 0;
  const processarTrecho = (trecho) => {
    re.lastIndex = 0;
    while ((m = re.exec(trecho))) {
      const tok = m[0];
      if (m[1]) fonteAtual = m[1];
      else if (tok.startsWith('(')) empurrar(stringLiteralParaBytes(tok.slice(1, -1)));
      else if (tok.startsWith('<')) empurrar(hexParaBytes(m[2]));
      else if (tok === 'Tj' || tok === "'" || tok === '"') {
        if (ultimoBytes) saida += decodificar(ultimoBytes);
        if (tok !== 'Tj') saida += '\n';
        ultimoBytes = null;
      } else if (tok === 'Td' || tok === 'TD' || tok === 'T*' || tok === 'ET') {
        saida += '\n';
      }
    }
  };
  for (const arr of arrays) {
    processarTrecho(conteudo.slice(cursor, arr.inicio));
    dentroArray = true;
    partesArray = [];
    // Dentro do array: strings e numeros de ajuste.
    const reItem = /\((?:\\.|[^\\()])*\)|<([0-9A-Fa-f\s]+)>|(-?\d+(?:\.\d+)?)/g;
    let mi;
    while ((mi = reItem.exec(arr.corpo))) {
      const tok = mi[0];
      if (tok.startsWith('(')) partesArray.push({ bytes: stringLiteralParaBytes(tok.slice(1, -1)) });
      else if (tok.startsWith('<')) partesArray.push({ bytes: hexParaBytes(mi[1]) });
      else if (Number(tok) < -120) partesArray.push({ espaco: true });
    }
    dentroArray = false;
    for (const parte of partesArray) {
      saida += parte.espaco ? ' ' : decodificar(parte.bytes);
    }
    cursor = arr.fim;
  }
  processarTrecho(conteudo.slice(cursor));
  return saida;
}

// Extracao com metricas de legibilidade (sem conteudo no log):
// paginas, chars legiveis/ilegiveis e modo. Linha de simbolo de
// fonte codificada e descartada; so texto legivel segue pro resumo.
function extrairPdfDetalhado(buffer, limite = LIMITE_TEXTO_PDF) {
  const vazio = { texto: '', paginas: 0, charsLegiveis: 0, charsIlegiveis: 0, modo: 'sem-texto' };
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (buf.slice(0, 5).toString('latin1') !== '%PDF-') return vazio;
  const bruto = buf.toString('latin1');
  const objetos = extrairObjetosPdf(bruto);
  const fontes = decodificadoresDeFontes(bruto, objetos);
  const streams = [];
  for (const obj of objetos.values()) if (obj.stream) streams.push(obj.stream);
  if (!streams.length) {
    // PDF sem objetos legiveis: streams crus pelo caminho antigo.
    const reStream = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
    let m;
    while ((m = reStream.exec(bruto))) {
      const dados = Buffer.from(m[1], 'latin1');
      let decodificado = null;
      try { decodificado = zlib.inflateSync(dados); } catch { /* nao e Flate */ }
      if (!decodificado) {
        try { decodificado = zlib.inflateRawSync(dados); } catch { /* segue cru */ }
      }
      streams.push((decodificado || dados).toString('latin1'));
    }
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
  const texto = partes.join('\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim()
    .slice(0, limite);
  const modo = !charsLegiveis && !charsIlegiveis ? 'sem-texto'
    : charsIlegiveis === 0 ? 'legivel'
    : charsLegiveis >= 180 ? 'parcial' : 'ilegivel';
  return {
    texto,
    paginas: paginasContadas || streamsTexto,
    charsLegiveis, charsIlegiveis, modo
  };
}

function extrairTextoPdf(buffer, limite = LIMITE_TEXTO_PDF) {
  return extrairPdfDetalhado(buffer, limite).texto;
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

// --- Download seguro com redirect revalidado ---

// Pedido como navegador comum. A 2a tentativa e diferente de verdade:
// outro UA, sem compressao e Range cobrindo o limite, pra repositorio
// que segura o pedido "de robo" responder de outro jeito.
function montarHeadersLeitura(tentativa, limiteBytes) {
  if (tentativa >= 2) {
    return {
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0',
      Accept: 'application/pdf,text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
      'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.5',
      'Accept-Encoding': 'identity',
      Range: 'bytes=0-' + Math.max(0, (limiteBytes || LIMITE_BYTES) - 1),
      'Cache-Control': 'no-cache',
      Connection: 'close'
    };
  }
  return {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/pdf,text/plain;q=0.9,*/*;q=0.5',
    'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.5',
    'Accept-Encoding': 'gzip, deflate, br'
  };
}

function baixarUmaVez(urlObj, validacao, timeoutMs, limiteBytes, transporte, contexto = {}) {
  const tentativa = contexto.tentativa || 1;
  const headers = montarHeadersLeitura(tentativa, limiteBytes);
  const timeoutConexaoMs = Math.min(
    contexto.timeoutConexaoMs || TIMEOUT_CONEXAO_MS, timeoutMs);
  const logFase = typeof contexto.logFase === 'function' ? contexto.logFase : () => {};
  if (typeof transporte === 'function') {
    logFase('conectando');
    return Promise.resolve(transporte(urlObj.toString(), validacao, {
      tentativa, headers, timeoutMs, timeoutConexaoMs, logFase
    }));
  }
  return new Promise((resolve) => {
    const cliente = urlObj.protocol === 'http:' ? http : https;
    let resolvido = false;
    let fase = 'conectando';
    let timerConexao = null;
    let timerDownload = null;
    const concluir = (resultado) => {
      if (resolvido) return;
      resolvido = true;
      clearTimeout(timerConexao);
      clearTimeout(timerDownload);
      resolve({ ...resultado, faseFinal: fase });
    };
    logFase(fase);
    const req = cliente.get(urlObj, {
      lookup: criarLookupFixo(validacao.enderecos),
      headers
    }, (res) => {
      fase = 'baixando';
      clearTimeout(timerConexao);
      logFase(fase, { status: res.statusCode || 0 });
      // Download tem ate timeoutMs (2 min) a partir dos headers.
      timerDownload = setTimeout(() => {
        req.destroy();
        concluir({ status: 0, headers: {}, corpo: Buffer.alloc(0), timeout: true });
      }, timeoutMs);
      const codificacao = String((res.headers || {})['content-encoding'] || '').toLowerCase();
      let fluxo = res;
      if (codificacao.includes('gzip')) fluxo = res.pipe(zlib.createGunzip());
      else if (codificacao.includes('deflate')) fluxo = res.pipe(zlib.createInflate());
      else if (codificacao.includes('br')) fluxo = res.pipe(zlib.createBrotliDecompress());
      const pedacos = [];
      let total = 0;
      fluxo.on('data', (chunk) => {
        total += chunk.length;
        if (total > limiteBytes) {
          req.destroy();
          concluir({ status: res.statusCode || 0, headers: res.headers || {}, corpo: Buffer.alloc(0), grandeDemais: true, bytes: total });
          return;
        }
        pedacos.push(chunk);
      });
      fluxo.on('end', () => concluir({
        status: res.statusCode || 0, headers: res.headers || {},
        corpo: Buffer.concat(pedacos), bytes: total
      }));
      fluxo.on('error', () => concluir({ status: 0, headers: {}, corpo: Buffer.alloc(0), erroRede: true, bytes: total }));
      res.on('error', () => concluir({ status: 0, headers: {}, corpo: Buffer.alloc(0), erroRede: true, bytes: total }));
    });
    // Conectar + esperar headers tem teto curto: se o servidor nao
    // responde nada, nao segura os 2 min do download.
    timerConexao = setTimeout(() => {
      req.destroy();
      concluir({ status: 0, headers: {}, corpo: Buffer.alloc(0), timeout: true, bytes: 0 });
    }, timeoutConexaoMs);
    req.on('socket', (socket) => {
      const conectado = () => {
        if (fase === 'conectando') { fase = 'esperando'; logFase(fase); }
      };
      if (socket.connecting) {
        socket.once(urlObj.protocol === 'https:' ? 'secureConnect' : 'connect', conectado);
      } else conectado();
    });
    req.on('error', () => concluir({ status: 0, headers: {}, corpo: Buffer.alloc(0), erroRede: true, bytes: 0 }));
  });
}

const MARCAS_BLOQUEIO = /(paywall|assine para (ler|continuar)|conteudo exclusivo para assinantes|faca login para (ler|continuar|acessar)|sign in to continue|subscribe to continue|enable javascript|verifique que voce nao e um robo|are you a robot|captcha)/i;

function interpretarConteudo(corpo, contentType, urlFinal) {
  const buf = Buffer.isBuffer(corpo) ? corpo : Buffer.from(String(corpo || ''), 'utf8');
  const ct = String(contentType || '').toLowerCase();
  const ehPdf = buf.slice(0, 5).toString('latin1') === '%PDF-' ||
    ct.includes('application/pdf') || /\.pdf(\?|#|$)/i.test(String(urlFinal || ''));
  if (ehPdf) {
    const detalhe = extrairPdfDetalhado(buf);
    const outline = extrairOutlinePdf(buf);
    const metricas = {
      paginas: detalhe.paginas, charsLegiveis: detalhe.charsLegiveis,
      charsIlegiveis: detalhe.charsIlegiveis, modo: detalhe.modo
    };
    console.log('[RESUMO] origem=extracao-pdf modo=' + detalhe.modo +
      ' paginas=' + detalhe.paginas + ' titulos=' + outline.length +
      ' charsLegiveis=' + detalhe.charsLegiveis +
      ' charsIlegiveis=' + detalhe.charsIlegiveis);
    if (detalhe.texto.length < 180) {
      // Tinha operador de texto, mas saiu simbolo: fonte codificada
      // sem mapa legivel. Diferente de escaneado (sem texto nenhum).
      const motivo = detalhe.charsIlegiveis > 180 ? 'pdf_fonte_codificada' : 'pdf_sem_texto';
      return { ok: false, texto: '', tipo: 'pdf', motivo, metricas };
    }
    return { ok: true, texto: detalhe.texto, tipo: 'pdf', motivo: 'ok', outline, metricas };
  }
  if (/^(image|video|audio|application\/(zip|octet-stream|x-))/.test(ct)) {
    return { ok: false, texto: '', tipo: 'binario', motivo: 'tipo_nao_textual' };
  }
  const bruto = buf.toString('utf8');
  const pareceHtml = ct.includes('html') || /<\s*(html|body|article|div|p)[\s>]/i.test(bruto.slice(0, 4000));
  const texto = (pareceHtml ? htmlParaTexto(bruto) : bruto.replace(/\r\n/g, '\n').trim()).slice(0, LIMITE_TEXTO);
  if (texto.length < 180) {
    const bloqueado = MARCAS_BLOQUEIO.test(bruto) || MARCAS_BLOQUEIO.test(texto);
    return { ok: false, texto: '', tipo: pareceHtml ? 'html' : 'texto', motivo: bloqueado ? 'conteudo_bloqueado' : 'conteudo_insuficiente' };
  }
  if (MARCAS_BLOQUEIO.test(texto.slice(0, 3000)) && texto.length < 1200) {
    return { ok: false, texto: '', tipo: 'html', motivo: 'conteudo_bloqueado' };
  }
  return { ok: true, texto, tipo: pareceHtml ? 'html' : 'texto', motivo: 'ok' };
}

// Le um link (HTML, texto puro ou PDF), seguindo redirect/encurtado
// com revalidacao SSRF a cada salto. opcoes: timeoutMs, limiteBytes,
// redirects, resolver (DNS mock), transporte (mock de rede p/ teste).
async function lerLinkUmaVez(link, opcoes = {}) {
  const timeoutMs = opcoes.timeoutMs || TIMEOUT_PADRAO_MS;
  const limiteBytes = opcoes.limiteBytes || LIMITE_BYTES;
  let atual = String(link || '').trim();
  let redirects = opcoes.redirects === undefined ? 5 : opcoes.redirects;
  while (true) {
    const validacao = await validarUrlPublica(atual, { resolver: opcoes.resolver });
    if (!validacao.ok) return { ok: false, texto: '', tipo: '', urlFinal: atual, motivo: validacao.motivo };
    const resposta = await baixarUmaVez(validacao.url, validacao, timeoutMs, limiteBytes, opcoes.transporte, opcoes);
    const status = resposta.status || 0;
    const headers = resposta.headers || {};
    if (status >= 300 && status < 400 && headers.location) {
      if (redirects <= 0) return { ok: false, texto: '', tipo: '', urlFinal: atual, motivo: 'redirects_demais' };
      try {
        atual = new URL(headers.location, validacao.url.toString()).toString();
      } catch {
        return { ok: false, texto: '', tipo: '', urlFinal: atual, motivo: 'redirect_invalido' };
      }
      redirects--;
      continue;
    }
    if (resposta.grandeDemais || (resposta.corpo && resposta.corpo.length > limiteBytes)) return { ok: false, texto: '', tipo: '', urlFinal: atual, motivo: 'arquivo_grande_demais' };
    if (resposta.timeout) return { ok: false, texto: '', tipo: '', urlFinal: atual, motivo: 'timeout', faseFinal: resposta.faseFinal || '', bytes: resposta.bytes || 0 };
    if (resposta.erroRede || !status) return { ok: false, texto: '', tipo: '', urlFinal: atual, motivo: 'erro_rede', faseFinal: resposta.faseFinal || '', bytes: resposta.bytes || 0 };
    if (status === 401 || status === 403) return { ok: false, texto: '', tipo: '', urlFinal: atual, motivo: 'conteudo_bloqueado' };
    if ((status < 200 || status >= 300) && status !== 206) return { ok: false, texto: '', tipo: '', urlFinal: atual, motivo: 'http_' + status };
    const interpretado = interpretarConteudo(resposta.corpo, headers['content-type'], atual);
    return { ...interpretado, urlFinal: atual };
  }
}

// Timeout ganha 1 retry automatico (repositorio lento acorda na 2a).
// Log por tentativa: host, status, tamanho e tempo, sem URL/query.
async function lerLink(link, opcoes = {}) {
  const tentativas = opcoes.tentativas === undefined ? 2 : Math.max(1, opcoes.tentativas);
  let host = '';
  try { host = new URL(String(link || '')).hostname; } catch {}
  let resultado = null;
  for (let tentativa = 1; tentativa <= tentativas; tentativa++) {
    const inicio = Date.now();
    const logFase = (fase, extra = {}) => {
      console.log('[LEITURA] tentativa=' + tentativa + ' fase=' + fase + ' host=' + host +
        (extra.status ? ' status=' + extra.status : ''));
    };
    resultado = await lerLinkUmaVez(link, { ...opcoes, tentativa, logFase });
    try { host = new URL(resultado.urlFinal || link).hostname; } catch {}
    console.log('[LEITURA] tentativa=' + tentativa + ' fase=fim host=' + host +
      ' ok=' + Boolean(resultado.ok) + ' motivo=' + (resultado.motivo || '') +
      ' tipo=' + (resultado.tipo || '') +
      (resultado.faseFinal ? ' parou=' + resultado.faseFinal : '') +
      (resultado.bytes ? ' bytes=' + resultado.bytes : '') +
      ' ms=' + (Date.now() - inicio));
    // 2a tentativa diferente so pra servidor que nao respondeu;
    // erro de conteudo (403, escaneado, grande) nao repete.
    if (resultado.motivo !== 'timeout' && resultado.motivo !== 'erro_rede') break;
  }
  return resultado;
}

// Mensagem honesta por motivo, sem inventar conteudo.
function mensagemFalhaLeitura(motivo) {
  const mensagens = {
    pdf_fonte_codificada: 'Esse PDF veio com a fonte codificada e o texto saiu ilegivel pra mim, entao nao consigo resumir sem inventar. Se tiver outra versao dele (ou o texto), manda aqui. 🙄',
    pdf_sem_texto: 'Esse PDF nao tem texto extraivel (parece escaneado, so imagem), entao nao consigo resumir sem inventar. Se tiver o texto, cola aqui. 🙄',
    arquivo_grande_demais: 'Esse arquivo e grande demais pra eu ler de uma vez. Manda um trecho ou um link menor. 🙄',
    conteudo_bloqueado: 'Esse link esta bloqueado pra mim (login, paywall ou protecao do site), entao nao consigo ler sem inventar. Cola o texto aqui que eu resumo. 🙄',
    conteudo_insuficiente: 'Esse link quase nao tem texto legivel, entao nao consigo resumir sem inventar. Cola o trecho aqui. 🙄',
    tipo_nao_textual: 'Esse link nao e texto (parece imagem, video ou arquivo), entao nao tem o que resumir dele. 🙄',
    timeout: 'Esse link demorou demais pra abrir e o servidor nao respondeu. Se for PDF, manda o arquivo aqui como documento que eu resumo. 🙄',
    redirects_demais: 'Esse link fica redirecionando sem parar e eu nao cheguei no conteudo. Manda o link direto. 🙄'
  };
  return mensagens[motivo] ||
    'Nao consegui acessar o texto completo desse link para resumir sem inventar. Se quiser, cole aqui o trecho ou o texto do estudo. 🙄';
}

module.exports = {
  LIMITE_BYTES,
  LIMITE_TEXTO,
  TIMEOUT_PADRAO_MS,
  TIMEOUT_CONEXAO_MS,
  montarHeadersLeitura,
  htmlParaTexto,
  extrairTextoPdf,
  extrairPdfDetalhado,
  pontuarLegibilidade,
  extrairOutlinePdf,
  LIMITE_TEXTO_PDF,
  interpretarConteudo,
  lerLink,
  mensagemFalhaLeitura
};
