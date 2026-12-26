// core/fluxos/resumo-video.js
// Resumo de video (link YouTube/TikTok/Instagram ou video
// enviado/citado): baixa pelo download existente so pra ouvir,
// transcreve o audio (Whisper aceita o MP4 direto), capa entra pela
// visao quando tem thumbnail. Sem ffmpeg: sem fala, resume por
// titulo+capa dizendo isso. Bruto apagado sempre. Grupo so chega
// aqui chamado (porta unica do orquestrador).

const fs = require('fs');
const resumoVideo = require('../../servicos/resumo-video');
const buscaMidia = require('../../servicos/busca-midia');
const { normalizarTexto, semNomeBot } = require('../texto');

function criarFluxoResumoVideo(deps) {
  const { downloads, letraMod, llm, responder, enviarTextoEmPartes,
    salvarTrocaCurta, baixarBufferDocumento, fotoServico, errosMod } = deps;
  const videosRecentes = new Map(); // Ultimo video por chat (janela, so RAM)
  const EXPIRACAO_VIDEO_RECENTE_MS = 2 * 60 * 60 * 1000;
  return { tratarResumoVideo, registrarVideoRecente, pegarVideoRecente };

  function contextoCitada(msgOriginal) {
    const m = (msgOriginal && msgOriginal.message) || {};
    for (const chave of Object.keys(m)) {
      const ctx = m[chave] && m[chave].contextInfo;
      if (ctx && ctx.quotedMessage) return ctx.quotedMessage;
    }
    return null;
  }

  // Video alvo: o da mensagem (legenda), o citado, ou documento-video.
  function pegarVideoAlvo(dados, msgOriginal) {
    const m = (msgOriginal && msgOriginal.message) || {};
    const montar = (video, msg) => ({
      msg,
      duracao: Number(video.seconds || video.duration || 0),
      capa: video.jpegThumbnail ? Buffer.from(video.jpegThumbnail) : null,
      legenda: String(video.caption || '')
    });
    if (m.videoMessage) return montar(m.videoMessage, msgOriginal);
    const doc = m.documentMessage;
    if (doc && (/^video\//i.test(doc.mimetype || '') ||
        /\.(mp4|mov|webm|mkv)$/i.test(doc.fileName || ''))) {
      return { msg: msgOriginal, duracao: 0, capa: null, legenda: String(doc.caption || '') };
    }
    const citada = contextoCitada(msgOriginal);
    if (citada && citada.videoMessage) {
      return montar(citada.videoMessage, { key: msgOriginal.key, message: citada });
    }
    const docCitado = citada && citada.documentMessage;
    if (docCitado && (/^video\//i.test(docCitado.mimetype || '') ||
        /\.(mp4|mov|webm|mkv)$/i.test(docCitado.fileName || ''))) {
      return {
        msg: { key: msgOriginal.key, message: citada },
        duracao: 0, capa: null, legenda: String(docCitado.caption || '')
      };
    }
    return null;
  }

  // Video que chegou na janela (grupo sem chamar ele inclusive):
  // guarda so RAM por chat pra pedido seguinte chamando ("Jarves,
  // resume esse video") usar esse video sem precisar citar. Audio
  // de musica/nota de voz nao entra aqui (pegarVideoAlvo so video).
  function registrarVideoRecente(dados, msgOriginal) {
    if (!dados || !dados.chatId || !msgOriginal) return false;
    const m = (msgOriginal && msgOriginal.message) || {};
    if (!m.videoMessage && !m.documentMessage) return false;
    const alvo = pegarVideoAlvo(dados, msgOriginal);
    // So o video da propria mensagem vira recente, nao o citado.
    if (!alvo || alvo.msg !== msgOriginal) return false;
    videosRecentes.set(dados.chatId, { alvo, criadoEm: Date.now() });
    return true;
  }

  function pegarVideoRecente(dados) {
    if (!dados || !dados.chatId) return null;
    const recente = videosRecentes.get(dados.chatId);
    if (!recente) return null;
    if (Date.now() - recente.criadoEm > EXPIRACAO_VIDEO_RECENTE_MS) {
      videosRecentes.delete(dados.chatId);
      return null;
    }
    return recente.alvo;
  }

  async function descreverCapa(capa) {
    if (!capa || !capa.length || !fotoServico ||
        typeof fotoServico.descreverImagemBuffer !== 'function') return '';
    try {
      const descricao = await fotoServico.descreverImagemBuffer(capa,
        'Descreva literalmente esta capa de video: quem/o que aparece e ' +
        'qualquer texto escrito, exatamente como esta. Sem inventar detalhe.',
        { maxTokens: 220 });
      return String(descricao || '').trim();
    } catch { return ''; }
  }

  async function resumirComBase(sock, dados, msgOriginal, base) {
    const prompt = resumoVideo.montarPromptResumoVideo(base);
    const resumo = await llm.responder(prompt, '', { maxTokens: 600, semPersonalidade: true });
    const titulo = base.titulo ? '*' + base.titulo + '*\n' : '';
    await enviarTextoEmPartes(sock, dados,
      '🎬 ' + titulo + String(resumo || '').trim() + ' 🍿', msgOriginal);
    salvarTrocaCurta(dados, '[resumo de video] ' + (base.titulo || 'video'));
  }

  async function tratarResumoVideo(ctx) {
    const { sock, dados, msgOriginal, concluirAmpulheta } = ctx;
    registrarVideoRecente(dados, msgOriginal);
    const alvoProprio = pegarVideoAlvo(dados, msgOriginal);
    const recente = alvoProprio ? null : pegarVideoRecente(dados);
    const alvo = alvoProprio || recente;
    const link = resumoVideo.linkDeVideo(dados.texto, dados.textoCitado,
      (t) => buscaMidia.extrairLink(t));
    let pedido = resumoVideo.analisarPedidoResumoVideo(dados.texto, {
      temVideo: Boolean(alvo), temLinkVideo: Boolean(link)
    });
    // Video sozinho no PV (sem legenda/pedido): tudo no PV e pra ele
    // resolver, entao resume direto (fala + capa), sem instrucao de
    // "recebi teu audio". Grupo so chamando: sem chamar, silencio e
    // o video fica guardado acima pra pedido depois.
    const textoLimpo = String(dados.texto || '').trim();
    const soNomeBot = Boolean(textoLimpo) &&
      !semNomeBot(normalizarTexto(textoLimpo), ' ').replace(/[^a-z0-9\s]/g, ' ').trim();
    if (!pedido && alvoProprio && !link &&
        ((!dados.ehGrupo && !textoLimpo) ||
         (dados.ehGrupo && dados.foiChamado && soNomeBot))) {
      pedido = { acao: 'resumir-video', automatico: true };
    }
    if (!pedido) return false;
    if (!alvo && !link) {
      await responder(sock, dados,
        'Manda o video (ou o link dele) e pede "Jarves, resume esse video" que eu conto do que se trata. 🎬',
        msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    try {
      let titulo = '';
      let buffer = null;
      let capa = alvo ? alvo.capa : null;
      let pastaDownload = '';
      let arquivoResumo = null;
      try {
        if (alvo) {
          if (alvo.duracao > resumoVideo.LIMITE_SEGUNDOS_VIDEO) {
            await responder(sock, dados,
              'Esse video passa de 15 min, longo demais pra eu ouvir inteiro. Manda um trecho menor. 🙄',
              msgOriginal);
            await concluirAmpulheta();
            return true;
          }
          titulo = alvo.legenda.replace(/https?:\/\/\S+/g, '').trim().slice(0, 120);
          buffer = await baixarBufferDocumento(sock, alvo.msg);
        } else {
          // Link: baixa so pra ouvir (nunca manda o arquivo de
          // volta): audio MP3/menor qualidade, nunca 1080p.
          const resDl = downloads
            ? await downloads.processarDownload('baixa mp3 ' + link, '',
              { paraResumo: true }) : null;
          if (!resDl || resDl.erro || !resDl.arquivos || !resDl.arquivos.length) {
            await responder(sock, dados,
              'Nao consegui baixar esse video pra ouvir e resumir. Confere o link ou manda o video aqui. 🙄',
              msgOriginal);
            await concluirAmpulheta();
            return true;
          }
          pastaDownload = resDl.pasta || '';
          titulo = String(resDl.titulo || '').slice(0, 160);
          const arquivo = resDl.arquivos.find((a) => a.tipo === 'musica') ||
            resDl.arquivos.find((a) => a.tipo === 'video') || resDl.arquivos[0];
          arquivoResumo = arquivo;
          buffer = fs.readFileSync(arquivo.caminho);
        }
        if (!buffer || !buffer.length) {
          await responder(sock, dados,
            'Nao consegui baixar esse video pra resumir. Manda de novo. 🙄', msgOriginal);
          await concluirAmpulheta();
          return true;
        }
        if (buffer.length > resumoVideo.LIMITE_BYTES_VIDEO) {
          const descricaoCapa = await descreverCapa(capa);
          if (titulo || descricaoCapa) {
            await resumirComBase(sock, dados, msgOriginal,
              { titulo, transcricao: '', descricaoCapa, semFala: true });
          } else {
            await responder(sock, dados,
              'Esse video e grande demais pra eu ouvir (passa de 25 MB). Manda um trecho menor. 🙄',
              msgOriginal);
          }
          await concluirAmpulheta();
          return true;
        }
        let transcricao = '';
        try {
          const ouvida = await letraMod.transcreverAudio(buffer,
            'resumo.' + ((arquivoResumo && arquivoResumo.extensao) || 'mp4'));
          transcricao = String((ouvida && ouvida.texto) || '').trim();
        } catch (e) {
          if (!/transcricao vazia/i.test(String((e && e.message) || ''))) throw e;
        }
        buffer = null; // bruto morre aqui
        const semFala = !resumoVideo.temFala(transcricao);
        const descricaoCapa = await descreverCapa(capa); // fala + capa na base
        if (semFala && !titulo && !descricaoCapa) {
          await responder(sock, dados,
            'Esse video nao tem fala que eu consiga ouvir e nao achei capa/titulo pra me apoiar, entao nao vou inventar do que se trata. 🙄',
            msgOriginal);
          await concluirAmpulheta();
          return true;
        }
        await resumirComBase(sock, dados, msgOriginal, {
          titulo, transcricao: semFala ? '' : transcricao, descricaoCapa, semFala
        });
      } finally {
        buffer = null;
        capa = null;
        if (pastaDownload && downloads && downloads.apagarPasta) {
          downloads.apagarPasta(pastaDownload); // bruto apagado sempre
        }
      }
    } catch (e) {
      if (errosMod && errosMod.registrarErro) {
        errosMod.registrarErro('orquestrador-resumo-video', e, { fatal: true });
      }
      await responder(sock, dados,
        'Nao consegui resumir esse video agora. Tenta de novo daqui a pouco. 🙄', msgOriginal);
    }
    await concluirAmpulheta();
    return true;
  }
}

module.exports = { criarFluxoResumoVideo };
