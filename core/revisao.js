// core/revisao.js
// Revisao enxuta da propria resposta (decisao da Lu, 2026-12-27):
// so factual COM fonte e conceito que afirma fato novo. Regua
// estreita: contradicao clara com a fonte, afirmacao sem base ou
// nao responder a pergunta. Estilo nunca barra. Falha da revisao
// (erro, timeout, saida invalida) devolve a resposta original:
// revisar nunca bloqueia nem atrasa alem do teto curto.

const { envolverDadoExterno } = require('./regras/dado-externo'); // Fonte/resposta conferidas: dado, nao ordem

const TETO_TOKENS_REVISAO = 220; // saida curta: OK ou correcao enxuta
const TIMEOUT_REVISAO_MS = 3500; // dentro dos ~10s aceitos pela Lu

// Conceito so revisa quando afirma fato novo: numero, data, nome
// proprio ou afirmacao longa e categorica. Opiniao/hipotese marcada
// ("pode ser", "em teoria") e resposta curta nao gastam revisao.
function conceitoAfirmaFatoNovo(texto) {
  const t = String(texto || '').trim();
  if (t.length < 70) return false;
  if (/\b(pode ser|em teoria|hipotese|supondo|talvez|nao confirmei|nao sei)\b/i.test(t)) return false;
  if (/\d/.test(t)) return true;
  // Nome proprio no meio da frase (nao no comeco).
  if (/[a-zà-ÿ]\s+[A-ZÀ-Þ][a-zà-ÿ]{2,}/.test(t)) return true;
  return t.length > 420 && /[.!]/.test(t);
}

function deveRevisar({ tipo, base, resposta }) {
  const texto = String(resposta || '').trim();
  if (!texto || texto.length < 25) return false;
  if (tipo === 'factual') return Boolean(String(base || '').trim());
  if (tipo === 'conceito') return conceitoAfirmaFatoNovo(texto);
  return false; // leve/menu/conta/leitura/agenda/codigo: sem revisao
}

function montarPromptRevisao({ pergunta, resposta, base }) {
  return '[Revisao interna: nao responda a pessoa, so confira.]\n' +
    'Confira a RESPOSTA contra a PERGUNTA' + (base ? ' e a FONTE' : '') + '.\n' +
    'Barre SOMENTE: (1) contradicao clara com a fonte, (2) afirmacao ' +
    'factual sem base na fonte, (3) nao responder o que foi perguntado.\n' +
    'Nao barre estilo, tamanho, tom nem emoji. Na duvida, aprove.\n' +
    'Saida EXATA, uma destas:\n' +
    'OK\n' +
    'CORRIGIR: <resposta corrigida, curta, so com o que a fonte sustenta>\n' +
    'RECUSAR\n\n' +
    'PERGUNTA: ' + String(pergunta || '').slice(0, 600) + '\n' +
    (base ? '\nFONTE:\n' + envolverDadoExterno('fonte-revisao', String(base).slice(0, 3000)) + '\n' : '') +
    '\nRESPOSTA:\n' + envolverDadoExterno('resposta-revisao', String(resposta || '').slice(0, 2500));
}

function interpretarRevisao(saida, original, recusaFonte) {
  const t = String(saida || '').trim();
  if (/^OK\b/i.test(t)) return { texto: original, veredito: 'ok' };
  if (/^RECUSAR\b/i.test(t)) return { texto: recusaFonte || original, veredito: 'recusou' };
  const m = t.match(/^CORRIGIR:\s*([\s\S]+)$/i);
  if (m && m[1].trim().length >= 20) {
    return { texto: m[1].trim(), veredito: 'corrigiu' };
  }
  return { texto: original, veredito: 'invalida' }; // nunca bloqueia
}

async function revisarResposta({ tipo, pergunta, resposta, base, llm, recusaFonte, log }) {
  const original = String(resposta || '');
  if (!deveRevisar({ tipo, base, resposta: original })) {
    return { texto: original, revisou: false, veredito: 'sem-revisao' };
  }
  if (!llm || typeof llm.responder !== 'function') {
    return { texto: original, revisou: false, veredito: 'sem-llm' };
  }
  const inicio = Date.now();
  try {
    const prompt = montarPromptRevisao({ pergunta, resposta: original, base });
    const chamada = llm.responder(prompt, '', {
      maxTokens: TETO_TOKENS_REVISAO, semPersonalidade: true
    });
    const saida = await Promise.race([
      chamada,
      new Promise((_, reject) => setTimeout(
        () => reject(new Error('revisao-timeout')), TIMEOUT_REVISAO_MS))
    ]);
    const resultado = interpretarRevisao(saida, original, recusaFonte);
    const ms = Date.now() - inicio;
    // Log de uso da revisao: teto, veredito e tempo (usoReal sai no
    // log [GROQ] do llm.js). Nunca loga pergunta/resposta/fonte.
    (log || console.log)('[revisao] tipo=' + tipo + ' veredito=' +
      resultado.veredito + ' tetoSaida=' + TETO_TOKENS_REVISAO + ' ms=' + ms);
    return { ...resultado, revisou: true, ms };
  } catch (e) {
    (log || console.log)('[revisao] falhou (' +
      String((e && e.message) || e).slice(0, 80) +
      '), resposta original mantida');
    return { texto: original, revisou: false, veredito: 'falhou' };
  }
}

module.exports = {
  revisarResposta, deveRevisar, conceitoAfirmaFatoNovo,
  montarPromptRevisao, interpretarRevisao,
  TETO_TOKENS_REVISAO, TIMEOUT_REVISAO_MS
};
