// core/fluxos/downloads.js
// Downloads no fluxo: pendentes de escolha/formato e pedido de download. O servico downloads executa; aqui so a porta.
const { DEBOCHE, EMOJI_MUSICA, EMOJI_LETRA, ERRO_BUSCA_MUSICA } = require('../conversa/mensagens'); // Mensagens prontas num lugar so

function criarFluxoDownloads(deps) {
  const { textoUtil, letraMod, enviarTextoEmPartes, salvarTrocaCurta, responder, downloads, enviarMidiasBaixadas, errosMod, busca, enviarLetra, definirPendente, apagarPendente, pendentesDownload, interpretarEscolhaFormato, eSoNumero, resolverNomeMusicaDaFoto, buscarOpcoesMidiaPorNome } = deps;
  return { tratarPendentesDownload, tratarDownload };

async function tratarPendentesDownload(ctx) {
  let { sock, dados, msgOriginal, chave, pendDl, concluirAmpulheta } = ctx;
    // Oferta de traducao da letra: "sim" traduz a letra ja transcrita,
    // sem re-buscar nem re-transcrever. Recusa descarta.
    if (pendDl && pendDl.aguardandoTraducaoLetra) {
      const tCurto = textoUtil.semNomeBot(textoUtil.normalizar(dados.texto), '').trim();
      const aceitou = /^(sim|quero|manda|pode|traduz)$/.test(tCurto) || /\btraduz/.test(tCurto);
      const recusou = /^(nao|não|deixa)$/.test(tCurto);
      if (aceitou || recusou) {
        const pendLetra = pendDl;
        apagarPendente(pendentesDownload, chave);
        if (recusou) {
          await responder(sock, dados, 'Beleza, fica a original. ☺️🎶', msgOriginal);
          await concluirAmpulheta();
          return true; 
        }
        try {
          const traducao = await letraMod.traduzirParaPortugues(pendLetra.texto, pendLetra.titulo);
          const tituloTraduzido = (traducao && traducao.titulo) || pendLetra.titulo;
          const textoTraduzido = typeof traducao === 'string' ? traducao : traducao.texto;
          await enviarTextoEmPartes(sock, dados,
            '*' + tituloTraduzido + '* (traduzida pra português) ☺️🎶\n\n' + textoTraduzido, msgOriginal);
          salvarTrocaCurta(dados, 'Letra traduzida de ' + pendLetra.titulo);
        } catch (e) {
          if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-letra-traducao-oferta', e, { fatal: true });
          await responder(sock, dados, 'Não consegui traduzir agora. Tenta de novo daqui a pouco. ☺️🎶', msgOriginal);
        }
        await concluirAmpulheta();
        return true; 
      }
      // Assunto mudou: nao prende a conversa na oferta.
      apagarPendente(pendentesDownload, chave);
      pendDl = null;
    }

    // Escolha de formato ('musica' ou 'video') apos pergunta de formato de um link pendente
    if (pendDl && pendDl.aguardandoFormato && pendDl.link) {
      const formatoEscolhido = interpretarEscolhaFormato(dados.texto); // Identifica 'musica' ou 'video'
      if (formatoEscolhido) {
        const linkAlvo = pendDl.link; // Guarda link antes de limpar pendente
        apagarPendente(pendentesDownload, chave); // Consome pendente de formato
        try {
          const textoParaBaixar = 'baixa ' + formatoEscolhido + ' ' + linkAlvo; // Monta comando com formato definido
          const resDl = downloads ? await downloads.processarDownload(textoParaBaixar, '', { tipoPreferido: formatoEscolhido }) : null; // Executa download
          if (resDl && resDl.caminho) {
            await enviarMidiasBaixadas(sock, dados, resDl, msgOriginal); // Envia cada arquivo no tipo certo (album inteiro)
            await concluirAmpulheta(); // Finaliza ampulheta
            return true; 
          }
          await responder(sock, dados, (resDl && resDl.erro) || 'Nao consegui baixar essa. Pede para minha dona checar o que houve.', msgOriginal); // Informa falha no download
          await concluirAmpulheta(); // Finaliza ampulheta
          return true; 
        } catch (e) {
          if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-download-formato', e, { chatId: dados.chatId, fatal: true }); // Registra erro no log
          await responder(sock, dados, 'Nao consegui baixar essa. Pede para minha dona checar o que houve.', msgOriginal); // Responde erro amigavel
          await concluirAmpulheta(); // Finaliza ampulheta
          return true; 
        }
      }
    }

    // Escolha de download pendente: 1/2/3, primeira/segunda ou nenhuma.
    // Pendente e por chat+remetente: outra pessoa nao rouba a escolha.
    if (pendDl && Array.isArray(pendDl.opcoes) && pendDl.opcoes.length) {
      const textoCurto = String(dados.texto || '').trim().split(/\s+/).filter(Boolean).length <= 4;
      const interpretada = textoCurto && busca && typeof busca.escolherOpcao === 'function'
        ? busca.escolherOpcao(pendDl.opcoes, dados.texto, true)
        : null;
      if (interpretada && interpretada.precisaNovaBusca) {
        apagarPendente(pendentesDownload, chave);
        await responder(sock, dados, 'Beleza. Manda o nome certinho, com o artista se souber.' + (pendDl.intencao === 'letra' ? EMOJI_LETRA : (pendDl.tipo || 'musica') === 'musica' ? EMOJI_MUSICA : DEBOCHE), msgOriginal);
        await concluirAmpulheta();
        return true; 
      }
      const escolhida = interpretada && interpretada.escolha;
      if (escolhida || eSoNumero(dados.texto)) {
        apagarPendente(pendentesDownload, chave);
        if (!escolhida) {
          await responder(sock, dados, 'Nao achei essa opcao. Manda de novo o nome que eu busco.' + (pendDl.intencao === 'letra' ? EMOJI_LETRA : (pendDl.tipo || 'musica') === 'musica' ? EMOJI_MUSICA : DEBOCHE), msgOriginal);
          await concluirAmpulheta();
          return true; 
        }
        try {
          const tipo = pendDl.tipo || 'musica';
          // Intencao letra: so texto, audio so interno pra transcrever.
          if (pendDl.intencao === 'letra') {
            await enviarLetra(sock, dados, msgOriginal, escolhida, Boolean(pendDl.querTraducao), chave);
            await concluirAmpulheta();
            return true; 
          }
          // Mesmo canal de sempre: musica vai pra API MP3 do env.
          const textoParaBaixar = 'baixa ' + tipo + ' ' + escolhida.link;
          const resDl = downloads ? await downloads.processarDownload(textoParaBaixar, '') : null;
          if (resDl && resDl.caminho) {
            await enviarMidiasBaixadas(sock, dados, resDl, msgOriginal);
            await concluirAmpulheta();
            return true; 
          }
          await responder(sock, dados, (resDl && resDl.erro) || 'Nao consegui baixar essa. Pede para minha dona checar o que houve.', msgOriginal);
          await concluirAmpulheta();
          return true; 
        } catch (e) {
          if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-download-escolha', e, { chatId: dados.chatId, fatal: true });
          await responder(sock, dados, 'Nao consegui baixar essa. Pede para minha dona checar o que houve.', msgOriginal);
          await concluirAmpulheta();
          return true; 
        }
      }
    }
  ctx.pendDl = pendDl;
  return false;
}
async function tratarDownload(ctx) {
  let { sock, dados, msgOriginal, chave, explicitoForaModulo, concluirAmpulheta } = ctx;
    // Fluxo dedicado de downloads antes do LLM
    try {
      if (!explicitoForaModulo && downloads && downloads.ehPedidoDownload && downloads.ehPedidoDownload(dados.texto, dados.textoCitado)) {
        const linkDireto = busca && typeof busca.extrairLink === 'function'
          ? busca.extrairLink(dados.texto, { textoCitado: dados.textoCitado })
          : ''; // Checa link direto no pedido ou citado

        if (linkDireto) {
          const resDl = await downloads.processarDownload(dados.texto, dados.textoCitado); // Baixa diretamente pelo link
          if (resDl.precisaEscolha) {
            definirPendente(pendentesDownload, chave, { link: resDl.link || linkDireto, aguardandoFormato: true, criadoEm: Date.now() }); // Salva link aguardando escolha de musica/video
            await responder(sock, dados, 'Quer como musica ou como video? Responde musica ou video que eu baixo.', msgOriginal); // Pede formato quando ambiguo
            await concluirAmpulheta(); // Finaliza ampulheta
            return true; 
          }
          if (resDl.erro) {
            await responder(sock, dados, resDl.erro, msgOriginal); // Informa erro de download
            await concluirAmpulheta(); // Finaliza ampulheta
            return true; 
          }
          if (resDl.caminho) {
            await enviarMidiasBaixadas(sock, dados, resDl, msgOriginal); // Envia cada arquivo no tipo certo (album inteiro)
            await concluirAmpulheta(); // Finaliza ampulheta
            return true; 
          }
        } else {
          let nome = busca && typeof busca.limparNome === 'function'
            ? busca.limparNome(dados.texto)
            : String(dados.texto || '').trim();
          const tipo = downloads.ehPedidoMusicaPorNome && downloads.ehPedidoMusicaPorNome(dados.texto)
            ? 'musica'
            : (busca && typeof busca.decidirTipoPorTexto === 'function'
              ? busca.decidirTipoPorTexto(dados.texto, '')
              : 'video');

          if (tipo === 'ambiguo') {
            await responder(sock, dados, 'Quer como musica ou como video? Responde musica ou video que eu baixo.', msgOriginal);
            await concluirAmpulheta();
            return true; 
          }
          if (!nome && tipo === 'musica') {
            const daFoto = await resolverNomeMusicaDaFoto(sock, dados, msgOriginal);
            nome = daFoto.nome;
            if (!nome && daFoto.tinhaFoto) {
              await responder(sock, dados,
                'Não consegui ler o nome da música nessa foto. Manda o nome certinho, com o artista se souber. 🤨', msgOriginal);
              await concluirAmpulheta();
              return true; 
            }
          }
          if (!nome) {
            await responder(sock, dados, tipo === 'musica'
              ? 'Manda o nome da música que eu busco. 🤨'
              : 'Manda o nome da musica ou do video que eu busco.', msgOriginal);
            await concluirAmpulheta();
            return true; 
          }

          const resultadoBusca = await buscarOpcoesMidiaPorNome(nome, tipo);
          if (resultadoBusca.erroBusca) {
            await responder(sock, dados, resultadoBusca.erro || ERRO_BUSCA_MUSICA, msgOriginal);
            await concluirAmpulheta();
            return true; 
          }

          // Certeza: baixa direto pelo mesmo canal MP3 de sempre.
          if (resultadoBusca.certeza && resultadoBusca.escolhida) {
            const escolhida = resultadoBusca.escolhida;
            await responder(sock, dados, 'Achei: ' + escolhida.titulo + ' 🤨', msgOriginal);
            const resDl = await downloads.processarDownload('baixa ' + tipo + ' ' + escolhida.link, '');
            if (resDl && resDl.caminho) {
              await enviarMidiasBaixadas(sock, dados, resDl, msgOriginal);
            } else {
              await responder(sock, dados, (resDl && resDl.erro) || 'Nao consegui baixar essa. Pede para minha dona checar o que houve.', msgOriginal);
            }
            await concluirAmpulheta();
            return true; 
          }

          const opcoesEncontradas = Array.isArray(resultadoBusca.opcoes) ? resultadoBusca.opcoes : [];
          if (!opcoesEncontradas.length) {
            await responder(sock, dados, tipo === 'musica'
              ? 'Não achei por esse nome. Manda o nome certinho, com o artista se souber. 🤨'
              : 'Nao achei por esse nome. Manda o nome certinho ou manda o link.', msgOriginal);
            await concluirAmpulheta();
            return true; 
          }

          // Sem certeza: mostra ate 3 opcoes e espera o numero.
          const tresOpcoes = opcoesEncontradas.slice(0, 3);
          definirPendente(pendentesDownload, chave, { opcoes: tresOpcoes, tipo, criadoEm: Date.now() });
          const lista = tresOpcoes.map((o, i) => {
            const extras = [o.canal, o.duracaoTexto].filter(Boolean).join(' · ');
            return (i + 1) + '. ' + o.titulo + (extras ? ' — ' + extras : '');
          }).join('\n');
          await responder(sock, dados, 'Achei essas. Qual tu quer?' + (tipo === 'musica' ? EMOJI_MUSICA : DEBOCHE) + '\n' + lista + '\nResponde só o número.', msgOriginal);
          await concluirAmpulheta();
          return true; 
        }
      }
    } catch (e) {
      if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-downloads', e, { chatId: dados.chatId }); // Registra falha de download
    }
  return false;
}
}

module.exports = { criarFluxoDownloads };
