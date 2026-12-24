// linguagens/segmentos.js
// Segmentos protegidos da resposta: codigo (cerca ``` e inline `...`)
// e LaTeX ($$...$$, $...$, \(...\), \[...\]). Nenhuma camada de
// apresentacao (formatacao, emoji, invariantes, porta factual, reserva)
// altera o interior de um segmento protegido; so o texto fora deles.
// Tambem normaliza a cerca markdown (```js) para a do WhatsApp (```)
// e fecha cerca que o modelo deixou aberta (truncamento).

const RE_CERCA_ABERTURA = /^[ \t]*```[ \t]*([A-Za-z0-9_+#.-]*)[ \t]*$/;
const RE_CERCA_FECHO = /^[ \t]*```[ \t]*$/;

// Divide em [{ tipo: 'texto'|'codigo'|'latex'|'codigo-inline', conteudo }]
// preservando o texto inteiro ao remontar. Cerca sem fecho vira segmento
// de codigo ate o fim, marcado com fechado:false.
function dividirSegmentos(texto) {
  const original = String(texto || '');
  const segmentos = [];
  const linhas = original.split('\n');
  let bufferTexto = [];
  let bufferCodigo = null;

  const descarregarTexto = () => {
    if (!bufferTexto.length) return;
    segmentos.push(...dividirInlineELatex(bufferTexto.join('\n')));
    bufferTexto = [];
  };

  for (const linha of linhas) {
    if (bufferCodigo) {
      if (RE_CERCA_FECHO.test(linha)) {
        segmentos.push({ tipo: 'codigo', conteudo: bufferCodigo.join('\n'), fechado: true });
        bufferCodigo = null;
      } else {
        bufferCodigo.push(linha);
      }
      continue;
    }
    const abertura = linha.match(RE_CERCA_ABERTURA);
    // Cerca de uma linha so (```codigo```) nao e abertura de bloco.
    if (abertura && !/```.*```/.test(linha)) {
      descarregarTexto();
      bufferCodigo = [];
      continue;
    }
    bufferTexto.push(linha);
  }
  if (bufferCodigo) {
    segmentos.push({ tipo: 'codigo', conteudo: bufferCodigo.join('\n'), fechado: false });
  } else {
    descarregarTexto();
  }
  return segmentos;
}

// Fora de bloco de codigo, protege inline `codigo` e LaTeX.
function dividirInlineELatex(texto) {
  const partes = [];
  const re = /(`[^`\n]+`|\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$[^$\n]+\$)/g;
  let ultimo = 0;
  let m;
  while ((m = re.exec(texto))) {
    if (m.index > ultimo) partes.push({ tipo: 'texto', conteudo: texto.slice(ultimo, m.index) });
    const trecho = m[0];
    partes.push({
      tipo: trecho.startsWith('`') ? 'codigo-inline' : 'latex',
      conteudo: trecho,
      fechado: true
    });
    ultimo = m.index + trecho.length;
  }
  if (ultimo < texto.length) partes.push({ tipo: 'texto', conteudo: texto.slice(ultimo) });
  if (!partes.length && texto) partes.push({ tipo: 'texto', conteudo: texto });
  return partes;
}

function remontar(segmentos) {
  let saida = '';
  segmentos.forEach((s, i) => {
    if (s.tipo === 'codigo') {
      if (saida && !saida.endsWith('\n\n')) saida += saida.endsWith('\n') ? '\n' : '\n\n';
      saida += '```\n' + s.conteudo + '\n```' + (i < segmentos.length - 1 ? '\n\n' : '\n');
    } else {
      saida += s.conteudo;
    }
  });
  return saida.replace(/\n{3,}/g, '\n\n');
}

// Aplica fn somente nos trechos de texto; protegidos voltam intactos
// (cerca ja normalizada sem a linguagem: ```js vira ```).
function aplicarForaProtegidos(texto, fn) {
  const segmentos = dividirSegmentos(texto);
  if (!segmentos.some((s) => s.tipo !== 'texto')) return fn(String(texto || ''));
  return remontar(segmentos.map((s) =>
    s.tipo === 'texto' ? { ...s, conteudo: fn(s.conteudo) } : s));
}

// So codigo (bloco/inline) protegido; LaTeX entra na funcao (conversao).
function aplicarForaCodigo(texto, fn) {
  const segmentos = dividirSegmentos(texto);
  if (!segmentos.some((s) => s.tipo === 'codigo' || s.tipo === 'codigo-inline')) {
    return fn(String(texto || ''));
  }
  return remontar(segmentos.map((s) =>
    (s.tipo === 'codigo' || s.tipo === 'codigo-inline') ? s : { ...s, conteudo: fn(s.conteudo) }));
}

function temProtegido(texto) {
  return dividirSegmentos(texto).some((s) => s.tipo !== 'texto');
}

// Normaliza cercas: remove a linguagem, fecha cerca aberta e garante
// linha em branco separando bloco do texto vizinho.
function normalizarCercas(texto) {
  const segmentos = dividirSegmentos(texto);
  if (!segmentos.some((s) => s.tipo === 'codigo')) return String(texto || '');
  return remontar(segmentos).replace(/\n{3,}/g, '\n\n').trim();
}

// Texto "visivel" fora dos protegidos (pra contagem de emoji/paragrafo).
function textoForaProtegidos(texto) {
  return dividirSegmentos(texto)
    .filter((s) => s.tipo === 'texto')
    .map((s) => s.conteudo)
    .join('\n');
}

module.exports = {
  dividirSegmentos,
  aplicarForaProtegidos,
  aplicarForaCodigo,
  temProtegido,
  normalizarCercas,
  textoForaProtegidos,
  remontar
};
