// core/fluxos/resumo.js
// Resumo: alvo do pedido, documento recente/citado e verificar link.
const { PERGUNTA_RESUMO } = require('../conversa/mensagens'); // Mensagens prontas num lugar so

function criarFluxoResumo(deps) {
  const { textoUtil, pvMod, resumoEstudoMod, chavePendente } = deps;
  const documentosRecentes = new Map(); // Ultimo documento por chat+remetente (RAM): "resume pra mim" depois dele
  const EXPIRACAO_DOCUMENTO_MS = 2 * 60 * 60 * 1000;
  return { registrarDocumentoRecente, pegarDocumentoRecente, pegarMsgDocumentoCitada, ehTentaDeNovoResumo, ehPedidoResumoEstudo, resolverAlvoResumo, ehPedidoVerificarLink };

// Documento recente: quem manda o PDF e depois diz "resume pra mim"
// quer ESSE arquivo, nao um link antigo da janela. So RAM, 2h.
function registrarDocumentoRecente(dados, msgOriginal) {
  if (!dados || !msgOriginal) return;
  documentosRecentes.set(chavePendente(dados), { msg: msgOriginal, criadoEm: Date.now() });
}
function pegarDocumentoRecente(dados) {
  if (!dados) return null;
  const chave = chavePendente(dados);
  const doc = documentosRecentes.get(chave);
  if (!doc) return null;
  if (Date.now() - doc.criadoEm > EXPIRACAO_DOCUMENTO_MS) {
    documentosRecentes.delete(chave);
    return null;
  }
  return doc.msg;
}
// Documento citado (PDF enviado antes, "resume isso" citando ele).
function pegarMsgDocumentoCitada(msgOriginal) {
  try {
    const m = (msgOriginal && msgOriginal.message) || {};
    const ctx = (m.extendedTextMessage && m.extendedTextMessage.contextInfo) ||
      (m.documentMessage && m.documentMessage.contextInfo) ||
      (m.imageMessage && m.imageMessage.contextInfo) || null;
    const q = ctx && ctx.quotedMessage ? ctx.quotedMessage : null;
    const doc = q && (q.documentMessage ||
      (q.documentWithCaptionMessage && q.documentWithCaptionMessage.message &&
        q.documentWithCaptionMessage.message.documentMessage));
    if (doc) return { key: msgOriginal.key, message: { documentMessage: doc }, documento: doc };
  } catch {}
  return null;
}
// Identifica pedido EXPLICITO de resumo. So o texto atual conta:
// palavra solta no citado nao dispara, link sozinho nao dispara, e
// pergunta sobre PV/conversa nunca cai aqui. "Resume isso ai" e
// variantes naturais tambem sao pedido (alvo resolvido a parte).
// "tenta de novo" citando a falha do resumo: reexecuta o ultimo
// pedido/link, nunca cai no LLM prometendo funcao que nao existe.
function ehTentaDeNovoResumo(dados) {
  const t = textoUtil.semNomeBot(textoUtil.normalizar(String((dados && dados.texto) || '')), '')
    .replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!/^(tenta|tentar|tente)( de novo| novamente| outra vez| ai)?( por favor| pfv)?$/.test(t) &&
      !/^de novo( por favor| pfv)?$/.test(t)) return false;
  const citado = textoUtil.normalizar(String((dados && dados.textoCitado) || ''));
  return /(demorou demais|nao consegui|sem inventar|resumir|esse link|esse pdf|esse epub|documento)/.test(citado);
}

function ehPedidoResumoEstudo(dados) {
  if (!resumoEstudoMod || typeof resumoEstudoMod.lerEResumirEstudo !== 'function') return false;
  const texto = String(dados && dados.texto ? dados.texto : '').trim();
  if (!texto) return false;
  if (pvMod.perguntaSobrePV(texto)) return false;
  const t = textoUtil.semNomeBot(textoUtil.normalizar(texto), '').trim();
  const temLink = /https?:\/\//i.test(texto);
  if (ehTentaDeNovoResumo(dados)) return true;
  // Variantes naturais: "resume isso ai", "resume ai", "faz resumo disso".
  if (/^(resume|resumir|resuma)\s+(isso|esse|essa|ai|aqui|disso|desse|dessa|pra mim|para mim)\b/.test(t)) return true;
  if (/^(faz|faca|manda|quero|preciso( de)?)\s+(um\s+)?(resumo|resenha|sintese)\s+(disso|desse|dessa|deste|desta|do|da|de|pra mim|para mim|ai|aqui)\b/.test(t)) return true;
  if (/^(resume|resumir|resuma|resumo)\s*$/.test(t)) return true;
  // "Ve do que se trata o capitulo um" citando o documento tambem e
  // pedido de resumo daquela parte, mesmo sem a palavra resumo.
  // "Fala o Cap 1"/"por audio" e leitura, nao resumo.
  if (/\b(por|em) audio\b/.test(t) && /\b(capitulo|cap|livro|pdf|epub)\b/.test(t)) return false;
  if (/^(fala|falar|conta|narra)\b/.test(t) &&
      !/\b(trata|resume|resumo|explica|sobre o que|do que)\b/.test(t)) return false;
  if ((/\b(capitulo|secao|parte)\s+(\d+|um|dois|tres|quatro|cinco|seis|sete|oito|nove|dez|primeiro|primeira|segundo|segunda|terceiro|terceira|quarto|quarta|quinto|quinta|sexto|sexta|setimo|setima|oitavo|oitava|nono|nona|decimo|decima)\b/.test(t) ||
       /\b(primeiro|primeira|segundo|segunda|terceiro|terceira|quarto|quarta|quinto|quinta|sexto|sexta|setimo|setima|oitavo|oitava|nono|nona|decimo|decima)\s+(capitulo|secao|parte)\b/.test(t)) &&
      /\b(trata|fala|resume|resumo|explica|explicar)\b/.test(t)) return true;
  const pedeResumo = /\b(resume|resumir|resuma|resumo|resenha|sintetiza|sintese)\b/.test(t);
  const objetoEstudo = /\b(link|texto|estudo|artigo|paper|material|capitulo|aula|isso|esse|essa|este|esta|pdf|epub|livro)\b/.test(t);
  if (pedeResumo && (objetoEstudo || temLink || /\b(faz|faca|manda|quero|preciso)\b[^.?!]{0,20}\b(resumo|resenha|sintese)\b/.test(t))) return true;
  if (/\b(estudo|material|artigo|paper)\b/.test(t) &&
      /\b(le|ler|explica|explicar|analisa|analisar|estuda|estudar)\b/.test(t)) return true;
  return false;
}

