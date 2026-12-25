// whatsapp/leitor.js
// Le a mensagem crua do WhatsApp, aplica filtros iniciais e devolve objeto padronizado.

const pessoasUtil = require('./pessoas'); // Nome de exibicao e mencoes sem LID cru
const pvMod = require('../core/conversa/pv'); // Pedido direto de continuar no PV
const chamadaMod = require('./chamada'); // Chamado de verdade x so citado (terceira pessoa)

let INICIO = Date.now(); // Marca o instante de inicializacao para ignorar mensagens antigas

// Define o timestamp inicial de referencia para filtrar mensagens anteriores ao arranque
function definirInicio(tempo) {
  INICIO = Number(tempo) || Date.now(); // Atualiza marco de tempo com fallback seguro
}

// Remove acentos e converte texto para minusculas para comparacoes internas
function normalizarTexto(t) {
  return String(t || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase(); // Padroniza sem acentos e em caixa baixa
}

// Verifica se uma palavra limpa comeca com o prefixo "jarv"
function palavraComecaComJarv(palavra) {
  const p = normalizarTexto(palavra)
    .replace(/^[^a-z0-9]+/, '')
    .replace(/[^a-z0-9]+$/, ''); // Remove pontuacao nas extremidades
  return p.startsWith('jarv'); // Checa prefixo do nome do bot
}

// Verifica se alguma palavra do texto chama pelo nome comecando com "jarv"
function chamouJarv(texto) {
  const palavras = String(texto || '').split(/\s+/).filter(Boolean); // Divide texto em palavras
  return palavras.some((p) => palavraComecaComJarv(p)); // Retorna verdadeiro se houver chamada ao bot
}

// Identifica se o texto e apenas uma reacao curta apos remover mencoes a "jarv"
function ehReacaoCurta(texto) {
  const semJarv = normalizarTexto(texto)
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .filter((p) => !palavraComecaComJarv(p))
    .join(' ')
    .trim(); // Remove pontuacao e palavras comecando com jarv

  const reacoes = [
    '', 'ok', 'beleza', 'blz', 'ta bom', 'valeu', 'obrigado', 'obrigada',
    'entendi', 'kkk', 'kkkk', 'kkkkk', 'sim', 'nao', 'oi', 'opa'
  ]; // Lista original de reacoes curtas
  return reacoes.includes(semJarv); // Confere correspondencia na lista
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

// Extrai apenas os digitos numericos de um JID ou LID do WhatsApp
function normalizarNumero(jid) {
  if (!jid) return ''; // JID vazio
  let parte = String(jid).split('@')[0]; // Remove sufixo de dominio
  parte = parte.split(':')[0]; // Remove sufixo de dispositivo
  return parte.replace(/\D/g, ''); // Mantem apenas digitos
}

// Retorna os 4 primeiros digitos de um numero para checagem de mencao numerica
function primeirosDigitos(numero) {
  return String(numero || '').replace(/\D/g, '').slice(0, 4); // Extrai prefixo de 4 digitos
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

// Infere o tamanho desejado da resposta a partir do texto e da duracao do audio
function detectarTamanho(texto, temAudio, duracaoAudio) {
  const t = normalizarTexto(texto); // Normaliza texto para busca de comandos
  if (
    t.includes('resumido') ||
    t.includes('bem resumido') ||
    t.includes('so o basico') ||
    t.includes('curto') ||
    t.includes('rapido') ||
    t.includes('o que e') ||
    t.includes('qual e o preco') ||
    t.includes('que horas')
  ) {
    return 'curto'; // Resposta direta/curta
  }
  if (
    t.includes('detalha') ||
    t.includes('detalhado') ||
    t.includes('explica bem') ||
    t.includes('explica a estrutura') ||
    t.includes('completo') ||
    t.includes('faz sinopse') ||
    t.includes('le o primeiro capitulo')
  ) {
    return 'longo'; // Resposta mais extensa
  }
  if (temAudio) {
    if (duracaoAudio && duracaoAudio <= 5) return 'curto'; // Audio muito curto tende a pedido objetivo
    if (duracaoAudio && duracaoAudio >= 25) return 'longo'; // Audio longo tende a pedido mais completo
  }
  return 'medio'; // Tamanho padrao
}

// Le uma mensagem bruta do Baileys, aplica filtros e retorna objeto estruturado para o orquestrador
function lerMensagem(sock, msg, opcoes = {}) {
  if (!msg || !msg.key) return null; // Ignora estrutura invalida
  if (msg.key.fromMe) return null; // Ignora mensagens enviadas pelo proprio bot

  const chatId = msg.key.remoteJid || ''; // Identificador do chat
  if (
    !chatId ||
    chatId === 'status@broadcast' ||
    chatId.endsWith('@newsletter') ||
    chatId.endsWith('@broadcast')
  ) {
    return null; // Ignora status, canais e transmissao
  }

  const ts = Number(msg.messageTimestamp || 0) * 1000; // Timestamp em milissegundos
  if (INICIO && ts && ts < INICIO - 5000) return null; // Ignora mensagens anteriores ao inicio do bot

  const messageId = msg.key.id || ''; // ID da mensagem
  const ehGrupo = chatId.endsWith('@g.us'); // Identifica grupo
  const participant = msg.key.participant || ''; // Participante no grupo
  const participantAlt = msg.key.participantAlt || ''; // JID alternativo (PN se participant e LID, e vice-versa)
  const remoteJidAlt = msg.key.remoteJidAlt || ''; // JID alternativo no PV
  const remetente = participant || chatId; // Remetente efetivo
  const remetenteAlt = participantAlt || remoteJidAlt; // Forma alternativa do remetente
  const pushName = msg.pushName || ''; // Nome de exibicao de quem enviou
  const encaminhada = ehEncaminhada(msg.message || {}); // Etiqueta "Encaminhada" do WhatsApp
  const m = desembruhar(msg.message || {}); // Conteudo desembrulhado
  const textoBruto = extrairTextoDeConteudo(m); // Texto como veio (mencao vem como @<digitos>)
  const textoCitadoBruto = extrairTextoCitado(m); // Texto citado como veio

  const temFigurinha = !!m.stickerMessage; // Indica presenca de figurinha

  const ctx = pegarContexto(m); // Contexto de mencao/citacao
  const mencionados = (ctx && ctx.mentionedJid) || []; // Lista de JIDs mencionados
  const meuJid = sock && sock.user && sock.user.id ? sock.user.id : ''; // JID do bot
  const meuLid = sock && sock.user && sock.user.lid ? sock.user.lid : ''; // LID do bot
  const idsBot = [meuJid, meuLid].filter(Boolean); // IDs dele: alvo de boas-vindas nunca e ele mesmo
  const meuNumero = normalizarNumero(meuJid); // Numero do JID do bot
  const meuLidNumero = normalizarNumero(meuLid); // Numero do LID do bot
  const numeroEnv = normalizarNumero(process.env.BOT_NUMERO || ''); // Numero opcional via ambiente

  const primeirosMeu = primeirosDigitos(meuNumero); // Prefixo do numero principal
  const primeirosLid = primeirosDigitos(meuLidNumero); // Prefixo do LID
  const primeirosEnv = primeirosDigitos(numeroEnv); // Prefixo da variavel de ambiente

  const foiMarcado =
    mencionados.some((j) => {
      const n = normalizarNumero(j); // Numero mencionado
      return (meuNumero && n === meuNumero) || (meuLidNumero && n === meuLidNumero); // Confere mencao ao bot
    }) ||
    (primeirosMeu && textoBruto.includes(primeirosMeu)) ||
    (primeirosLid && primeirosLid !== primeirosMeu && textoBruto.includes(primeirosLid)) ||
    (primeirosEnv && primeirosEnv !== primeirosMeu && primeirosEnv !== primeirosLid && textoBruto.includes(primeirosEnv)); // Fallback por sequencia numerica

  const ehRespostaMarcada = !!(ctx && ctx.quotedMessage); // Indica se ha mensagem citada
  const idMensagemCitada = (ctx && ctx.stanzaId) || ''; // ID da mensagem citada
  const participanteCitado = (ctx && ctx.participant) || ''; // Autor da mensagem citada
  const participanteCitadoAlt = (ctx && ctx.participantAlt) || ''; // JID alternativo do autor citado

  // Pessoas conhecidas desta conversa: remetente (com pushName), autor
  // citado e mencionados. E daqui que saem nome de exibicao e mencao real;
  // JID/LID cru nao entra no texto que o LLM e a memoria leem.
  const pessoas = pessoasUtil.montarPessoas([
    { jids: [remetente, remetenteAlt], nome: pushName },
    { jids: [participanteCitado, participanteCitadoAlt], nome: '' },
    ...mencionados.map((j) => ({ jids: [j], nome: '' }))
  ]);
  const pessoaRemetente = pessoasUtil.acharPorNumero(pessoas, normalizarNumero(remetente));
  const nomeRemetente = (pessoaRemetente && pessoaRemetente.nome) || 'participante';
  const texto = pessoasUtil.sanitizarTextoParaLeitura(textoBruto, pessoas); // "@<lid>" vira "@Nome"
  const textoCitado = pessoasUtil.sanitizarTextoParaLeitura(textoCitadoBruto, pessoas);
  const numeroCitado = normalizarNumero(participanteCitado); // Numero do autor citado
  const numeroRemetente = normalizarNumero(remetente); // Numero do remetente atual

  const respondeuBotGrupo = !!(
    ehRespostaMarcada &&
    participanteCitado &&
    ((meuNumero && numeroCitado === meuNumero) ||
      (meuLidNumero && numeroCitado === meuLidNumero) ||
      participanteCitado === meuJid ||
      participanteCitado === meuLid)
  ); // Respondeu diretamente ao bot em grupo
  const respondeuBotPV = !!(
    !ehGrupo &&
    ehRespostaMarcada &&
    !(participanteCitado && numeroCitado === numeroRemetente)
  ); // Logica original de resposta marcada no privado
  const respondeuBot = respondeuBotGrupo || respondeuBotPV; // Marca resposta direcionada ao bot
  const pessoaCitada = pessoasUtil.acharPorNumero(pessoas, numeroCitado);
  const nomeAutorCitado = !ehRespostaMarcada ? ''
    : respondeuBot ? 'Jarves'
    : ((pessoaCitada && pessoaCitada.nome) || 'participante'); // Autor da citada, sem JID cru

  const temFoto = !!m.imageMessage; // Indica foto
  const temVideo = !!m.videoMessage; // Indica video
  const temAudio = !!m.audioMessage; // Indica audio
  const temDocumento = !!m.documentMessage; // Indica documento

  const msgCitada = ctx && ctx.quotedMessage ? desembruhar(ctx.quotedMessage) : null; // Mensagem citada desembrulhada
  const temFotoCitada = !!(msgCitada && msgCitada.imageMessage); // Indica foto na mensagem citada
  const temVideoCitada = !!(msgCitada && msgCitada.videoMessage); // Indica video na mensagem citada
  const temDocumentoCitado = !!(msgCitada && msgCitada.documentMessage); // Documento na citada (PDF pra resumir)
  const temAudioCitado = !!(msgCitada && msgCitada.audioMessage); // Audio citado (transcrever/resumir/identificar)

  // Audio de voz curto em grupo passa pra checagem de comando/pergunta
  // por voz: so age se a transcricao comecar chamando ele. Musica/audio
  // longo sem marcacao continua ignorado, conversa alheia nao dispara.
  const audioPtt = !!(m.audioMessage && m.audioMessage.ptt);
  const segundosAudio = (m.audioMessage && (m.audioMessage.seconds || m.audioMessage.duration)) || 0;
  const possivelVozGrupo = temAudio && audioPtt && segundosAudio > 0 && segundosAudio <= 60;
  if (temAudio && ehGrupo && !foiMarcado && !respondeuBot && !possivelVozGrupo) {
    // Audio sem chamar ele ainda entra na janela das 10 (silencio
    // total, foiChamado:false mais abaixo); sem janela, nem volta.
    if (!opcoes.paraJanela) {
      return null; // Em grupo, ignora audio que nao chama o bot
    }
  }

  const foiChamadoPorNome = chamouJarv(texto); // Verifica se o nome dele aparece no texto
  const chamouJarvFlag = foiChamadoPorNome || foiMarcado; // Nome ou marcacao (inclui fallback de digitos)
  const ehReacaoCurtaFlag = ehReacaoCurta(texto); // Marca reacao curta

  // Marcacao @ real (mentionedJid exato), sem o fallback de digitos.
  const mencaoReal = mencionados.some((j) => {
    const n = normalizarNumero(j);
    return (meuNumero && n === meuNumero) || (meuLidNumero && n === meuLidNumero);
  });

  // Porta unica do grupo: vocativo jarv*, @ real ao bot ou citar fala
  // dele com pedido/pergunta/continuacao. Sem isso, silencio total e
  // so janela das 10 — encaminhada ou nao, midia com legenda curta,
  // contexto quente ou pendente aberto nao chamam ele. Terceira
  // pessoa clara com o nome so reage 🙂; "nao e pra vc" cala tudo.
  let classificacao = null;
  try {
    const classificar = opcoes.classificadorChamada || chamadaMod.classificarChamada;
    classificacao = classificar({
      texto,
      textoCitado,
      ehGrupo,
      mencaoReal,
      respondeuBot,
      encaminhada,
      nomesConhecidos: pessoas.map((p) => p.nome),
      temMidia: temFoto || temVideo || temAudio || temDocumento || temFigurinha
    });
  } catch (e) {
    classificacao = null; // Fail-open abaixo
  }
  const nivelChamada = classificacao ? classificacao.nivel : 'sem-chamada';
  const motivoChamada = classificacao ? classificacao.motivo : 'classificacao-falhou';
  // Chamada de raiz, conferida aqui tambem: se a classificacao
  // falhar por dentro, so vocativo/@ real/citada dele com pedido
  // chamam — nome solto, citada sem pedido e "Aqui." nao ressuscitam.
  // O fallback de digitos (item 2, quieto) segue como estava, menos
  // em encaminhada, onde ja nao chamava.
  const chamadaRaiz = !!(chamadaMod.temVocativo(texto) || mencaoReal ||
    (respondeuBot && chamadaMod.pedidoNaCitacao(normalizarTexto(texto))));
  const fallbackDigitos = !!(!encaminhada && foiMarcado && !mencaoReal && !foiChamadoPorNome &&
    nivelChamada !== 'nao-e-pra-ele');
  let chamadoClassificado;
  if (!ehGrupo) {
    chamadoClassificado = true; // PV como hoje
  } else if (!classificacao) {
    chamadoClassificado = chamadaRaiz || fallbackDigitos;
  } else if (classificacao.chamado) {
    chamadoClassificado = true;
  } else if (fallbackDigitos && nivelChamada !== 'encaminhada-sem-chamada') {
    chamadoClassificado = true; // Fallback de digitos sem nome: como estava
  } else {
    chamadoClassificado = false;
  }
  const foiDirecionado = !ehGrupo || chamadoClassificado; // Indica direcionamento ao bot

  // Citado em terceira pessoa: nao responde texto, so reage 🙂.
  // Figurinha sem texto mantem o comportamento atual (🫶 direcionada).
  if (ehGrupo && classificacao && classificacao.reagir && !chamadoClassificado && !(temFigurinha && !texto)) {
    return {
      chatId, messageId, remetente, remetenteAlt, participant, participantAlt, quem: remetente,
      nomeRemetente, pessoas, mencionados, idsBot, timestamp: ts || Date.now(),
      texto, textoCitado, textoCitadoUso: textoCitado ? 'explicacao' : '',
      ehGrupo, foiMarcado, foiChamado: false, foiChamadoPorNome, chamouJarv: chamouJarvFlag,
      marcouBot: respondeuBot, respondeuBot, ehReacaoCurta: false,
      nivelChamada, motivoChamada, encaminhada,
      soReagir: true, reagirCom: '🙂', motivoReacao: 'citado-terceira-pessoa',
      temFoto, temFotoCitada, temVideoCitada, temVideo, temAudio, temDocumento, temDocumentoCitado, temFigurinha,
      duracaoAudio: 0, temLink: false, temLinkCitado: false, ehRespostaMarcada, idMensagemCitada, participanteCitado, nomeAutorCitado,
      tamanhoDesejado: 'curto', querContinuar: false, mandaNoPV: false, querVoz: false, querTexto: false, usarAudio: false,
      formatoIncerto: false, perguntarSeContinuaEmAudio: false
    }; // Retorna instrucao de apenas reagir 🙂 ao ser citado
  }

  if (temFigurinha && !texto && !(ehGrupo && !foiDirecionado && opcoes.paraJanela)) {
    if (!foiDirecionado) return null; // Sem janela, figurinha sem chamar nem volta
    return {
      chatId, messageId, remetente, remetenteAlt, participant, participantAlt, quem: remetente,
      nomeRemetente, pessoas, mencionados, idsBot, timestamp: ts || Date.now(),
      texto, textoCitado, textoCitadoUso: textoCitado ? 'explicacao' : '',
      ehGrupo, foiMarcado, foiChamado: false, foiChamadoPorNome, chamouJarv: chamouJarvFlag,
      marcouBot: respondeuBot, respondeuBot, ehReacaoCurta: true,
      nivelChamada, motivoChamada, encaminhada,
      soReagir: true, reagirCom: '🫶', motivoReacao: 'figurinha',
      temFoto, temFotoCitada, temVideoCitada, temVideo, temAudio, temDocumento, temDocumentoCitado, temFigurinha,
      duracaoAudio: 0, temLink: false, temLinkCitado: false, ehRespostaMarcada, idMensagemCitada, participanteCitado, nomeAutorCitado,
      tamanhoDesejado: 'curto', querContinuar: false, mandaNoPV: false, querVoz: false, querTexto: false, usarAudio: false,
      formatoIncerto: false, perguntarSeContinuaEmAudio: false
    }; // Retorna instrucao de apenas reagir com coracao
  }

  // Nome dele (ou chamada curta) citando uma pergunta/pedido: ele le a
  // citada como o pedido e responde, sem so reagir. Nome sozinho sem
  // citacao continua reacao curta, como a dona decidiu.
  const citadaEhPedido = ehReacaoCurtaFlag && foiDirecionado &&
    (foiChamadoPorNome || foiMarcado || !ehGrupo) &&
    citadaEhPerguntaOuPedido(textoCitado);
  // "Jarves, sim/nao" (ou sim/nao no PV) e resposta a pergunta/oferta
  // dele: entra no fluxo, nao vira so reacao. So nome/@ e saudacao
  // curta continuam 🫶.
  const respostaCurtaDirigida = ehReacaoCurtaFlag &&
    /^(jarv\w*[,! ]*)?(sim|nao)[.!]?$/.test(normalizarTexto(texto).trim()) &&
    (chamadaRaiz || !ehGrupo);
  if (ehReacaoCurtaFlag && foiDirecionado && !citadaEhPedido && !respostaCurtaDirigida) {
    return {
      chatId, messageId, remetente, remetenteAlt, participant, participantAlt, quem: remetente,
      nomeRemetente, pessoas, mencionados, idsBot, timestamp: ts || Date.now(),
      texto, textoCitado, textoCitadoUso: textoCitado ? 'explicacao' : '',
      ehGrupo, foiMarcado, foiChamado: false, foiChamadoPorNome, chamouJarv: chamouJarvFlag,
      marcouBot: respondeuBot, respondeuBot, ehReacaoCurta: true,
      nivelChamada, motivoChamada, encaminhada,
      soReagir: true, reagirCom: '🫶', motivoReacao: 'reacao',
      temFoto, temFotoCitada, temVideoCitada, temVideo, temAudio, temDocumento, temDocumentoCitado, temFigurinha,
      duracaoAudio: 0, temLink: false, temLinkCitado: false, ehRespostaMarcada, idMensagemCitada, participanteCitado, nomeAutorCitado,
      tamanhoDesejado: 'curto', querContinuar: false, mandaNoPV: false, querVoz: false, querTexto: false, usarAudio: false,
      formatoIncerto: false, perguntarSeContinuaEmAudio: false
    }; // Retorna instrucao de apenas reagir com coracao para reacao curta direcionada
  }

  const foiChamado = !ehGrupo ? true : (citadaEhPedido || chamadoClassificado); // Porta unica: so chamado de raiz processa em grupo

  if (ehGrupo && !foiChamado && !opcoes.paraJanela) {
    return null; // Em grupo, ignora mensagens nao direcionadas ao bot
  }
  // Com paraJanela, a mensagem nao direcionada volta marcada foiChamado:false
  // so para alimentar a janela situacional (ler as 10 ultimas e se situar).
  // Quem chama decide nao responder; guardar conversa alheia, nunca.

  const duracaoAudio = (m.audioMessage && (m.audioMessage.seconds || m.audioMessage.duration)) || 0; // Duracao do audio em segundos
  const temLink = /https?:\/\/[^\s]+/i.test(texto); // Indica URL no texto
  const temLinkCitado = /https?:\/\/[^\s]+/i.test(textoCitado); // Indica URL no texto citado
  const textoBaixo = normalizarTexto(texto); // Texto normalizado para flags de controle
  const tamanhoDesejado = detectarTamanho(texto, temAudio, duracaoAudio); // Tamanho estimado da resposta

  const querContinuar =
    textoBaixo.includes('continua') ||
    textoBaixo.includes('continuar') ||
    textoBaixo.includes('proxima pagina'); // Detecta pedido de continuacao

  const mandaNoPV = pvMod.pedidoDiretoPV(texto); // Pedido direto de continuar no PV

  const querTexto =
    textoBaixo.includes('responda em texto') ||
    textoBaixo.includes('manda em texto') ||
    textoBaixo.includes('em texto'); // Detecta preferencia explicita por texto

  const querVozBruto =
    textoBaixo.includes('manda por voz') ||
    textoBaixo.includes('por voz') ||
    textoBaixo.includes('em voz') ||
    textoBaixo.includes('manda em audio'); // Detecta pedido bruto por voz/audio

  const negouVoz =
    textoBaixo.includes('nao manda por voz') ||
    textoBaixo.includes('nao por voz') ||
    textoBaixo.includes('nao em voz'); // Detecta recusa explicita de voz

  const querVoz = querVozBruto && !querTexto && !negouVoz; // Confirma pedido valido de voz
  const formatoIncerto = !!temAudio && !querVoz && !querTexto; // Marca audio sem formato explicito
  const perguntarSeContinuaEmAudio = formatoIncerto && tamanhoDesejado === 'longo'; // Sinaliza pergunta de formato em resposta longa de audio

  const usarAudio = querTexto ? false : querVoz ? true : temAudio ? true : false; // Define uso final de audio

  return {
    chatId,
    messageId,
    remetente,
    remetenteAlt,
    participant,
    participantAlt,
    quem: remetente,
    nomeRemetente,
    pessoas,
    mencionados,
    idsBot,
    timestamp: ts || Date.now(),
    texto: citadaEhPedido ? textoCitado : texto,
    textoChamadaOriginal: citadaEhPedido ? texto : '',
    textoDaCitada: citadaEhPedido,
    textoCitado,
    textoCitadoUso: textoCitado ? 'explicacao' : '',
    ehGrupo,
    foiMarcado,
    foiChamado,
    foiChamadoPorNome,
    chamouJarv: chamouJarvFlag,
    marcouBot: respondeuBot,
    respondeuBot,
    ehReacaoCurta: ehReacaoCurtaFlag,
    nivelChamada,
    motivoChamada,
    encaminhada,
    soReagir: false,
    reagirCom: '',
    motivoReacao: '',
    temFoto,
    temFotoCitada,
    temVideoCitada,
    temVideo,
    temAudio,
    temAudioCitado,
    audioPtt,
    temDocumento,
    temDocumentoCitado,
    temFigurinha,
    duracaoAudio,
    temLink,
    temLinkCitado,
    ehRespostaMarcada,
    idMensagemCitada,
    participanteCitado,
    nomeAutorCitado,
    tamanhoDesejado,
    querContinuar,
    mandaNoPV,
    querVoz,
    querTexto,
    usarAudio,
    formatoIncerto,
    perguntarSeContinuaEmAudio
  }; // Retorna objeto completo para o orquestrador
}

module.exports = {
  lerMensagem,
  definirInicio,
  chamouJarv,
  palavraComecaComJarv,
  ehReacaoCurta,
  citadaEhPerguntaOuPedido,
  ehEncaminhada
};
