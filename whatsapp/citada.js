// whatsapp/citada.js
// Helpers de mensagem citada/encaminhada: contexto (contextInfo),
// desembrulhar camadas (viewOnce/efemera/documento com legenda),
// etiqueta de encaminhada e texto da citada. Extraido verbatim do
// leitor (item 7, etapa 4); lerMensagem continua inteira la.

// Remove acentos e converte texto para minusculas para comparacoes internas
function normalizarTexto(t) {
  return String(t || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase(); // Padroniza sem acentos e em caixa baixa
}

// A mensagem citada e uma pergunta/pedido? Nome dele + citada assim
// significa "responde isso ai": o pedido esta na citada, nao e so
// reacao curta. Citada sendo afirmacao comum nao promove.
function citadaEhPerguntaOuPedido(textoCitado) {
  const bruto = String(textoCitado || '').trim();
  if (!bruto) return false;
  if (bruto.includes('?')) return true;
  const t = normalizarTexto(bruto).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(quanto|quantos|quantas|qual|quais|quem|onde|quando|como|por que|porque|o que|que|cade|sera|pode|consegue|sabe|quer|vai|tem|foi)\b/.test(t)) return true;
  return /^(baixa|baixar|manda|mandar|explica|explicar|faz|fazer|cria|criar|resume|resumir|traduz|traduzir|procura|procurar|busca|buscar|olha|olhar|ajuda|ajudar|responde|responder|conta|contar|mostra|mostrar|gera|gerar|escreve|escrever|calcula|calcular|pesquisa|pesquisar|toca|envia|enviar|descreve|analisa|confere|verifica)\b/.test(t);
}

// Extrai contextInfo de diferentes tipos de mensagem do Baileys
function pegarContextoDeObjeto(obj) {
  if (!obj) return null; // Objeto vazio nao possui contexto
  if (obj.extendedTextMessage && obj.extendedTextMessage.contextInfo) return obj.extendedTextMessage.contextInfo; // Contexto de texto estendido
  if (obj.imageMessage && obj.imageMessage.contextInfo) return obj.imageMessage.contextInfo; // Contexto de imagem
  if (obj.videoMessage && obj.videoMessage.contextInfo) return obj.videoMessage.contextInfo; // Contexto de video
  if (obj.documentMessage && obj.documentMessage.contextInfo) return obj.documentMessage.contextInfo; // Contexto de documento
  if (obj.audioMessage && obj.audioMessage.contextInfo) return obj.audioMessage.contextInfo; // Contexto de audio
  if (obj.stickerMessage && obj.stickerMessage.contextInfo) return obj.stickerMessage.contextInfo; // Contexto de figurinha
  if (obj.contextInfo) return obj.contextInfo; // Contexto direto no nivel atual
  return null; // Nenhum contextInfo encontrado
}

// Reaplica contextInfo salvo caso o desembrulhamento perca o contexto interno
function colocarContextoSeFaltar(obj, ctxSalvo) {
  if (!obj || !ctxSalvo) return obj; // Nada a reaplicar
  const copia = { ...obj }; // Evita mutacao direta do objeto original
  if (obj.extendedTextMessage && !obj.extendedTextMessage.contextInfo) {
    copia.extendedTextMessage = { ...obj.extendedTextMessage, contextInfo: ctxSalvo }; // Preserva contexto em texto estendido
  }
  if (obj.imageMessage && !obj.imageMessage.contextInfo) {
    copia.imageMessage = { ...obj.imageMessage, contextInfo: ctxSalvo }; // Preserva contexto em imagem
  }
  if (obj.videoMessage && !obj.videoMessage.contextInfo) {
    copia.videoMessage = { ...obj.videoMessage, contextInfo: ctxSalvo }; // Preserva contexto em video
  }
  if (obj.documentMessage && !obj.documentMessage.contextInfo) {
    copia.documentMessage = { ...obj.documentMessage, contextInfo: ctxSalvo }; // Preserva contexto em documento
  }
  if (obj.audioMessage && !obj.audioMessage.contextInfo) {
    copia.audioMessage = { ...obj.audioMessage, contextInfo: ctxSalvo }; // Preserva contexto em audio
  }
  if (obj.stickerMessage && !obj.stickerMessage.contextInfo) {
    copia.stickerMessage = { ...obj.stickerMessage, contextInfo: ctxSalvo }; // Preserva contexto em figurinha
  }
  return copia; // Retorna estrutura com contexto preservado
}

