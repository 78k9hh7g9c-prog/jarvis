// core/fluxos/audio-musica.js
// Audio/musica: letra, identificada, Shazam no fluxo e pacote de audio.
const { juntarComTeto, normalizarLimiteBytes, ehArquivoGrandeDemais } = require('../../servicos/download-limitado'); // Teto durante o download
const { envolverDadoExterno } = require('../regras/dado-externo'); // Transcricao: dado, nao ordem
const { aplicarTravaSaidaUnica } = require('../regras/invariantes'); // Trava unica de saida
const { ERRO_BUSCA_MUSICA, ERRO_BUSCA_LETRA, ERRO_TRANSCREVER_MUSICA, QUER_TRADUZIDA, MANDA_AUDIO_OUVIR, ERRO_OUVIR_AUDIO, AVISO_TRANSCRICAO_LETRA, JA_PORTUGUES_LETRA, ACHEI_OPCOES_LETRA } = require('../conversa/mensagens'); // Mensagens prontas num lugar so

// Teto padrao de quem baixa sem limite proprio: o maior uso legitimo
// do baixarBufferDocumento compartilhado e o livro (100 MB, fluxo de
// leitura). Audio passa o teto dele (25 MB) explicitamente abaixo.
const LIMITE_PADRAO_BUFFER_BYTES = 100 * 1024 * 1024;
const LIMITE_PADRAO_AUDIO_BYTES = 25 * 1024 * 1024; // Igual servicos/audio.js