// Alvo do "resume isso ai": 1) mensagem citada (link/PDF/texto nela),
// 2) link ou texto longo na propria mensagem, 3) ultimo link/texto
// longo claro da janela das 10. Ambiguo (dois alvos recentes
// diferentes) ou nenhum: pergunta, sem inventar.
function resolverAlvoResumo(dados, janela) {
  const texto = String((dados && dados.texto) || '');
  const citado = String((dados && dados.textoCitado) || '').trim();
  const linkDe = (txt) => {
    const m = String(txt || '').match(/https?:\/\/[^\s)\]}]+/i);
    return m ? m[0].replace(/[.,;!?)\]"']+$/, '') : '';
  };
  if (ehTentaDeNovoResumo(dados)) {
    const linkCitadoRetry = linkDe(citado);
    if (linkCitadoRetry) return { entrada: linkCitadoRetry, origemAlvo: 'retry_citado_link' };
    for (const msg of (Array.isArray(janela) ? janela : []).slice().reverse()) {
      const txt = String((msg && msg.texto) || '').trim();
      if (!txt || msg.quem === 'bot' || txt === texto.trim()) continue;
      const link = linkDe(txt);
      if (link && /\b(resume|resumir|resuma|resumo)\b/i.test(textoUtil.normalizar(txt))) {
        return { entrada: link, origemAlvo: 'retry_janela_link' };
      }
    }
    return { ambiguo: true, pergunta: 'Manda o link de novo que eu tento resumir outra vez. 🙄' };
  }
  if (citado) {
    const linkCitado = linkDe(citado);
    if (linkCitado) return { entrada: linkCitado, origemAlvo: 'citado_link' };
    if (citado.length >= 40) return { entrada: citado, origemAlvo: 'citado_texto' };
  }
  const linkProprio = linkDe(texto);
  if (linkProprio) return { entrada: texto, origemAlvo: 'proprio_link' };
  const semComando = texto.replace(new RegExp(String.raw`^\s*(${textoUtil.NOME_BOT_COM_DIGITOS}[,:\s]+)?(resume|resumir|resuma|faz|faca|manda|quero|preciso)[^.:\n]{0,40}?(?::|-|\n|$)\s*`, 'i'), '').trim();
  if (semComando.length >= 120) return { entrada: semComando, origemAlvo: 'proprio_texto' };
  const candidatos = [];
  for (const msg of (Array.isArray(janela) ? janela : []).slice().reverse()) {
    const txt = String((msg && msg.texto) || '').trim();
    if (!txt || txt === texto.trim()) continue;
    if (msg.quem === 'bot') continue;
    const link = linkDe(txt);
    if (link) candidatos.push({ entrada: link, origemAlvo: 'janela_link' });
    else if (txt.length >= 200) candidatos.push({ entrada: txt, origemAlvo: 'janela_texto' });
    if (candidatos.length >= 2) break;
  }
  if (candidatos.length === 1) return candidatos[0];
  if (candidatos.length >= 2 && candidatos[0].entrada !== candidatos[1].entrada) {
    return { ambiguo: true, pergunta: PERGUNTA_RESUMO };
  }
  if (candidatos.length >= 1) return candidatos[0];
  return { ambiguo: true, pergunta: PERGUNTA_RESUMO };
}

// "Isso e verdade? [link]": abre o link pra conferir de verdade.
function ehPedidoVerificarLink(dados) {
  const texto = String((dados && dados.texto) || '');
  const citado = String((dados && dados.textoCitado) || '');
  if (!/https?:\/\//i.test(texto + ' ' + citado)) return false;
  const t = textoUtil.normalizar(texto);
  return /\b(e verdade|isso e verdade|verdade isso|confere|conferir|verifica|verificar|checa|checar|fake|boato|procede|e real|real isso)\b/.test(t);
}
}

module.exports = { criarFluxoResumo };
