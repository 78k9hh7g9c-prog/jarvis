// core/completude.js
// Completude e pipeline unico de saida (extraidos de core/contrato.js,
// etapa 1 do item 7: quebrar gigantes). core/contrato.js reexporta tudo
// daqui, entao quem importava do contrato nao percebe a mudanca.

const pistas = require('./pistas');
const segmentos = require('../linguagens/segmentos');

// --- Completude da saida ---

const FIM_CONECTOR = /\b(e|ou|mas|que|de|da|do|das|dos|em|no|na|nos|nas|para|pra|com|sem|se|como|quando|onde|porque|pois|entre|a|o|as|os|um|uma|ao|aos|if|else|return|const|let|var|function)\s*$/i;

function balanco(texto, abre, fecha) {
  let n = 0;
  for (const ch of String(texto)) {
    if (ch === abre) n++;
    else if (ch === fecha) n--;
  }
  return n;
}

// Saida incompleta: cerca aberta, bloco com chave/parentese aberto,
// frase cortada em conector ou sem pontuacao final apos texto longo,
// ou o modelo avisou que parou por teto (finishReason length).
function validarCompletude(texto, opcoes = {}) {
  const t = String(texto || '').trim();
  if (!t) return { completa: false, motivo: 'vazia' };
  if (opcoes.finishReason === 'length') return { completa: false, motivo: 'teto-tokens' };
  const segs = segmentos.dividirSegmentos(t);
  const codigoAberto = segs.some((s) => s.tipo === 'codigo' && !s.fechado);
  if (codigoAberto) return { completa: false, motivo: 'cerca-aberta' };
  for (const s of segs) {
    if (s.tipo !== 'codigo') continue;
    if (balanco(s.conteudo, '{', '}') > 0 || balanco(s.conteudo, '(', ')') > 0 ||
        balanco(s.conteudo, '[', ']') > 0) {
      return { completa: false, motivo: 'bloco-aberto' };
    }
  }
  const fora = segmentos.textoForaProtegidos(t).trim();
  if ((fora.match(/`/g) || []).length % 2 === 1) {
    return { completa: false, motivo: 'crase-aberta' };
  }
  const ultimoTrecho = fora.split(/\n\s*\n/).filter(Boolean).pop() || '';
  if (FIM_CONECTOR.test(ultimoTrecho)) return { completa: false, motivo: 'frase-cortada' };
  if (t.length > 280 && fora && !/[.!?…:;)\]}`"”']\s*$/.test(fora) &&
      !t.endsWith('```')) {
    return { completa: false, motivo: 'sem-fecho' };
  }
  return { completa: true, motivo: 'ok' };
}

// Junta continuacao do modelo sem duplicar o comeco nem quebrar bloco.
function mesclarContinuacao(original, continuacao) {
  const a = String(original || '').trimEnd();
  const b = String(continuacao || '').trim();
  if (!b) return a;
  if (!a) return b;
  // Continuacao que repete a ultima linha: corta a repeticao.
  const ultimaLinha = a.split('\n').filter((l) => l.trim()).pop() || '';
  let resto = b;
  if (ultimaLinha && resto.startsWith(ultimaLinha.trim())) {
    resto = resto.slice(ultimaLinha.trim().length).trimStart();
  }
  if (!resto) return a;
  const separador = /[\s({[,;:]$/.test(a) || /^[)\]}.,;:!?]/.test(resto) ? '' : ' ';
  return a + separador + resto;
}

// Ultimo recurso: apara a cauda incompleta ate a ultima frase/bloco
// completo. Nunca corta dentro de bloco protegido fechado.
function apararIncompleto(texto) {
  const t = String(texto || '').trim();
  const segs = segmentos.dividirSegmentos(t);
  const ultimo = segs[segs.length - 1];
  if (ultimo && ultimo.tipo === 'codigo' && !ultimo.fechado) {
    const semUltimo = segmentos.remontar(segs.slice(0, -1)).trim();
    if (semUltimo.length >= 40) return semUltimo;
    return segmentos.normalizarCercas(t);
  }
  const fora = t;
  const corte = Math.max(
    fora.lastIndexOf('. '), fora.lastIndexOf('! '), fora.lastIndexOf('? '),
    fora.lastIndexOf('.\n'), fora.lastIndexOf('```')
  );
  if (corte > 20) {
    const aparado = fora.slice(0, corte + (fora.startsWith('```', corte) ? 3 : 1)).trim();
    if (validarCompletude(aparado).completa) return aparado;
  }
  return t;
}

// Pipeline unico de saida, nesta ordem e so nesta:
// normalizar cercas -> porta factual (fora dos protegidos) ->
// invariantes -> posAjuste linguagens/emoji (uma vez, texto final).
function aplicarContratoSaida(texto, opcoes = {}) {
  let saida = segmentos.normalizarCercas(String(texto || '').trim());
  let porta = null;
  if (opcoes.exigeFonte && opcoes.base) {
    porta = pistas.portaSaidaFactual(saida, {
      base: opcoes.base,
      pergunta: opcoes.pergunta || '',
      citada: opcoes.citada || ''
    });
    saida = porta.texto;
  }
  if (typeof opcoes.invariantes === 'function') {
    saida = opcoes.invariantes(saida);
  }
  const ehProntaFinal = typeof opcoes.prontaFinal === 'function' && opcoes.prontaFinal(saida);
  if (!ehProntaFinal && typeof opcoes.posAjuste === 'function') {
    saida = opcoes.posAjuste(saida);
  }
  saida = segmentos.normalizarCercas(saida);
  return { texto: saida, porta };
}

module.exports = {
  validarCompletude,
  mesclarContinuacao,
  apararIncompleto,
  aplicarContratoSaida
};
