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
const { aplicarTravaSaidaUnica } = require('../regras/invariantes'); // Trava unica de saida

function criarFluxoResumoVideo(deps) {
  const { downloads, letraMod, llm, responder, enviarTextoEmPartes,
    salvarTrocaCurta, baixarBufferDocumento, fotoServico, errosMod,
    definirPendente, apagarPendente, pendentesDownload,
    enviarMidiasBaixadas, falarTextoCurto } = deps;
  const videosRecentes = new Map(); // Ultimo video por chat (janela, so RAM)
  const linksRecentes = new Map(); // Ultimo link de video por chat (grupo sem chamar guarda)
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
      legenda: String(video.caption || ''),
      tituloMetadado: String(video.title || ''),
      nomeArquivo: ''
    });
    if (m.videoMessage) return montar(m.videoMessage, msgOriginal);
    const doc = m.documentMessage;
    if (doc && (/^video\//i.test(doc.mimetype || '') ||
        /\.(mp4|mov|webm|mkv)$/i.test(doc.fileName || ''))) {
      return { msg: msgOriginal, duracao: 0, capa: null, legenda: String(doc.caption || ''), tituloMetadado: String(doc.title || ''), nomeArquivo: String(doc.fileName || '') };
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
        duracao: 0, capa: null, legenda: String(docCitado.caption || ''),
        tituloMetadado: String(docCitado.title || ''),
        nomeArquivo: String(docCitado.fileName || '')
      };
    }
    return null;
  }

  // Video que chegou na janela (grupo sem chamar ele inclusive):
  // guarda so RAM por chat pra pedido seguinte chamando ("Jarves,
  // resume esse video") usar esse video sem precisar citar. Audio
  // de musica/nota de voz nao entra aqui (pegarVideoAlvo so video).
  function registrarVideoRecente(dados, msgOriginal) {
    if (!dados || !dados.chatId) return false;
    const linkRecente = resumoVideo.linkDeVideo(dados.texto, '',
      (t) => buscaMidia.extrairLink(t));
    if (linkRecente) {
      linksRecentes.set(dados.chatId, { link: linkRecente, criadoEm: Date.now() });
    }
    if (!msgOriginal) return Boolean(linkRecente);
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

  // Titulo limpo: rotulo interno do download ("midia-social") e
  // cabecalho generico do modelo ("Resumo do video") nunca saem.
  function limparTituloResumo(titulo) {
    const limpo = limparMarkdownWhatsApp(String(titulo || '').trim()
      .replace(/^\*+|\*+$/g, ''))
      .replace(/^midia[-_ ]social$/i, '')
      .replace(/^resumo do v[ií]deo:?$/i, '').trim();
    return limpo;
  }

  // Markdown do modelo -> WhatsApp: **negrito** vira *negrito*,
  // * solto/sem par sai, titulo sem asterisco sobrando.
  function limparMarkdownWhatsApp(texto) {
    let limpo = String(texto || '')
      .replace(/\*\*([^*\n]+)\*\*/g, '*$1*')
      .replace(/__([^_\n]+)__/g, '*$1*');
    // Asterisco solto: linha que abre e nao fecha, ou * no fim.
    limpo = limpo.split('\n').map((linha) => {
      const pares = (linha.match(/\*/g) || []).length;
      if (pares % 2 === 1) {
        // Remove o ultimo * sem par da linha.
        const idx = linha.lastIndexOf('*');
        linha = linha.slice(0, idx) + linha.slice(idx + 1);
      }
      return linha.replace(/\*\s*$/, '').replace(/^\*\s+/, '');
    }).join('\n');
    return limpo.replace(/\*\*/g, '').trim();
  }

  function limparResumoVideo(texto) {
    const semRotulo = (linha) => linha.trim()
      .replace(/^🎬\s*/, '').replace(/^\*+|\*+$/g, '').trim();
    const ehCabecalhoInterno = (linha) => {
      const l = semRotulo(linha);
      return /^midia[-_ ]social$/i.test(l) ||
        /^resumo do v[ií]deo(\s*\(whatsapp\))?\s*:?$/i.test(l) ||
        /^(t[ií]tulo|descri[cç][aã]o da capa|capa do v[ií]deo(\s*\(descri[cç][aã]o\))?|transcri[cç][aã]o do [aá]udio)\s*:/i.test(l);
    };
    const ehCampoAusente = (linha) =>
      /^(t[ií]tulo|descri[cç][aã]o da capa|capa do v[ií]deo(\s*\(descri[cç][aã]o\))?|transcri[cç][aã]o do [aá]udio)\s*:\s*\(?\s*n[aã]o fornecid[ao]\s*\)?\s*$/i
        .test(semRotulo(linha));
    const linhas = String(texto || '').trim().split('\n');
    let inicio = 0;
    while (inicio < linhas.length &&
        (!linhas[inicio].trim() || ehCabecalhoInterno(linhas[inicio]))) inicio++;
    const corpo = linhas.slice(inicio)
      .filter((linha) => !ehCampoAusente(linha) &&
        // Nota de capa sem informacao e bastidor, nao resumo
        // (print Lu 2027-01-01).
        !/n[aã]o h[aá] informa[cç][oõ]es adicionais.*capa/i.test(semRotulo(linha)) &&
        !/^resumo do v[ií]deo(\s*\(whatsapp\))?\s*:?$/i.test(semRotulo(linha)))
      .join('\n');
    return limparMarkdownWhatsApp(corpo);
  }

  // Assunto conhecido sem titulo oficial: legenda do video enviado
  // ou nome de arquivo com sentido. Nome generico de camera/WhatsApp
  // nao vira assunto.
  function assuntoDoAlvo(alvo) {
    const legenda = String((alvo && alvo.legenda) || '')
      .replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (legenda) return legenda;
    const nome = String((alvo && alvo.nomeArquivo) || '')
      .replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ')
      .replace(/\s+/g, ' ').trim();
    if (!nome || /^(vid|img|video|whatsapp video|documento)(\s|\d|$)/i.test(nome) ||
        !/[a-zA-ZÀ-ÿ]{3}/.test(nome)) return '';
    return nome.slice(0, 120);
  }

  function primeiraFrase(texto) {
    const limpo = limparMarkdownWhatsApp(String(texto || ''))
      .replace(/\s+/g, ' ').trim();
    if (!limpo) return '';
    const frase = (limpo.split(/(?<=[.!?])\s+/)[0] || limpo).trim();
    return frase.length > 90 ? frase.slice(0, 87).trim() + '...' : frase;
  }

  async function resumirComBase(sock, dados, msgOriginal, base, emAudio) {
    const tituloLimpo = limparTituloResumo(base.titulo);
    const prompt = resumoVideo.montarPromptResumoVideo(
      { ...base, titulo: tituloLimpo });
    let bruto = String(await llm.responder(prompt, '',
      { maxTokens: 600, semPersonalidade: true }) || '');
    // Sem titulo oficial, o modelo abre com "Assunto: tema" derivado
    // de legenda/fala/capa. Assunto nao e titulo: sai rotulado.
    let assunto = '';
    const mAssunto = bruto.match(/^\s*\*{0,2}assunto\s*:\*{0,2}\s*(.+?)\s*\n+/i);
    if (mAssunto) {
      assunto = limparTituloResumo(mAssunto[1]);
      bruto = bruto.slice(mAssunto[0].length);
    }
    if (!tituloLimpo && !assunto) {
      assunto = limparTituloResumo(base.assuntoBase) ||
        primeiraFrase(base.transcricao) || primeiraFrase(base.descricaoCapa);
    }
    const resumo = limparResumoVideo(bruto);
    // Linha em branco entre titulo/assunto e o resumo (Lu 2027-01-01).
    const cabecalho = tituloLimpo ? '*' + tituloLimpo + '*\n\n'
      : (assunto ? '*Assunto: ' + assunto + '*\n\n' : '');
    if (emAudio && falarTextoCurto) {
      // Fala titulo/assunto + resumo limpos, sem markdown/emoji.
      const falado = ((tituloLimpo || (assunto ? 'Assunto: ' + assunto : '')) +
        (tituloLimpo || assunto ? '.\n\n' : '') + resumo)
        .replace(/\*/g, '').trim();
      await falarTextoCurto(sock, dados, falado, msgOriginal);
    } else {
      await enviarTextoEmPartes(sock, dados,
        aplicarTravaSaidaUnica('🎬 ' + cabecalho + resumo + ' 🍿'), msgOriginal);
    }
    salvarTrocaCurta(dados, '[resumo de video] ' +
      (tituloLimpo || assunto || 'video'));
  }

  function pegarLinkRecente(dados) {
    const recente = dados && linksRecentes.get(dados.chatId);
    if (!recente) return '';
    if (Date.now() - recente.criadoEm > EXPIRACAO_VIDEO_RECENTE_MS) {
      linksRecentes.delete(dados.chatId);
      return '';
    }
    return recente.link;
  }

  // Acao especificada no texto/legenda/citada: baixar musica,
  // baixar video ou resumir/explicar. Sem especificar, pergunta.
  function interpretarAcaoVideo(texto) {
    const t = semNomeBot(normalizarTexto(String(texto || '')
      .replace(/https?:\/\/\S+/g, ' ')), ' ')
      .replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t) return '';
    if (/^(3|resumo|resume|resumir|explica|explicar|do que se trata)$/.test(t) ||
        /\b(resume|resumir|resumo|explica|explicar|do que se trata|sobre o que)\b/.test(t)) {
      return 'resumo';
    }
    if (/^(1|musica|mp3|audio)$/.test(t) ||
        (/\b(baixa|baixar|download|manda|quero)\b/.test(t) &&
         /\b(musica|mp3|audio|som)\b/.test(t))) return 'musica';
    if (/^(2|video|mp4)$/.test(t) ||
        (/\b(baixa|baixar|download|manda|quero)\b/.test(t) &&
         /\b(video|mp4|clipe|reels|shorts)\b/.test(t))) return 'video';
    return '';
  }

  async function baixarAcaoVideo(sock, dados, msgOriginal, acao, link, alvo) {
    if (link) {
      const resDl = downloads
        ? await downloads.processarDownload('baixa ' + acao + ' ' + link, '', { tipoPreferido: acao })
        : null;
      if (resDl && resDl.caminho && enviarMidiasBaixadas) {
        await enviarMidiasBaixadas(sock, dados, resDl, msgOriginal);
        return true;
      }
      await responder(sock, dados,
        (resDl && resDl.erro) || 'Nao consegui baixar esse. Confere o link. 🙄',
        msgOriginal);
      return true;
    }
    if (alvo) {
      // Video ja enviado: musica sai como audio do proprio arquivo,
      // video reenvia o arquivo. Sem inventar download externo.
      const buffer = await baixarBufferDocumento(sock, alvo.msg);
      if (!buffer || !buffer.length || !enviarMidiasBaixadas) {
        await responder(sock, dados, 'Nao consegui baixar esse video de novo. Manda ele outra vez. 🙄', msgOriginal);
        return true;
      }
      const os = require('os');
      const path = require('path');
      const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-video-acao-'));
      const caminho = path.join(pasta, 'video.mp4');
      fs.writeFileSync(caminho, buffer);
      await enviarMidiasBaixadas(sock, dados, {
        pasta, caminho, titulo: 'video',
        arquivos: [{ caminho, tipo: acao, extensao: 'mp4',
          mimetype: acao === 'musica' ? 'audio/mp4' : 'video/mp4' }]
      }, msgOriginal);
      return true;
    }
    return false;
  }

  async function tratarResumoVideo(ctx) {
    const { sock, dados, msgOriginal, concluirAmpulheta } = ctx;
    registrarVideoRecente(dados, msgOriginal);
    // Grupo sem chamar: silencio total, so guarda video/link recente.
    if (dados.ehGrupo && !dados.foiChamado) return false;
    const alvoProprio = pegarVideoAlvo(dados, msgOriginal);
    const recente = alvoProprio ? null : pegarVideoRecente(dados);
    const alvo = alvoProprio || recente;
    let link = resumoVideo.linkDeVideo(dados.texto, dados.textoCitado,
      (t) => buscaMidia.extrairLink(t));
    const textoLimpo = String(dados.texto || '').trim();
    const semLinkENome = semNomeBot(normalizarTexto(
      textoLimpo.replace(/https?:\/\/\S+/g, ' ')), ' ')
      .replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    const soNomeBot = Boolean(textoLimpo) && !semLinkENome;
    // Pendente da pergunta: resposta curta ou citando a pergunta
    // dele recolhe a acao (musica/video/resumo) sem reperguntar.
    const pendDl = ctx.pendDl;
    if (pendDl && pendDl.aguardandoAcaoVideo) {
      const acao = interpretarAcaoVideo(dados.texto);
      const citouPergunta = Boolean(dados.respondeuBot) ||
        /baixar a musica|baixar o video|resumir/i.test(String(dados.textoCitado || ''));
      const curta = semLinkENome.split(/\s+/).filter(Boolean).length <= 4;
      if (acao && (curta || citouPergunta)) {
        if (apagarPendente && pendentesDownload) {
          apagarPendente(pendentesDownload, ctx.chave);
        }
        ctx.pendDl = null;
        link = link || pendDl.link || pegarLinkRecente(dados);
        if (acao !== 'resumo') {
          await baixarAcaoVideo(sock, dados, msgOriginal, acao, link, alvo);
          await concluirAmpulheta();
          return true;
        }
        // resumo: cai no fluxo abaixo com pedido forcado, sem
        // perder o formato falado da resposta pendente.
        dados.texto = /\b(em|por) audio\b/.test(normalizarTexto(dados.texto))
          ? 'resume esse video em audio' : 'resume esse video';
      } else if (semLinkENome && !alvoProprio && !link) {
        // Assunto mudou: nao prende a conversa na pergunta.
        if (apagarPendente && pendentesDownload) {
          apagarPendente(pendentesDownload, ctx.chave);
        }
        ctx.pendDl = null;
        return false;
      }
    }
    if (!link && !alvoProprio && interpretarAcaoVideo(dados.texto)) {
      link = pegarLinkRecente(dados);
    }
    let pedido = resumoVideo.analisarPedidoResumoVideo(dados.texto, {
      temVideo: Boolean(alvo), temLinkVideo: Boolean(link)
    });
    // Especificou antes (legenda/texto/citada): faz direto, sem
    // perguntar. Baixar musica/video nao vira resumo.
    const acaoEspecificada = interpretarAcaoVideo(dados.texto);
    if (!pedido && (acaoEspecificada === 'musica' || acaoEspecificada === 'video') &&
        (link || alvo)) {
      await baixarAcaoVideo(sock, dados, msgOriginal, acaoEspecificada, link, alvo);
      await concluirAmpulheta();
      return true;
    }
    // Video/link sozinho sem especificar: pergunta o que quer
    // (baixar musica, baixar video ou resumir/explicar) e guarda
    // pendente. Grupo so chega aqui chamando; sem chamar, silencio
    // e video/link ficam guardados pra pedido depois.
    const sozinho = (alvoProprio && !link && !acaoEspecificada) ||
      (link && !semLinkENome) ||
      (dados.ehGrupo && dados.foiChamado && soNomeBot &&
       Boolean(alvo || pegarLinkRecente(dados)));
    if (!pedido && sozinho) {
      const linkPergunta = link || pegarLinkRecente(dados);
      if (definirPendente && pendentesDownload && ctx.chave) {
        definirPendente(pendentesDownload, ctx.chave, {
          aguardandoAcaoVideo: true, link: linkPergunta, criadoEm: Date.now()
        });
      }
      await responder(sock, dados,
        'O que tu quer com esse video? Baixar a musica, baixar o video ou que eu resuma/explique do que se trata? Responde musica, video ou resumo. 🎬',
        msgOriginal);
      await concluirAmpulheta();
      return true;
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
      let assuntoBase = '';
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
          titulo = String(alvo.tituloMetadado || '').trim().slice(0, 160);
          assuntoBase = assuntoDoAlvo(alvo);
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
          if (titulo || assuntoBase || descricaoCapa) {
            await resumirComBase(sock, dados, msgOriginal,
              { titulo, assuntoBase, transcricao: '', descricaoCapa, semFala: true }, pedido.emAudio);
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
        if (semFala && !titulo && !assuntoBase && !descricaoCapa) {
          await responder(sock, dados,
            'Esse video nao tem fala que eu consiga ouvir e nao achei capa/titulo pra me apoiar, entao nao vou inventar do que se trata. 🙄',
            msgOriginal);
          await concluirAmpulheta();
          return true;
        }
        await resumirComBase(sock, dados, msgOriginal, {
          titulo, assuntoBase, transcricao: semFala ? '' : transcricao, descricaoCapa, semFala
        }, pedido.emAudio);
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