function criarFluxoAudioMusica(deps) {
  const { busca, letraMod, audioMod, fotoServico, errosMod, downloads, logChamada, llm, responder, enviarMidiasBaixadas, enviarTextoEmPartes: enviarTextoEmPartesBruto, salvarTrocaCurta, definirPendente, pendentesDownload, chavePendente, textoUtil, pendenteDownloadExpirou, identificarMod } = deps;
  // Letra/transcricao/resumo/traducao de audio passam pela mesma
  // trava unica da conversa (identidade/link/segredo), sem copiar.
  const enviarTextoEmPartes = (sock, dados, texto, msgOriginal) =>
    enviarTextoEmPartesBruto(sock, dados, aplicarTravaSaidaUnica(texto), msgOriginal);
  const musicasIdentificadas = new Map();
  const EXPIRACAO_MUSICA_IDENTIFICADA_MS = 5 * 60 * 60 * 1000;
  const audiosRecentes = new Map(); // Ultimo audio de musica por chat (janela, so RAM)
  const EXPIRACAO_AUDIO_RECENTE_MS = 2 * 60 * 60 * 1000;
  return { pegarMsgFotoCitada, ehDocumentoAudio, desembrulharDocumento, pegarMsgAudioAlvo, baixarBufferDocumento, resolverNomeMusicaDaFoto, buscarOpcoesMidiaPorNome, enviarLetra, registrarMusicaIdentificada, pegarMusicaIdentificada, limparMusicaIdentificada, registrarAudioRecente, pegarAudioRecente, ehAudioMusicaSemPedido, temPossivelComandoVozPara, baixarETranscreverAudio, amostraTranscricao, enviarLetraDaIdentificada, baixarIdentificada, tratarPedidoAudio, alvoTraduzMusica, temPendenteDownloadPara, tratarIdentificarMusica, tratarLetraPorNome };

// Extrai mensagem de foto citada caso o usuario tenha respondido a uma imagem
function pegarMsgFotoCitada(msgOriginal) {
  try {
    const m = (msgOriginal && msgOriginal.message) || {}; // Objeto da mensagem
    const ctx = m.extendedTextMessage && m.extendedTextMessage.contextInfo
      ? m.extendedTextMessage.contextInfo
      : m.imageMessage && m.imageMessage.contextInfo
      ? m.imageMessage.contextInfo
      : m.videoMessage && m.videoMessage.contextInfo
      ? m.videoMessage.contextInfo
      : null; // Localiza contextInfo onde houver
    const q = ctx && ctx.quotedMessage ? ctx.quotedMessage : null; // Mensagem citada
    if (q && q.imageMessage) return { key: msgOriginal.key, message: q }; // Retorna estrutura compativel com foto
  } catch {}
  return null; // Nenhuma foto citada encontrada
}

// Documento que e audio (MP3 mandado como arquivo): mimetype ou extensao.
function ehDocumentoAudio(doc) {
  if (!doc) return false;
  const mime = String(doc.mimetype || '').toLowerCase();
  if (mime.startsWith('audio/')) return true;
  return /\.(mp3|ogg|opus|wav|m4a|aac|flac)$/i.test(String(doc.fileName || ''));
}

function desembrulharDocumento(m) {
  if (!m) return null;
  if (m.documentMessage) return m.documentMessage;
  const comLegenda = m.documentWithCaptionMessage;
  if (comLegenda && comLegenda.message && comLegenda.message.documentMessage) {
    return comLegenda.message.documentMessage;
  }
  return null;
}

// Audio alvo do "que musica e essa?": audio/documento-audio da propria
// mensagem (legenda) ou citado (respondeu marcando o audio).
function pegarMsgAudioAlvo(msgOriginal) {
  try {
    const m = (msgOriginal && msgOriginal.message) || {};
    if (m.audioMessage) {
      return { msg: msgOriginal, mimetype: m.audioMessage.mimetype || 'audio/ogg', nomeArquivo: 'audio.ogg', duracao: m.audioMessage.seconds || m.audioMessage.duration || 0, ptt: Boolean(m.audioMessage.ptt) };
    }
    const docProprio = desembrulharDocumento(m);
    if (docProprio && ehDocumentoAudio(docProprio)) {
      return {
        msg: { key: msgOriginal.key, message: { documentMessage: docProprio } },
        mimetype: docProprio.mimetype || '',
        nomeArquivo: docProprio.fileName || 'musica.mp3'
      };
    }
    const ctx = (m.extendedTextMessage && m.extendedTextMessage.contextInfo) ||
      (m.documentMessage && m.documentMessage.contextInfo) ||
      (m.imageMessage && m.imageMessage.contextInfo) ||
      (m.audioMessage && m.audioMessage.contextInfo) || null;
    const q = ctx && ctx.quotedMessage ? ctx.quotedMessage : null;
    if (q && q.audioMessage) {
      return { msg: { key: msgOriginal.key, message: q }, mimetype: q.audioMessage.mimetype || 'audio/ogg', nomeArquivo: 'audio.ogg', duracao: q.audioMessage.seconds || q.audioMessage.duration || 0, ptt: Boolean(q.audioMessage.ptt) };
    }
    const docCitado = desembrulharDocumento(q);
    if (docCitado && ehDocumentoAudio(docCitado)) {
      return {
        msg: { key: msgOriginal.key, message: { documentMessage: docCitado } },
        mimetype: docCitado.mimetype || '',
        nomeArquivo: docCitado.fileName || 'musica.mp3'
      };
    }
  } catch {}
  return null;
}

// Audio de musica (nao nota de voz): arquivo/MP3, ptt falso, ou longo/
// encaminhado sem ptt confirmado. Nota de voz de verdade (ptt) nunca
// entra aqui, mesmo longa: pergunta por voz continua sendo ouvida.
function ehAlvoAudioMusica(dados, alvo) {
  if (!alvo) return false;
  if (alvo.ptt === false) return true;
  if (alvo.nomeArquivo && alvo.nomeArquivo !== 'audio.ogg') return true;
  if (alvo.ptt !== true && (Number(alvo.duracao) > 60 || (dados && dados.encaminhada))) return true;
  return false;
}

// Audio de musica que chegou na janela: "transcreve a letra dessa
// musica" logo depois (sem citar) e ESSE audio. So RAM, 2h, por chat
// (igual janela das 10: em grupo outra pessoa pode pedir chamando ele).
function registrarAudioRecente(dados, msgOriginal) {
  if (!dados || !dados.chatId || !msgOriginal) return false;
  const alvo = pegarMsgAudioAlvo(msgOriginal);
  if (!ehAlvoAudioMusica(dados, alvo)) return false;
  audiosRecentes.set(dados.chatId, { alvo, criadoEm: Date.now() });
  return true;
}

function pegarAudioRecente(dados) {
  if (!dados || !dados.chatId) return null;
  const recente = audiosRecentes.get(dados.chatId);
  if (!recente) return null;
  if (Date.now() - recente.criadoEm > EXPIRACAO_AUDIO_RECENTE_MS) {
    audiosRecentes.delete(dados.chatId);
    return null;
  }
  return recente.alvo;
}

// Musica mandada sozinha, sem pedido no texto: guarda pra janela e
// silencio. Sem isso ela caia como "comando de voz"/conversa e ele
// perguntava formato (audio ou texto) alem da resposta ao pedido
// seguinte: duas respostas pra um pedido so (print 20:28).
function ehAudioMusicaSemPedido(dados, msgOriginal) {
  if (!dados || String(dados.texto || '').trim()) return false;
  const m = (msgOriginal && msgOriginal.message) || {};
  if (!m.audioMessage && !desembrulharDocumento(m)) return false;
  return ehAlvoAudioMusica(dados, pegarMsgAudioAlvo(msgOriginal));
}

function limiteBytesAudio() {
  return normalizarLimiteBytes(audioMod && audioMod.LIMITE_BYTES_AUDIO,
    LIMITE_PADRAO_AUDIO_BYTES);
}

// Baixa midia do WhatsApp em fluxo ('stream') com teto: estourou,
// aborta sem guardar o resto. Sem limite informado vale o padrao de
// 100 MB (livro/documento); fluxo de audio passa 25 MB.
async function baixarBufferDocumento(sock, msg, limiteBytes) {
  if (!sock || typeof sock.downloadMediaMessage !== 'function') return null;
  const teto = normalizarLimiteBytes(
    limiteBytes && typeof limiteBytes === 'object' ? limiteBytes.limiteBytes : limiteBytes,
    LIMITE_PADRAO_BUFFER_BYTES);
  const bruto = await sock.downloadMediaMessage(msg, 'stream');
  return juntarComTeto(bruto, teto);
}

// "manda a letra dessa musica" + print: le titulo/artista da foto
// (mensagem ou citada) antes de buscar. Nome explicito na legenda
// vence a foto: quem chama so usa isto quando o nome veio vazio
// ("dessa/essa" sozinho nao e nome de musica).
async function resolverNomeMusicaDaFoto(sock, dados, msgOriginal) {
  const msgFotoCitada = !dados.temFoto ? pegarMsgFotoCitada(msgOriginal) : null;
  const msgParaFoto = dados.temFoto ? msgOriginal : msgFotoCitada;
  if (!msgParaFoto) return { nome: '', tinhaFoto: false };
  if (!fotoServico || typeof fotoServico.identificarMusicaNaFoto !== 'function') {
    return { nome: '', tinhaFoto: true };
  }
  try {
    const achada = await fotoServico.identificarMusicaNaFoto(sock, msgParaFoto);
    return { nome: (achada && achada.nome) || '', tinhaFoto: true };
  } catch (e) {
    if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-foto-musica', e, { fatal: true });
    return { nome: '', tinhaFoto: true };
  }
}
// Busca midia por nome: devolve o resultado completo (certeza/opcoes/erro).
// Musica: a busca so descobre o videoId; o MP3 quem gera e a API MP3 do env.
async function buscarOpcoesMidiaPorNome(nome, tipo) {
  if (!busca || !nome) return { opcoes: [] };
  if (tipo === 'musica' && typeof busca.buscarMusica === 'function') {
    return await busca.buscarMusica(nome);
  }
  if (typeof busca.buscarVideo === 'function') {
    return await busca.buscarVideo(nome);
  }
  return { opcoes: [] };
}

// Letra da escolhida: so texto, nunca audio. Com pedido de traducao,
// manda direto traduzida (ou avisa que ja e portugues). Sem pedido e
// em outro idioma, oferece traducao com pendente pra responder "sim".
async function enviarLetra(sock, dados, msgOriginal, escolhida, querTraducao, chave) {
  const resultado = await letraMod.obterLetra(escolhida);
  if (!resultado || resultado.erro) {
    await responder(sock, dados, (resultado && resultado.erro) ||
      ERRO_TRANSCREVER_MUSICA, msgOriginal);
    return;
  }
  const cabecalho = '*' + resultado.titulo + '*\n' +
    AVISO_TRANSCRICAO_LETRA;
  if (querTraducao) {
    if (resultado.ehPortugues) {
      await enviarTextoEmPartes(sock, dados,
        JA_PORTUGUES_LETRA + cabecalho + resultado.texto, msgOriginal);
      salvarTrocaCurta(dados, 'Letra de ' + resultado.titulo + ' (já em português)');
      return;
    }
    try {
      const traducao = await letraMod.traduzirParaPortugues(resultado.texto, resultado.titulo);
      const tituloTraduzido = (traducao && traducao.titulo) || resultado.titulo;
      const textoTraduzido = typeof traducao === 'string' ? traducao : traducao.texto;
      await enviarTextoEmPartes(sock, dados,
        '*' + tituloTraduzido + '* (traduzida pra português)\n' +
        AVISO_TRANSCRICAO_LETRA + textoTraduzido, msgOriginal);
      salvarTrocaCurta(dados, 'Letra traduzida de ' + resultado.titulo);
      return;
    } catch (e) {
      if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-letra-traducao', e, { fatal: true });
      await enviarTextoEmPartes(sock, dados,
        'Não consegui traduzir agora, vai a original. ☺️🎶\n' + cabecalho + resultado.texto, msgOriginal);
      salvarTrocaCurta(dados, 'Letra de ' + resultado.titulo);
      return;
    }
  }
  await enviarTextoEmPartes(sock, dados, cabecalho + resultado.texto, msgOriginal);
  salvarTrocaCurta(dados, 'Letra de ' + resultado.titulo);
  if (resultado.ehPortugues === false) {
    definirPendente(pendentesDownload, chave, {
      aguardandoTraducaoLetra: true,
      titulo: resultado.titulo,
      texto: resultado.texto,
      criadoEm: Date.now()
    });
    await responder(sock, dados, QUER_TRADUZIDA, msgOriginal);
  }
}

// --- Pacote de audio: transcrever/resumir/traduzir o audio citado,
// continuar a musica identificada e comando/pergunta por voz ---

// Ultima musica identificada por chat+remetente (so RAM, 5h): depois do
// "e Amor Traumatizado", "manda a letra/baixa ela/transcreve essa"
// citando a resposta dele sabe de qual musica se trata.

function registrarMusicaIdentificada(dados, info) {
  if (!dados || !info || !info.titulo) return;
  musicasIdentificadas.set(chavePendente(dados), { ...info, criadoEm: Date.now() });
}

function pegarMusicaIdentificada(dados) {
  if (!dados) return null;
  const chave = chavePendente(dados);
  const info = musicasIdentificadas.get(chave);
  if (!info) return null;
  if (Date.now() - info.criadoEm > EXPIRACAO_MUSICA_IDENTIFICADA_MS) {
    musicasIdentificadas.delete(chave);
    return null;
  }
  return info;
}

function limparMusicaIdentificada(dados) {
  musicasIdentificadas.delete(chavePendente(dados));
}

// Audio de voz curto sem texto: candidato a comando/pergunta por voz.
// Em grupo ele entra mesmo sem chamada escrita; quem decide e a
// transcricao (so age se comecar chamando ele).
function temPossivelComandoVozPara(dados) {
  if (!dados || !dados.temAudio || String(dados.texto || '').trim()) return false;
  if (dados.audioPtt === false) return false; // Musica/arquivo nao e voz
  if (dados.encaminhada) return false; // Encaminhada nao e comando pra ele
  if (dados.audioPtt !== true && Number(dados.duracaoAudio) > 60) return false; // Longo sem ptt: musica
  const segundos = Number(dados.duracaoAudio) || 0;
  // Grupo: so voz curta confirmada (ptt) e so age se chamar ele.
  // PV: tudo e pra ele resolver, sem citar e sem chamar pelo nome.
  if (dados.ehGrupo && (dados.audioPtt !== true ||
      !(segundos > 0 && segundos <= (audioMod ? audioMod.LIMITE_SEGUNDOS_VOZ : 60)))) return false;
  return true;
}

// Baixa o audio alvo, confere limites honestos e transcreve (Whisper).
// Buffer bruto morre aqui: so o texto volta.
async function baixarETranscreverAudio(sock, alvoAudio, limiteSegundos) {
  if (!alvoAudio) return { erro: MANDA_AUDIO_OUVIR };
  if (audioMod) {
    const limite = audioMod.conferirLimitesAudio({
      segundos: alvoAudio.duracao || 0,
      limiteSegundos: limiteSegundos || audioMod.LIMITE_SEGUNDOS_AUDIO
    });
    if (!limite.ok) return { erro: limite.aviso, motivo: limite.motivo };
  }
  let buffer = null;
  try { buffer = await baixarBufferDocumento(sock, alvoAudio.msg, limiteBytesAudio()); } catch (e) {
    if (ehArquivoGrandeDemais(e) && audioMod) {
      // Estourou durante o download: mesmo aviso honesto de antes.
      const limite = audioMod.conferirLimitesAudio({ bytes: limiteBytesAudio() + 1 });
      return { erro: limite.aviso, motivo: limite.motivo };
    }
    if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-audio-download', e, { fatal: true });
  }
  if (!buffer || !buffer.length) {
    return { erro: 'Não consegui baixar esse áudio. Manda de novo. 🙄', motivo: 'download' };
  }
  if (audioMod) {
    const limite = audioMod.conferirLimitesAudio({ bytes: buffer.length });
    if (!limite.ok) { buffer = null; return { erro: limite.aviso, motivo: limite.motivo }; }
  }
  try {
    const transcricao = await letraMod.transcreverAudio(buffer, alvoAudio.nomeArquivo);
    const textoOuvido = String((transcricao && transcricao.texto) || '').trim();
    // Transcricao vazia/confusa (sem letra nenhuma): pede pra repetir,
    // nunca vira pergunta factual sem assunto recusando por fonte.
    if (!/\p{L}/u.test(textoOuvido)) {
      return { erro: 'Não entendi esse áudio. Repete pra mim ou manda em texto que eu respondo. 🙄', motivo: 'transcricao-vazia' };
    }
    return { texto: textoOuvido, idioma: transcricao.idioma };
  } catch (e) {
    if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-audio-transcrever', e, { fatal: true });
    if (/transcricao vazia/i.test(String((e && e.message) || ''))) {
      return { erro: 'Não entendi esse áudio. Repete pra mim ou manda em texto que eu respondo. 🙄', motivo: 'transcricao-vazia' };
    }
    return { erro: ERRO_OUVIR_AUDIO, motivo: 'transcricao' };
  } finally {
    buffer = null; // bruto nao fica guardado
  }
}

function amostraTranscricao(texto, teto) {
  const limpo = String(texto || '').trim();
  if (limpo.length <= teto) return limpo;
  const metade = Math.floor(teto / 2);
  return limpo.slice(0, metade) + '\n[...trecho do meio omitido...]\n' + limpo.slice(-metade);
}


// Letra ouvida do proprio audio (transcricao), com traducao se pedida
// e oferta de traducao se veio em outro idioma. Aviso honesto sempre:
// pode ter erro de ouvido, e sem titulo diz que nao identificou.
async function enviarTranscricaoComoLetra(sock, dados, msgOriginal, titulo, ouvida, querTraducao, chave, avisoExtra) {
  const cabecalho = titulo
    ? '*' + titulo + '*\n' + (avisoExtra ? avisoExtra + '\n' : '') + AVISO_TRANSCRICAO_LETRA
    : (avisoExtra || '(não identifiquei a música; letra transcrita do áudio, pode ter erro de ouvido) ☺️🎶') + '\n\n';
  const ehPt = letraMod.detectarPortugues(ouvida.texto, ouvida.idioma);
  if (querTraducao && ehPt !== true) {
    try {
      const traducao = await letraMod.traduzirParaPortugues(ouvida.texto, titulo || 'Música');
      const tituloTraduzido = (traducao && traducao.titulo) || titulo;
      const textoTraduzido = typeof traducao === 'string' ? traducao : traducao.texto;
      await enviarTextoEmPartes(sock, dados,
        (tituloTraduzido ? '*' + tituloTraduzido + '* (traduzida pra português)\n' : '') +
        AVISO_TRANSCRICAO_LETRA + textoTraduzido, msgOriginal);
      salvarTrocaCurta(dados, 'Letra traduzida de ' + (titulo || 'musica do audio'));
      return true;
    } catch (e) {
      if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-audio-letra-traducao', e, { fatal: true });
    }
  }
  await enviarTextoEmPartes(sock, dados,
    (querTraducao && ehPt === true ? JA_PORTUGUES_LETRA : '') + cabecalho + ouvida.texto,
    msgOriginal);
  salvarTrocaCurta(dados, 'Letra de ' + (titulo || 'musica do audio'));
  if (!querTraducao && ehPt === false) {
    definirPendente(pendentesDownload, chave, {
      aguardandoTraducaoLetra: true, titulo: titulo || 'Música', texto: ouvida.texto, criadoEm: Date.now()
    });
    await responder(sock, dados, QUER_TRADUZIDA, msgOriginal);
  }
  return true;
}

// "Transcreve a letra dessa musica" com o audio citado/recente:
// Shazam identifica e a letra vem da busca existente; nao identificou
// (ou busca sem certeza), transcreve o proprio audio como letra
// ouvida, avisando. Uma resposta so, sem pedir o nome.
async function tratarLetraDoAudio(sock, dados, msgOriginal, alvoAudio, querTraducao, chave) {
  if (audioMod) {
    const limite = audioMod.conferirLimitesAudio({
      segundos: alvoAudio.duracao || 0, limiteSegundos: audioMod.LIMITE_SEGUNDOS_AUDIO
    });
    if (!limite.ok) { await responder(sock, dados, limite.aviso, msgOriginal); return true; }
  }
  let buffer = null;
  try { buffer = await baixarBufferDocumento(sock, alvoAudio.msg, limiteBytesAudio()); } catch (e) {
    if (ehArquivoGrandeDemais(e) && audioMod) {
      const limite = audioMod.conferirLimitesAudio({ bytes: limiteBytesAudio() + 1 });
      await responder(sock, dados, limite.aviso, msgOriginal);
      return true;
    }
    if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-letra-audio-download', e, { fatal: true });
  }
  if (!buffer || !buffer.length) {
    await responder(sock, dados, 'Não consegui baixar esse áudio pra pegar a letra. Manda de novo. ☺️🎶', msgOriginal);
    return true;
  }
  if (audioMod) {
    const limite = audioMod.conferirLimitesAudio({ bytes: buffer.length });
    if (!limite.ok) { buffer = null; await responder(sock, dados, limite.aviso, msgOriginal); return true; }
  }
  try {
    let identificado = null;
    if (identificarMod && typeof identificarMod.identificarPorAudio === 'function') {
      try {
        identificado = await identificarMod.identificarPorAudio(buffer, {
          mimetype: alvoAudio.mimetype, nomeArquivo: alvoAudio.nomeArquivo
        });
      } catch (e) {
        if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-letra-audio-shazam', e, {});
      }
    }
    if (identificado && identificado.ok && identificado.titulo) {
      const titulo = identificado.titulo + (identificado.artista ? ' — ' + identificado.artista : '');
      registrarMusicaIdentificada(dados, {
        titulo: identificado.titulo, artista: identificado.artista || '', alvoAudio
      });
      const resultado = await buscarOpcoesMidiaPorNome(titulo, 'musica');
      if (resultado && resultado.certeza && resultado.escolhida) {
        await responder(sock, dados, 'É *' + titulo + '* ☺️🎶', msgOriginal);
        await enviarLetra(sock, dados, msgOriginal, resultado.escolhida, Boolean(querTraducao), chave);
        return true;
      }
      // Identificou mas a busca nao cravou: letra ouvida do audio,
      // sem lista de opcoes nem pedir nome de novo.
      const ouvida = await transcreverBufferComoLetra(buffer, alvoAudio);
      if (ouvida) {
        return await enviarTranscricaoComoLetra(sock, dados, msgOriginal, titulo, ouvida,
          querTraducao, chave, '(identifiquei a música, mas a letra vai transcrita do áudio)');
      }
      await responder(sock, dados, 'É *' + titulo + '*, mas não consegui pegar a letra dela agora. ☺️🎶', msgOriginal);
      return true;
    }
    const ouvida = await transcreverBufferComoLetra(buffer, alvoAudio);
    if (ouvida) {
      return await enviarTranscricaoComoLetra(sock, dados, msgOriginal, '', ouvida, querTraducao, chave);
    }
    await responder(sock, dados, 'Não identifiquei essa música e não consegui transcrever o áudio. Tenta um trecho com a parte cantada. ☺️🎶', msgOriginal);
    return true;
  } finally {
    buffer = null; // bruto nao fica guardado
  }
}

async function transcreverBufferComoLetra(buffer, alvoAudio) {
  try {
    const transcricao = await letraMod.transcreverAudio(buffer, alvoAudio.nomeArquivo);
    const texto = String((transcricao && transcricao.texto) || '').trim();
    if (!/\p{L}/u.test(texto)) return null;
    return { texto, idioma: transcricao.idioma };
  } catch (e) {
    if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-letra-audio-transcrever', e, {});
    return null;
  }
}

// Letra a partir do audio ja identificado: transcreve o proprio audio
// guardado; se ele nao baixar mais, busca pelo nome como sempre.
async function enviarLetraDaIdentificada(sock, dados, msgOriginal, info, querTraducao, chave) {
  const titulo = info.titulo + (info.artista ? ' — ' + info.artista : '');
  if (info.alvoAudio) {
    const ouvida = await baixarETranscreverAudio(sock, info.alvoAudio);
    if (!ouvida.erro && ouvida.texto) {
      const cabecalho = '*' + titulo + '*\n' + AVISO_TRANSCRICAO_LETRA;
      const ehPt = letraMod.detectarPortugues(ouvida.texto, ouvida.idioma);
      if (querTraducao && ehPt !== true) {
        try {
          const traducao = await letraMod.traduzirParaPortugues(ouvida.texto, titulo);
          const tituloTraduzido = (traducao && traducao.titulo) || titulo;
          const textoTraduzido = typeof traducao === 'string' ? traducao : traducao.texto;
          await enviarTextoEmPartes(sock, dados,
            '*' + tituloTraduzido + '* (traduzida pra português)\n' +
            AVISO_TRANSCRICAO_LETRA + textoTraduzido, msgOriginal);
          salvarTrocaCurta(dados, 'Letra traduzida de ' + titulo);
          return true;
        } catch (e) {
          if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-audio-letra-traducao', e, { fatal: true });
        }
      }
      await enviarTextoEmPartes(sock, dados,
        (querTraducao && ehPt === true ? JA_PORTUGUES_LETRA : '') + cabecalho + ouvida.texto,
        msgOriginal);
      salvarTrocaCurta(dados, 'Letra de ' + titulo);
      if (!querTraducao && ehPt === false) {
        definirPendente(pendentesDownload, chave, {
          aguardandoTraducaoLetra: true, titulo, texto: ouvida.texto, criadoEm: Date.now()
        });
        await responder(sock, dados, QUER_TRADUZIDA, msgOriginal);
      }
      return true;
    }
  }
  // Sem o audio guardado: busca pelo nome identificado, fluxo de sempre.
  const resultado = await buscarOpcoesMidiaPorNome(titulo, 'musica');
  if (resultado && resultado.certeza && resultado.escolhida) {
    await responder(sock, dados, 'Achei: ' + resultado.escolhida.titulo + ' ☺️🎶', msgOriginal);
    await enviarLetra(sock, dados, msgOriginal, resultado.escolhida, Boolean(querTraducao), chave);
    return true;
  }
  const opcoes = resultado && Array.isArray(resultado.opcoes) ? resultado.opcoes.slice(0, 3) : [];
  if (opcoes.length) {
    definirPendente(pendentesDownload, chave, {
      opcoes, tipo: 'musica', intencao: 'letra',
      querTraducao: Boolean(querTraducao), criadoEm: Date.now()
    });
    const lista = opcoes.map((o, i) => (i + 1) + '. ' + o.titulo +
      ((o.canal || o.duracaoTexto) ? ' — ' + [o.canal, o.duracaoTexto].filter(Boolean).join(' · ') : '')).join('\n');
    await responder(sock, dados, ACHEI_OPCOES_LETRA + lista + '\nResponde só o número.', msgOriginal);
    return true;
  }
  logChamada.marcarErroFatal('letra da identificada nao achada');
  await responder(sock, dados, 'Não consegui pegar a letra dessa agora. Tenta de novo daqui a pouco. ☺️🎶', msgOriginal);
  return true;
}

// "Baixa ela": mesma busca/certeza/opcoes do MP3 por nome, com o nome
// que a identificacao ja deu. Quem gera o MP3 e a API MP3 do env.
async function baixarIdentificada(sock, dados, msgOriginal, info, chave) {
  const titulo = info.titulo + (info.artista ? ' — ' + info.artista : '');
  const resultado = await buscarOpcoesMidiaPorNome(titulo, 'musica');
  if (resultado && resultado.erroBusca) {
    await responder(sock, dados, resultado.erro || ERRO_BUSCA_MUSICA, msgOriginal);
    return true;
  }
  if (resultado && resultado.certeza && resultado.escolhida) {
    await responder(sock, dados, 'Achei: ' + resultado.escolhida.titulo + ' 🤨', msgOriginal);
    const resDl = downloads ? await downloads.processarDownload('baixa musica ' + resultado.escolhida.link, '') : null;
    if (resDl && resDl.caminho) await enviarMidiasBaixadas(sock, dados, resDl, msgOriginal);
    else await responder(sock, dados, (resDl && resDl.erro) || 'Nao consegui baixar essa. Pede para minha dona checar o que houve.', msgOriginal);
    return true;
  }
  const opcoes = resultado && Array.isArray(resultado.opcoes) ? resultado.opcoes.slice(0, 3) : [];
  if (!opcoes.length) {
    await responder(sock, dados, 'Não achei essa pra baixar. Manda o nome certinho, com o artista se souber. 🤨', msgOriginal);
    return true;
  }
  definirPendente(pendentesDownload, chave, { opcoes, tipo: 'musica', criadoEm: Date.now() });
  const lista = opcoes.map((o, i) => (i + 1) + '. ' + o.titulo +
    ((o.canal || o.duracaoTexto) ? ' — ' + [o.canal, o.duracaoTexto].filter(Boolean).join(' · ') : '')).join('\n');
  await responder(sock, dados, 'Achei essas. Qual tu quer? 🤨\n' + lista + '\nResponde só o número.', msgOriginal);
  return true;
}

// "Traduz" solto depois da musica (recente/citada) ou "Esse"
// citando o audio de musica: alvo da letra traduzida, ou null.
function alvoTraduzMusica(dados, msgOriginal) {
  const tCurto = textoUtil.semNomeBot(textoUtil.normalizar(dados && dados.texto), '')
    .replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const alvoAudio = pegarMsgAudioAlvo(msgOriginal);
  const alvoMusica = (alvoAudio && ehAlvoAudioMusica(dados, alvoAudio))
    ? alvoAudio : pegarAudioRecente(dados);
  if (/^(traduz|traduzir|traducao|traduz (isso|essa|esse|ela|ele|ai)|traduz pra portugues|em portugues|pra portugues)$/.test(tCurto)) {
    return alvoMusica;
  }
  if (/^(esse|essa|isso|esse ai|essa ai)$/.test(tCurto) &&
      alvoAudio && ehAlvoAudioMusica(dados, alvoAudio)) return alvoAudio;
  return null;
}

// Pedidos sobre o audio (transcrever/resumir/traduzir) e continuacao
// da identificada. Retorna true se tratou. Nome explicito de outra
// musica nunca e roubado pelo contexto.
async function tratarPedidoAudio(sock, dados, msgOriginal, chave, instrucaoLinguagem, concluirAmpulheta) {
  if (!audioMod || !letraMod) return false;
  const alvoAudio = pegarMsgAudioAlvo(msgOriginal);
  const info = pegarMusicaIdentificada(dados);
  const nomeLimpo = busca && typeof busca.limparNome === 'function'
    ? busca.limparNome(dados.texto) : '';
  const semNomeExplicito = !nomeLimpo || ['letra', 'portugues', 'traduz', 'transcreve'].includes(nomeLimpo);

  // Continuacao da identificada vem primeiro: "transcreve essa musica"
  // citando a resposta dele e a letra DELA, nao pedido solto.
  if (info && semNomeExplicito) {
    const continuacao = audioMod.analisarContinuacaoMusica(dados.texto);
    if (continuacao) {
      if (continuacao.acao === 'baixar') {
        await baixarIdentificada(sock, dados, msgOriginal, info, chave);
      } else {
        await enviarLetraDaIdentificada(sock, dados, msgOriginal, info, continuacao.querTraducao, chave);
      }
      await concluirAmpulheta();
      return true;
    }
  }

  // "Traduz" solto logo depois da musica (recente na janela ou
  // citada) e "Esse" citando o audio: e a letra DELA traduzida --
  // Shazam + busca de letra, reserva transcrita e traduzida. Nunca
  // perguntar qual texto nem analisar faixa desconhecida (print).
  const alvoTraduz = alvoTraduzMusica(dados, msgOriginal);
  if (alvoTraduz) {
    await tratarLetraDoAudio(sock, dados, msgOriginal, alvoTraduz, true, chave);
    await concluirAmpulheta();
    return true;
  }

  // "Transcreve/manda a letra dessa musica" com audio citado ou
  // recente na janela: Shazam + busca de letra, reserva transcrita.
  // Nome explicito de outra musica vence e segue pra letra por nome.
  const pedidoLetraAudio = letraMod && typeof letraMod.analisarPedidoLetra === 'function'
    ? letraMod.analisarPedidoLetra(dados.texto) : null;
  if (pedidoLetraAudio) {
    const nomeLetra = typeof letraMod.extrairNomeLetra === 'function'
      ? letraMod.extrairNomeLetra(dados.texto, busca && busca.limparNome) : '';
    const alvoLetra = alvoAudio || pegarAudioRecente(dados);
    if (!nomeLetra && alvoLetra) {
      await tratarLetraDoAudio(sock, dados, msgOriginal, alvoLetra,
        Boolean(pedidoLetraAudio.querTraducao), chave);
      await concluirAmpulheta();
      return true;
    }
  }

  const pedido = audioMod.analisarPedidoAudio(dados.texto, Boolean(alvoAudio));
  if (!pedido) return false;
  // Sem audio alvo e sem contexto: nao e deste fluxo (letra/resumo de
  // estudo cuidam), a menos que aponte pro audio explicitamente.
  if (!alvoAudio) {
    if (/\b(audio|som|voz)\b/.test(textoUtil.normalizar(dados.texto))) {
      await responder(sock, dados, MANDA_AUDIO_OUVIR, msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    return false;
  }

  const ouvida = await baixarETranscreverAudio(sock, alvoAudio);
  if (ouvida.erro) {
    logChamada.marcarErroFatal('pedido de audio falhou: ' + (ouvida.motivo || 'erro'));
    await responder(sock, dados, ouvida.erro, msgOriginal);
    await concluirAmpulheta();
    return true;
  }

  if (pedido.acao === 'transcrever') {
    await enviarTextoEmPartes(sock, dados,
      '(transcrição do áudio, pode ter erro de ouvido) 🙄\n\n' + ouvida.texto, msgOriginal);
    salvarTrocaCurta(dados, 'Transcrição de áudio pedida');
  } else if (pedido.acao === 'resumir') {
    // Tarefa utilitaria: systemCurto sem personalidade (~990 tokens
    // a menos por chamada); qualidade/formato na instrucao curta e
    // emoji deterministico na saida, como sempre.
    const resumo = await llm.responder(
      envolverDadoExterno('transcricao-audio', amostraTranscricao(ouvida.texto, 12000)),
      '', { maxTokens: 700, dadoExterno: true, systemCurto: 'Resuma somente a transcricao recebida, em portugues brasileiro, direto ao ponto e sem markdown. Nao invente nada fora dela, nao complete trecho faltando, mantenha nomes e termos tecnicos exatamente como aparecem; transcricao confusa, diga isso em vez de chutar.' });
    await enviarTextoEmPartes(sock, dados, String(resumo || '').trim() + ' 🙄', msgOriginal);
    salvarTrocaCurta(dados, 'Resumo de áudio pedido');
  } else { // traduzir
    if (letraMod.detectarPortugues(ouvida.texto, ouvida.idioma) === true) {
      await enviarTextoEmPartes(sock, dados,
        'Esse áudio já tá em português. 🙄\n\n' + ouvida.texto, msgOriginal);
    } else {
      const traducao = await llm.responder(
        envolverDadoExterno('transcricao-audio', amostraTranscricao(ouvida.texto, 8000)),
        '', { maxTokens: 2500, dadoExterno: true, systemCurto: 'Traduza somente a transcricao recebida para portugues brasileiro, mantendo sentido, nomes e termos exatamente como estao. Nao invente trecho faltando, nao comente nem use markdown: devolva so a traducao.' });
      await enviarTextoEmPartes(sock, dados,
        '(tradução do áudio, pode ter erro de ouvido) 🙄\n\n' + String(traducao || '').trim(), msgOriginal);
    }
    salvarTrocaCurta(dados, 'Tradução de áudio pedida');
  }
  await concluirAmpulheta();
  return true;
}

// Resposta curta a pendente de download/letra ("2", "sim") entra mesmo
// sem chamar o bot no grupo, igual oferta de PV e ticker.
function temPendenteDownloadPara(dados) {
  if (!dados || !dados.ehGrupo) return false;
  const pendDl = pendentesDownload.get(chavePendente(dados));
  if (!pendDl || pendenteDownloadExpirou(pendDl)) return false;
  const t = textoUtil.semNomeBot(textoUtil.normalizar(dados.texto), '').trim();
  if (pendDl.aguardandoTraducaoLetra) {
    return /^(sim|quero|manda|pode|traduz|nao|não|deixa)$/.test(t) || /\btraduz/.test(t);
  }
  if (Array.isArray(pendDl.opcoes) && pendDl.opcoes.length) {
    return /^[123]$/.test(t) || /^(primeira|segunda|terceira|nenhuma|nenhum)$/.test(t);
  }
  return false;
}
async function tratarIdentificarMusica(ctx) {
  let { sock, dados, msgOriginal, chave, explicitoForaModulo, concluirAmpulheta } = ctx;
    // "Que musica e essa?" citando audio/MP3 ou na legenda: Shazam
    // reconhece pela melodia; nao achou, tenta pela letra transcrita.
    try {
      if (!explicitoForaModulo && identificarMod && identificarMod.ehPedidoIdentificar(dados.texto)) {
        const alvoAudio = pegarMsgAudioAlvo(msgOriginal);
        if (!alvoAudio) {
          await responder(sock, dados,
            'Manda o áudio ou responde marcando ele que eu identifico a música. 🤨', msgOriginal);
          await concluirAmpulheta();
          return true; 
        }
        let bufferAudio = null;
        try { bufferAudio = await baixarBufferDocumento(sock, alvoAudio.msg, limiteBytesAudio()); } catch (e) {
          if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-identificar-download', e, { fatal: true });
        }
        if (!bufferAudio || !bufferAudio.length) {
          logChamada.marcarErroFatal('nao consegui baixar o audio pra identificar');
          await responder(sock, dados,
            'Não consegui baixar esse áudio pra identificar. Manda de novo. 🤨', msgOriginal);
          await concluirAmpulheta();
          return true; 
        }
        const identificado = await identificarMod.identificarPorAudio(bufferAudio, {
          mimetype: alvoAudio.mimetype,
          nomeArquivo: alvoAudio.nomeArquivo
        });
        if (identificado && identificado.ok) {
          registrarMusicaIdentificada(dados, {
            titulo: identificado.titulo, artista: identificado.artista || '', alvoAudio
          });
          const respostaId = 'É *' + identificado.titulo + '*' +
            (identificado.artista ? ' — ' + identificado.artista : '') + ' 🤨';
          salvarTrocaCurta(dados, respostaId);
          bufferAudio = null;
          await responder(sock, dados, respostaId, msgOriginal);
          await concluirAmpulheta();
          return true; 
        }
        // Fallback pela letra: transcreve e busca o trecho ouvido.
        let trechoOuvido = '';
        let provavel = null;
        try {
          if (letraMod && typeof letraMod.transcreverAudio === 'function' &&
              busca && typeof busca.buscarMusica === 'function') {
            const transcricao = await letraMod.transcreverAudio(bufferAudio, alvoAudio.nomeArquivo);
            trechoOuvido = identificarMod.extrairTrechoLetra(transcricao && transcricao.texto);
            if (trechoOuvido) {
              const achada = await busca.buscarMusica(trechoOuvido);
              const opcoes = (achada && Array.isArray(achada.opcoes)) ? achada.opcoes : [];
              if (achada && achada.certeza && achada.escolhida) provavel = achada.escolhida;
              else if (opcoes.length && !opcoes[0].penalidadeForte && Number(opcoes[0].pontos) >= 15) {
                provavel = opcoes[0];
              }
            }
          }
        } catch (e) {
          if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-identificar-letra', e, {});
        }
        bufferAudio = null; // bruto nao fica guardado
        logChamada.marcarErroFatal('nao identifiquei a musica: ' +
          ((identificado && identificado.motivo) || 'sem-match'));
        let respostaFalha;
        if (provavel) {
          registrarMusicaIdentificada(dados, {
            titulo: provavel.titulo, artista: provavel.canal || '', alvoAudio
          });
          respostaFalha = 'Não reconheci direto, mas pela letra que ouvi ("' + trechoOuvido +
            '") parece ser: *' + provavel.titulo + '*' +
            (provavel.canal ? ' — ' + provavel.canal : '') + ' 🤨';
        } else if (identificado && identificado.motivo === 'sem-assinatura') {
          respostaFalha = 'O reconhecimento de música não está ativo: falta assinar o plano ' +
            'grátis da Shazam na RapidAPI. Pede pra minha dona. 🤨';
        } else if (trechoOuvido) {
          respostaFalha = 'Não consegui identificar essa. O que ouvi foi: "' + trechoOuvido + '" 🤨';
        } else {
          respostaFalha = 'Não consegui identificar essa música. Tenta um trecho mais longo ou com a parte cantada. 🤨';
        }
        salvarTrocaCurta(dados, respostaFalha);
        await responder(sock, dados, respostaFalha, msgOriginal);
        await concluirAmpulheta();
        return true; 
      }
    } catch (e) {
      if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-identificar', e, { chatId: dados.chatId, fatal: true });
      await responder(sock, dados, 'Não consegui identificar essa música agora. Tenta de novo daqui a pouco. 🤨', msgOriginal);
      await concluirAmpulheta();
      return true; 
    }
  return false;
}

async function tratarLetraPorNome(ctx) {
  let { sock, dados, msgOriginal, chave, explicitoForaModulo, concluirAmpulheta } = ctx;
    // Letra por nome antes do download/LLM: mesmo esquema de busca,
    // certeza e opcoes do MP3, mas o usuario recebe so o texto.
    try {
      const pedidoLetra = !explicitoForaModulo && letraMod && typeof letraMod.analisarPedidoLetra === 'function'
        ? letraMod.analisarPedidoLetra(dados.texto)
        : null;
      if (pedidoLetra) {
        let nomeLetra = letraMod.extrairNomeLetra(dados.texto, busca && busca.limparNome);
        if (!nomeLetra) {
          // Audio citado/proprio vence foto e nome: e a musica dela.
          const alvoAudioLetra = pegarMsgAudioAlvo(msgOriginal);
          if (alvoAudioLetra) {
            await tratarLetraDoAudio(sock, dados, msgOriginal, alvoAudioLetra,
              Boolean(pedidoLetra.querTraducao), chave);
            await concluirAmpulheta();
            return true;
          }
          const daFoto = await resolverNomeMusicaDaFoto(sock, dados, msgOriginal);
          nomeLetra = daFoto.nome;
          if (!nomeLetra && !daFoto.tinhaFoto) {
            const recente = pegarAudioRecente(dados);
            if (recente) {
              await tratarLetraDoAudio(sock, dados, msgOriginal, recente,
                Boolean(pedidoLetra.querTraducao), chave);
              await concluirAmpulheta();
              return true;
            }
          }
          if (!nomeLetra) {
            // Resposta de falha com foto: [FIM] erro, nao ok.
            if (daFoto.tinhaFoto) logChamada.marcarErroFatal('nao consegui ler o nome da musica na foto');
            await responder(sock, dados, daFoto.tinhaFoto
              ? 'Não consegui ler o nome da música nessa foto. Manda o nome certinho, com o artista se souber. ☺️🎶'
              : 'Manda o nome da música que eu busco a letra. ☺️🎶', msgOriginal);
            await concluirAmpulheta();
            return true; 
          }
        }
        const resultadoLetra = await buscarOpcoesMidiaPorNome(nomeLetra, 'musica');
        if (resultadoLetra.erroBusca) {
          await responder(sock, dados, resultadoLetra.erro ||
            ERRO_BUSCA_LETRA, msgOriginal);
          await concluirAmpulheta();
          return true; 
        }
        if (resultadoLetra.certeza && resultadoLetra.escolhida) {
          await responder(sock, dados, 'Achei: ' + resultadoLetra.escolhida.titulo + ' ☺️🎶', msgOriginal);
          await enviarLetra(sock, dados, msgOriginal, resultadoLetra.escolhida,
            Boolean(pedidoLetra.querTraducao), chave);
          await concluirAmpulheta();
          return true; 
        }
        const opcoesLetra = Array.isArray(resultadoLetra.opcoes) ? resultadoLetra.opcoes.slice(0, 3) : [];
        if (!opcoesLetra.length) {
          await responder(sock, dados,
            'Não achei por esse nome. Manda o nome certinho, com o artista se souber. ☺️🎶', msgOriginal);
          await concluirAmpulheta();
          return true; 
        }
        definirPendente(pendentesDownload, chave, {
          opcoes: opcoesLetra,
          tipo: 'musica',
          intencao: 'letra',
          querTraducao: Boolean(pedidoLetra.querTraducao),
          criadoEm: Date.now()
        });
        const listaLetra = opcoesLetra.map((o, i) => {
          const extras = [o.canal, o.duracaoTexto].filter(Boolean).join(' · ');
          return (i + 1) + '. ' + o.titulo + (extras ? ' — ' + extras : '');
        }).join('\n');
        await responder(sock, dados,
          ACHEI_OPCOES_LETRA + listaLetra + '\nResponde só o número.', msgOriginal);
        await concluirAmpulheta();
        return true; 
      }
    } catch (e) {
      if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-letra', e, { chatId: dados.chatId, fatal: true });
      await responder(sock, dados, 'Não consegui pegar a letra agora. Tenta de novo daqui a pouco. ☺️🎶', msgOriginal);
      await concluirAmpulheta();
      return true; 
    }
  return false;
}


}

module.exports = { criarFluxoAudioMusica, LIMITE_PADRAO_BUFFER_BYTES, LIMITE_PADRAO_AUDIO_BYTES };