// Desembrulha camadas de visualizacao unica, efemeras e documentos com legenda preservando o contexto
function desembruhar(m) {
  let atual = m || {}; // Mensagem em analise
  let ctxSalvo = pegarContextoDeObjeto(atual); // Guarda primeiro contexto encontrado
  let volta = 0; // Contador de camadas para evitar loop

  while (volta < 5) {
    const ctxAntes = pegarContextoDeObjeto(atual); // Contexto na camada atual
    if (!ctxSalvo && ctxAntes) ctxSalvo = ctxAntes; // Salva contexto caso ainda nao exista

    if (atual.viewOnceMessage && atual.viewOnceMessage.message) {
      atual = atual.viewOnceMessage.message; // Abre mensagem de visualizacao unica v1
    } else if (atual.viewOnceMessageV2 && atual.viewOnceMessageV2.message) {
      atual = atual.viewOnceMessageV2.message; // Abre mensagem de visualizacao unica v2
    } else if (atual.ephemeralMessage && atual.ephemeralMessage.message) {
      atual = atual.ephemeralMessage.message; // Abre mensagem temporaria
    } else if (atual.documentWithCaptionMessage && atual.documentWithCaptionMessage.message) {
      const legendaExterna = atual.documentWithCaptionMessage.caption || ''; // Captura legenda externa se houver
      const ctxExterno = atual.documentWithCaptionMessage.contextInfo || null; // Captura contexto externo se houver
      if (!ctxSalvo && ctxExterno) ctxSalvo = ctxExterno; // Preserva contexto externo
      const original = atual.documentWithCaptionMessage.message || {}; // Mensagem interna do documento
      const interno = { ...original }; // Copia segura do objeto interno
      if (original.documentMessage) interno.documentMessage = { ...original.documentMessage }; // Copia metadados do documento
      if (legendaExterna && interno.documentMessage && !interno.documentMessage.caption) {
        interno.documentMessage.caption = legendaExterna; // Transfere legenda externa para o documento
      }
      atual = interno; // Avanca para camada interna
    } else {
      break; // Sai quando nao ha mais wrappers conhecidos
    }
    volta++; // Incrementa iteracao
  }

  return colocarContextoSeFaltar(atual, ctxSalvo); // Devolve mensagem desembrulhada com contexto
}

// Recupera o contextInfo da mensagem ja desembrulhada
function pegarContexto(m) {
  if (!m) return null; // Sem mensagem
  if (m.extendedTextMessage && m.extendedTextMessage.contextInfo) return m.extendedTextMessage.contextInfo; // Texto estendido
  if (m.imageMessage && m.imageMessage.contextInfo) return m.imageMessage.contextInfo; // Imagem
  if (m.videoMessage && m.videoMessage.contextInfo) return m.videoMessage.contextInfo; // Video
  if (m.documentMessage && m.documentMessage.contextInfo) return m.documentMessage.contextInfo; // Documento
  if (m.audioMessage && m.audioMessage.contextInfo) return m.audioMessage.contextInfo; // Audio
  if (m.stickerMessage && m.stickerMessage.contextInfo) return m.stickerMessage.contextInfo; // Figurinha
  return null; // Sem contexto
}

// Mensagem encaminhada? O Baileys marca no contextInfo de cada tipo
// (texto estendido, foto, video, documento, audio, figurinha):
// isForwarded true ou forwardingScore > 0. Procura tambem nas
// camadas (viewOnce/efemera/documento com legenda) antes de
// desembrulhar, porque o contexto externo pode ser o da encaminhada.
// Citada encaminhada nao conta: so a mensagem atual.
function contextoEhEncaminhada(ctx) {
  return !!(ctx && (ctx.isForwarded === true || Number(ctx.forwardingScore || 0) > 0));
}

function ehEncaminhada(obj, profundidade = 0) {
  if (!obj || typeof obj !== 'object' || profundidade > 5) return false;
  if (contextoEhEncaminhada(obj.contextInfo)) return true;
  const tipos = ['extendedTextMessage', 'imageMessage', 'videoMessage', 'documentMessage', 'audioMessage', 'stickerMessage'];
  for (const tipo of tipos) {
    if (obj[tipo] && contextoEhEncaminhada(obj[tipo].contextInfo)) return true;
  }
  const camadas = ['viewOnceMessage', 'viewOnceMessageV2', 'ephemeralMessage', 'documentWithCaptionMessage'];
  for (const camada of camadas) {
    const interna = obj[camada];
    if (!interna) continue;
    if (contextoEhEncaminhada(interna.contextInfo)) return true;
    if (interna.message && ehEncaminhada(interna.message, profundidade + 1)) return true;
  }
  return false;
}

// Extrai o texto principal ou legenda de diferentes formatos de mensagem
function extrairTextoDeConteudo(m) {
  if (!m) return ''; // Sem conteudo
  if (m.conversation) return m.conversation; // Texto simples
  if (m.extendedTextMessage && m.extendedTextMessage.text) return m.extendedTextMessage.text; // Texto formatado/citado
  if (m.imageMessage && m.imageMessage.caption) return m.imageMessage.caption; // Legenda de foto
  if (m.videoMessage && m.videoMessage.caption) return m.videoMessage.caption; // Legenda de video
  if (m.documentMessage && m.documentMessage.caption) return m.documentMessage.caption; // Legenda de documento
  return ''; // Sem texto legivel
}

// Extrai o texto da mensagem citada quando houver resposta marcada
function extrairTextoCitado(m) {
  const ctx = pegarContexto(m); // Busca contexto da mensagem
  if (!ctx || !ctx.quotedMessage) return ''; // Sem mensagem citada
  const q = desembruhar(ctx.quotedMessage); // Desembrulha mensagem citada
  return extrairTextoDeConteudo(q); // Retorna texto da mensagem citada
}

module.exports = {
  normalizarTexto,
  citadaEhPerguntaOuPedido,
  pegarContextoDeObjeto,
  colocarContextoSeFaltar,
  desembruhar,
  pegarContexto,
  contextoEhEncaminhada,
  ehEncaminhada,
  extrairTextoDeConteudo,
  extrairTextoCitado
};
