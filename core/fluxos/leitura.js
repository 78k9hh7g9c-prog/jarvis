// core/fluxos/leitura.js
// Leitura em audio (clube do livro): "le o capitulo um", "continua a
// leitura", "onde a gente parou?", "manda em audio". Marcador por
// chat persistido em memoria/leitura.json (base JSON compartilhada);
// o texto do livro fica so pra leitura daquele chat e sai ao trocar
// de livro ou no comando de apagar. Grupo so chega aqui chamado
// (porta unica do orquestrador); PV normal. Zero token na leitura.

const leituraAudio = require('../../servicos/leitura-audio');
const { criarArmazemJson, caminhoMemoria } = require('../../memoria/base');

// Modelo da Lu: lote sequencial de ate 10 audios por vez (gera um,
// manda, legenda embaixo, apaga o buffer, anota onde parou, proximo).
const PARTES_POR_CHAMADA = 10;
const CHECKPOINT_MS = 5 * 60 * 60 * 1000; // checkpoint de erro: 5h
const ERRO_AUDIO = 'Não consegui gerar o áudio. Pede para minha dona checar o que houve. 🙄';

function criarFluxoLeitura(deps) {
  const { textoUtil, responder, enviarTextoUnico, salvarTrocaCurta,
    pegarMsgDocumentoCitada, pegarDocumentoRecente, baixarBufferDocumento,
    logChamada, ehCorrecao, extrairCorrecao } = deps;
  const armazem = deps.armazemLeitura ||
    criarArmazemJson(caminhoMemoria('leitura.json'));
  const sintetizar = deps.sintetizar; // gancho de teste; producao: voz do Edge
  return { analisarPedidoLeitura, tratarLeitura, falarTextoCurto };

  function estadoDoChat(chatId) {
    const dados = armazem.carregar();
    return dados[chatId] || null;
  }
  function salvarEstado(chatId, estado) {
    const dados = armazem.carregar();
    if (estado) dados[chatId] = estado;
    else delete dados[chatId];
    armazem.salvar(dados);
  }

  // Detector estrito: so comando de leitura claro entra. "le" solto,
  // conversa sobre livro e resumo nao caem aqui.
  function analisarPedidoLeitura(texto) {
    const t = textoUtil.semNomeBot(textoUtil.normalizar(String(texto || '')), '').trim();
    if (!t) return null;
    if (/\bonde (a gente |nos |eu )?(parou|paramos|estamos|parei)\b/.test(t) &&
        /\b(leitura|livro|capitulo|lendo)\b/.test(t)) return { acao: 'onde-parou' };
    if (/^(pode parar|cancela|cancelar|para tudo|para de ler|para a leitura|nao precisa mais|deixa pra la|deixa para la)\b/.test(t)) {
      return { acao: 'parar' };
    }
    if (/^(tenta|tente|tentar)( de novo| novamente| outra vez)?\b/.test(t) ||
        /^(gera|manda|faz|faca)( de novo| novamente| outra vez)\b/.test(t) ||
        /^repete\b/.test(t)) return { acao: 'tentar-de-novo' };
    if (/^(continua|continuar|segue|seguir)( a| com a)? leitura\b/.test(t) ||
        /\bcontinua(r)? (lendo|a leitura)\b/.test(t)) return { acao: 'continuar' };
    if (/\b(apaga|esquece|limpa|remove|troca|trocar)( o| esse| este)? livro\b/.test(t)) {
      return { acao: 'apagar-livro' };
    }
    // Resposta curta falada: "manda em audio", "responde falando",
    // "le isso" (citado) ou "manda em audio: <pergunta>".
    const curto = t.match(/^(manda|envia|responde|responder|fala|le|ler)( isso| essa| esse)?( em audio| falando| em voz alta| pra mim| para mim| ai)?\s*[:,-]?\s*(.*)$/);
    if (/\b(manda|envia|responde|responder)( isso| essa| esse)?( em audio| falando| em voz alta)\b/.test(t) ||
        /^le(r)? isso\b/.test(t)) {
      const resto = curto ? String(curto[4] || '').trim() : '';
      return { acao: 'audio-curto', pergunta: resto.length >= 8 ? resto : '' };
    }
    // Ler livro/capitulo: verbo de leitura + objeto claro.
    if (/\b(le|ler|leia|lendo)\b/.test(t) &&
        /\b(capitulo|secao|parte|livro|pdf|documento|pra gente|para gente|em voz alta|clube)\b/.test(t)) {
      return { acao: 'ler' };
    }
    return null;
  }

  async function enviarAudio(sock, dados, buffer, msgOriginal) {
    await sock.sendMessage(dados.chatId,
      { audio: buffer, mimetype: 'audio/mpeg', ptt: true },
      msgOriginal ? { quoted: msgOriginal } : undefined);
  }

  // Fala um texto curto (resposta/citada). Voz fora do ar: texto
  // honesto com o conteudo, nunca silencio.
  async function falarTextoCurto(sock, dados, texto, msgOriginal) {
    const partes = leituraAudio.quebrarEmPartes(texto, leituraAudio.TETO_PARTE_CHARS);
    if (!partes.length) return false;
    try {
      for (const parte of partes.slice(0, 3)) {
        const audio = await leituraAudio.gerarAudioDaParte(parte,
          { sintetizar, voz: require('../../apis/voz').vozResposta() });
        await enviarAudio(sock, dados, audio, msgOriginal);
        msgOriginal = null;
      }
      return true;
    } catch (e) {
      if (logChamada && logChamada.marcarErroFatal) {
        logChamada.marcarErroFatal('voz fora do ar: ' + String(e && e.message || e).slice(0, 80));
      }
      await enviarTextoUnico(sock, dados.chatId,
        ERRO_AUDIO + '\n\n' + texto, msgOriginal, dados);
      return true;
    }
  }

  // Paginas estimadas da parte i (deslocamento na fatia + inicio).
  function paginasDaParte(estado, i) {
    let desloc = estado.inicioFatia || 0;
    for (let j = 0; j < i; j++) desloc += estado.partes[j].length;
    const de = leituraAudio.paginaDoDeslocamento(estado.livro, desloc);
    const ate = leituraAudio.paginaDoDeslocamento(
      estado.livro, desloc + estado.partes[i].length);
    return { de, ate };
  }

  // Lote sequencial (modelo da Lu): gera um audio, manda, escreve
  // embaixo "Audio N, paginas X a Y. Parei na pagina Y.", apaga o
  // buffer, anota onde parou e vai pro proximo, ate 10 por chamada.
  // Erro no meio: para os proximos e guarda checkpoint por 5h.
  async function mandarPartes(sock, dados, msgOriginal, estado, concluirAmpulheta, loteMax) {
    const vozApi = require('../../apis/voz');
    const total = estado.partes.length;
    if (estado.parte >= total) {
      await responder(sock, dados,
        'A gente já terminou ' + (estado.rotulo || 'essa leitura') +
        ' de *' + estado.livro.nome + '*. Pede outro capítulo que eu leio. 📚', msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    // Anuncio diz o capitulo quando e capitulo (print da Lu: ela
    // pediu o primeiro capitulo e o anuncio nao dizia qual parte).
    const artigo = /^(seção|parte|unidade)\b/.test(estado.rotulo || '') ? 'a ' : 'o ';
    await enviarTextoUnico(sock, dados.chatId,
      '📚 *' + estado.livro.nome + '*' +
      (estado.titulo ? ' — ' + estado.titulo : '') +
      '\nLendo ' + (estado.rotulo ? artigo + estado.rotulo + ' ' : '') +
      'em áudio, parte ' + (estado.parte + 1) + ' de ' + total + '.',
      msgOriginal, dados);
    let enviados = 0;
    const limite = Math.min(total, estado.parte + (loteMax || PARTES_POR_CHAMADA));
    while (estado.parte < limite) {
      const i = estado.parte;
      let audio = null;
      try {
        audio = await leituraAudio.gerarAudioDaParte(estado.partes[i],
          { sintetizar, voz: vozApi.vozLivro() });
        await enviarAudio(sock, dados, audio, null);
      } catch (e) {
        audio = null; // temporario apagado
        const pag = paginasDaParte(estado, i);
        estado.checkpoint = {
          livro: estado.livro.nome, pagina: pag.de, indice: i,
          textoFalhou: estado.partes[i],
          restamNoLote: limite - i, criadoEm: Date.now()
        };
        estado.atualizadoEm = Date.now();
        salvarEstado(dados.chatId, estado);
        if (logChamada && logChamada.marcarErroFatal) {
          logChamada.marcarErroFatal('voz fora do ar: ' + String(e && e.message || e).slice(0, 80));
        }
        await responder(sock, dados, ERRO_AUDIO +
          ' Guardei onde parei (parte ' + (i + 1) + ', página ' + pag.de +
          '): pede "tenta de novo" que eu retomo daí.', null);
        await concluirAmpulheta();
        return true;
      }
      audio = null; // arquivo temporario apagado apos enviar
      const pag = paginasDaParte(estado, i);
      estado.parte = i + 1;
      estado.atualizadoEm = Date.now();
      delete estado.checkpoint;
      salvarEstado(dados.chatId, estado); // anota onde parou a cada audio
      enviados++;
      await enviarTextoUnico(sock, dados.chatId,
        'Áudio ' + (i + 1) + ', páginas ' + pag.de + ' a ' + pag.ate +
        '. Parei na página ' + pag.ate + '.', null, dados);
    }
    const resto = total - estado.parte;
    await enviarTextoUnico(sock, dados.chatId,
      resto > 0
        ? 'Parei na parte ' + estado.parte + ' de ' + total + '. Chama "continua a leitura" que eu sigo. 📚'
        : 'Fim de ' + (estado.rotulo || 'essa leitura') + '. 📚',
      null, dados);
    salvarTrocaCurta(dados, '[leitura em audio] ' + estado.livro.nome +
      ' partes ate ' + estado.parte + '/' + total);
    await concluirAmpulheta();
    return true;
  }

  async function tratarLeitura(ctx) {
    const { sock, dados, msgOriginal, concluirAmpulheta } = ctx;
    // Frase de correcao da Lu ("eu quis dizer...", "corrigindo...",
    // "voce entendeu errado"): o trecho corrigido e o comando.
    let textoPedido = dados.texto;
    if (ehCorrecao && ehCorrecao(dados.texto)) {
      textoPedido = extrairCorrecao(dados.texto);
    }
    const pedido = analisarPedidoLeitura(textoPedido);
    if (!pedido) return false;

    if (pedido.acao === 'parar') {
      const estado = estadoDoChat(dados.chatId);
      if (estado) {
        delete estado.checkpoint; // cancela tudo, temporario fora
        estado.atualizadoEm = Date.now();
        salvarEstado(dados.chatId, estado);
      }
      await responder(sock, dados,
        'Parei a leitura e cancelei o lote. O marcador ficou guardado; "continua a leitura" retoma quando quiser. 📚',
        msgOriginal);
      await concluirAmpulheta();
      return true;
    }

    if (pedido.acao === 'tentar-de-novo') {
      const estado = estadoDoChat(dados.chatId);
      const cp = estado && estado.checkpoint;
      if (!cp) return false; // sem checkpoint, nao e com a leitura
      if (Date.now() - cp.criadoEm > CHECKPOINT_MS) {
        delete estado.checkpoint;
        salvarEstado(dados.chatId, estado);
        await responder(sock, dados,
          'O ponto onde eu tinha parado expirou (mais de 5h). 🙄 ' +
          'Me diz a página ou o capítulo que eu retomo de lá.', msgOriginal);
        await concluirAmpulheta();
        return true;
      }
      estado.parte = cp.indice;
      return mandarPartes(sock, dados, msgOriginal, estado, concluirAmpulheta,
        cp.restamNoLote || PARTES_POR_CHAMADA);
    }

    if (pedido.acao === 'onde-parou') {
      const estado = estadoDoChat(dados.chatId);
      await responder(sock, dados, estado && estado.livro
        ? 'A gente tá em *' + estado.livro.nome + '*' +
          (estado.titulo ? ', ' + estado.titulo : '') +
          ', parte ' + Math.min(estado.parte + 1, estado.partes.length) +
          ' de ' + estado.partes.length +
          (estado.parte >= estado.partes.length ? ' (terminou)' : '') + '. 📚'
        : 'Não tem leitura guardada neste chat ainda. Manda o PDF do livro e pede "Jarves, lê o capítulo um". 📚',
        msgOriginal);
      await concluirAmpulheta();
      return true;
    }

    if (pedido.acao === 'apagar-livro') {
      const tinha = estadoDoChat(dados.chatId);
      salvarEstado(dados.chatId, null);
      await responder(sock, dados, tinha
        ? 'Livro apagado daqui, marcador junto. Manda o próximo quando quiser. 📚'
        : 'Não tinha livro guardado neste chat. 📚', msgOriginal);
      await concluirAmpulheta();
      return true;
    }

    if (pedido.acao === 'audio-curto') {
      // Com pergunta junto, quem responde e a conversa normal; o
      // orquestrador marca pra saida sair falada (ver finalizar).
      if (pedido.pergunta && !dados.textoCitado) return false;
      const alvo = String(dados.textoCitado || '').trim();
      if (!alvo) {
        await responder(sock, dados,
          'Cita a mensagem que tu quer ouvir, ou pede "manda em áudio: tua pergunta". 🙄', msgOriginal);
        await concluirAmpulheta();
        return true;
      }
      await falarTextoCurto(sock, dados, alvo, msgOriginal);
      salvarTrocaCurta(dados, '[audio] ' + alvo.slice(0, 300));
      await concluirAmpulheta();
      return true;
    }

    if (pedido.acao === 'continuar') {
      const estado = estadoDoChat(dados.chatId);
      if (!estado || !estado.livro) {
        await responder(sock, dados,
          'Não tem leitura em andamento neste chat. Manda o PDF do livro e pede "Jarves, lê o capítulo um". 📚',
          msgOriginal);
        await concluirAmpulheta();
        return true;
      }
      return mandarPartes(sock, dados, msgOriginal, estado, concluirAmpulheta);
    }

    // acao 'ler': documento na mensagem/citado/recente vira o livro
    // deste chat (troca apaga o anterior); sem documento, usa o
    // livro ja guardado e fatia o capitulo pedido.
    const msgDocCitada = !dados.temDocumento ? pegarMsgDocumentoCitada(msgOriginal) : null;
    const msgDocumento = dados.temDocumento ? msgOriginal
      : (msgDocCitada || pegarDocumentoRecente(dados));
    let estado = estadoDoChat(dados.chatId);
    if (msgDocumento) {
      let buffer = null;
      try { buffer = await baixarBufferDocumento(sock, msgDocumento); } catch {}
      const docMeta = (msgDocumento.message && msgDocumento.message.documentMessage) ||
        msgDocumento.documento || {};
      const livro = buffer ? leituraAudio.extrairLivro(buffer, {
        mimetype: docMeta.mimetype, nomeArquivo: docMeta.fileName
      }) : { ok: false, motivo: 'sem_buffer' };
      buffer = null;
      if (!livro.ok) {
        await responder(sock, dados,
          'Não consegui ler esse documento pra virar audiolivro (' + livro.motivo + '). ' +
          'Manda o PDF do livro de novo, ou cola o texto do capítulo. 🙄', msgOriginal);
        await concluirAmpulheta();
        return true;
      }
      estado = { livro, titulo: '', rotulo: '', partes: [], parte: 0, atualizadoEm: Date.now() };
      if (livro.linhasPuladas > 0) estado.avisoPuladas = livro.linhasPuladas;
    }
    if (!estado || !estado.livro) {
      await responder(sock, dados,
        'Manda o PDF do livro aqui (ou cita ele) e pede "Jarves, lê o capítulo um" que eu leio pro clube. 📚',
        msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    const fatia = leituraAudio.fatiaParaLeitura(estado.livro, textoPedido);
    if (!fatia || fatia.naoLocalizado) {
      const artigoFatia = /^(seção|parte|unidade)\b/.test((fatia && fatia.rotulo) || '') ? 'a ' : 'o ';
      await responder(sock, dados,
        'Não localizei ' + (fatia && fatia.rotulo ? artigoFatia + fatia.rotulo : 'essa parte') +
        ' no material legível de *' + estado.livro.nome +
        '*, então não vou ler o documento inteiro fingindo que é ele. Pede outro capítulo. 🙄', msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    estado.inicioFatia = fatia.inicio || 0;
    estado.titulo = fatia.titulo;
    estado.rotulo = fatia.rotulo;
    estado.partes = leituraAudio.quebrarEmPartes(fatia.trecho);
    estado.parte = 0;
    estado.atualizadoEm = Date.now();
    if (!estado.partes.length) {
      await responder(sock, dados,
        'Essa parte não tem texto legível pra ler em voz alta. 🙄', msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    salvarEstado(dados.chatId, estado);
    if (estado.avisoPuladas) {
      await enviarTextoUnico(sock, dados.chatId,
        'Aviso: ' + estado.avisoPuladas + ' linha(s) ilegível(is) do PDF foram puladas na leitura, sem inventar palavra. 📚',
        msgOriginal, dados);
      delete estado.avisoPuladas;
      salvarEstado(dados.chatId, estado);
      return mandarPartes(sock, dados, null, estado, concluirAmpulheta);
    }
    return mandarPartes(sock, dados, msgOriginal, estado, concluirAmpulheta);
  }
}

module.exports = { criarFluxoLeitura, PARTES_POR_CHAMADA };
