// core/orquestrador.js
// Porteio central do bot: recebe a mensagem limpa, aplica travas/pendentes e roteia para o fluxo adequado.

const { responder, continuarResposta, enviarTextoUnico, dividirTexto, pendenteExpirou, ehCorrecao, extrairCorrecao, devePararContinuacao } = require('../whatsapp/responder'); // Funcoes de resposta e continuacao no WhatsApp
const llm = require('./llm'); // Camada principal de geracao de texto via LLM

// Carrega modulo opcional sem quebrar o fluxo, mas sem engolir o erro em
// silencio: modulo que existe e quebrou aparece no log do servidor.
const modulosCarregados = [];
const modulosFalharam = [];
function tentarCarregar(caminho) {
  try {
    const mod = require(caminho);
    modulosCarregados.push(caminho);
    return mod;
  } catch (e) {
    modulosFalharam.push(caminho);
    console.error('[orquestrador] modulo nao carregou:', caminho, '-', e.message);
    return null;
  }
}

const textoUtil = require('./texto'); // Normalizar/opiniao compartilhados
const luaresMod = require('./regras/luares'); // Luares (dona) x lua/luar (astro)
const autoridade = require('./regras/autoridade'); // Recado da dona nao e autorizacao; interno barrado antes do LLM
const identidade = require('./regras/identidade'); // Verdade sobre quem ele e; acusacao confere, nao se defende no automatico
const pvMod = require('./conversa/pv'); // Continuar no PV de verdade: pedido, aceite, recusa, oferta
const boasVindas = require('./conversa/boas-vindas'); // Cartinha manual de boas-vindas (texto da dona)
const pessoasUtil = require('../whatsapp/pessoas'); // Nome de exibicao e mencoes
const logChamada = require('./log-chamada'); // Log de console: numero + tipo, sem texto/link
const obraMod = require('../assuntos/entretenimento');
const pistas = require('./pistas'); // Porta de saida factual + cache de assunto
const contratoMod = require('./contrato'); // Contrato unico: tipo/formato/orcamento/completude
const assuntosMod = require('../assuntos'); // Pastas de assuntos: fonte principal/precisao por tema
const { criarFluxoEnvio } = require('./fluxos/envio');
const { criarFluxoResumo } = require('./fluxos/resumo');
const { criarFluxoObra } = require('./fluxos/obra');
const { criarFluxoFactual } = require('./fluxos/factual');
const { criarFluxoMemoriaContexto } = require('./fluxos/memoria-contexto');
const { criarFluxoAudioMusica } = require('./fluxos/audio-musica');
const { criarFluxoDisputa } = require('./fluxos/disputa');
const { criarFluxoBoasVindas } = require('./fluxos/boas-vindas');
const { criarFluxoPV } = require('./fluxos/pv');
const { criarFluxoPendentes } = require('./fluxos/pendentes');
const cacheAssunto = pistas.criarCacheAssunto(); // Base factual por chat+remetente (horas) // Obra/fontes/contexto: foto citada + fala, TVMaze/AniList/TMDB, base factual

const travas = tentarCarregar('./regras/travas'); // Limpeza e travas de permissao/formato
const invariantesMod = tentarCarregar('./regras/invariantes'); // Trava final de formato, base, contradicoes e links
const donaMod = tentarCarregar('./regras/dona'); // Identificacao da dona do bot
const donaConfig = tentarCarregar('../config/dona'); // Mensagens padrao de permissao
const nonGoals = tentarCarregar('./regras/fora-de-escopo'); // Bloqueio de pedidos fora do escopo
const fotoServico = tentarCarregar('../servicos/foto'); // Leitura visual de imagem via Groq Vision
const resumoEstudoMod = tentarCarregar('../servicos/resumo-estudo'); // Leitura e resumo estrito de estudo/link
const refinadorMod = tentarCarregar('./conversa/refinador'); // Refinamento anti-alucinacao (ate 3 trechos, max 5000 chars)
const errosMod = tentarCarregar('../servicos/erros'); // Registro centralizado de falhas
const curta = tentarCarregar('../memoria/curta'); // Janela situacional + trocas com o bot
const fatos = tentarCarregar('../memoria/fatos'); // Dono da verdade e da disputa
const temas = tentarCarregar('../memoria/temas'); // Apresentacao por tema de fatos aprovados
const downloads = tentarCarregar('../servicos/downloads'); // Execucao e limpeza de downloads
const letraMod = tentarCarregar('../servicos/letra'); // Letra por nome: transcreve internamente, manda so texto
const identificarMod = tentarCarregar('../servicos/identificar-musica'); // "Que musica e essa?" no audio: Shazam + fallback pela letra
const audioMod = tentarCarregar('../servicos/audio'); // Transcrever/resumir/traduzir audio, continuacao e comando de voz
const buscaMidia = tentarCarregar('../servicos/busca-midia'); // Busca de midia p/ download (musica/video por nome)
const buscaFactual = tentarCarregar('../assuntos/busca-factual'); // Busca factual: pasta do assunto -> fontes gerais
const busca = (buscaMidia || buscaFactual) ? { ...(buscaMidia || {}), ...(buscaFactual || {}) } : null; // Visao unica p/ os fluxos
const financeiro = tentarCarregar('../assuntos/financeiro'); // Cotacao/economia estruturada (brapi, Twelve, CoinGecko, BCB)
const linguagensMod = tentarCarregar('../linguagens'); // Resolucao e pos-ajuste de linguagem

// Subida visivel no console da hospedagem: quais modulos opcionais
// carregaram e quais falharam (so nomes de caminho, sem segredo/numero).
console.log('[modulos] carregados: ' + modulosCarregados.join(', ') +
  ' | falharam: ' + (modulosFalharam.length ? modulosFalharam.join(', ') : 'nenhum'));

// Reforco da regra de precisao que mora na personalidade: repetida
// perto do fim do prompt, depois do material e antes da diretriz de
// linguagem, porque recencia pesa mais que system distante.
const REGRA_PRECISAO_TERMOS = '\n[Precisao de termos]: use as denominacoes exatas de pessoas, temas, conceitos e termos tecnicos como aparecem no material e na pergunta; nao troque por sinonimo generico, apelido ou nome inventado. Ambiguo, pergunte.';

const { pendentes, pendentesDownload, pendentesPV, pendentesFinanceiro,
  ultimosPV, fiosPV, EXPIRACAO_DOWNLOAD_MS, salvarPendentes, avisoBurlaRecente,
  registrarAvisoBurla, definirPendente, apagarPendente, chavePendente,
  pendenteDownloadExpirou, interpretarEscolhaFormato, eSoNumero,
  temEsclarecimentoFinanceiroPara } =
  criarFluxoPendentes({ pendenteExpirou, textoUtil });

const { aplicarEmojiReserva, reagirMensagem, enviarMidiasBaixadas, enviarTextoEmPartes } =
  criarFluxoEnvio({ pessoasUtil, errosMod, downloads, dividirTexto, enviarTextoUnico });

const { registrarDocumentoRecente, pegarDocumentoRecente, pegarMsgDocumentoCitada,
  ehTentaDeNovoResumo, ehPedidoResumoEstudo, resolverAlvoResumo, ehPedidoVerificarLink } =
  criarFluxoResumo({ textoUtil, pvMod, resumoEstudoMod, chavePendente });

const { extrairTextoRecenteCurta, enriquecerConsultaComContexto,
  resolverContextoLinguagemComCitado, normalizarResultadosBusca,
  prepararBaseFactual, baseOficialPara } = criarFluxoFactual({
  busca, refinadorMod, errosMod, cacheAssunto, pistas, assuntosMod, linguagensMod
});

const { eDona, memoriaSegura, formatarTurnos, montarContextoMemoria,
  salvarTrocaCurta, sincronizarTemas, avisarDonaPV, avisarTentativaBurla,
  enriquecerPessoas, classificarMensagemLuares } = criarFluxoMemoriaContexto({
  curta, fatos, temas, pessoasUtil, identidade, luaresMod, donaMod, donaConfig,
  pvMod, errosMod, avisoBurlaRecente, registrarAvisoBurla
});

const { registrarUltimaObra, pegarUltimaObra, registrarConsultaFinanceira,
  ehPerguntaDatasFontes, extrairDatasFontesDaCitada, responderDatasFontesCitada,
  responderSinopseObra } = criarFluxoObra({
  obraMod, llm, textoUtil, financeiro, chavePendente, EXPIRACAO_DOWNLOAD_MS,
  prepararBaseFactual, montarContextoMemoria
});

const { pegarMsgFotoCitada, ehDocumentoAudio, desembrulharDocumento,
  pegarMsgAudioAlvo, baixarBufferDocumento, resolverNomeMusicaDaFoto,
  buscarOpcoesMidiaPorNome, enviarLetra, registrarMusicaIdentificada,
  pegarMusicaIdentificada, temPossivelComandoVozPara, baixarETranscreverAudio,
  amostraTranscricao, enviarLetraDaIdentificada, baixarIdentificada,
  tratarPedidoAudio, temPendenteDownloadPara } = criarFluxoAudioMusica({
  busca, letraMod, audioMod, fotoServico, errosMod, downloads, logChamada, llm,
  responder, enviarMidiasBaixadas, enviarTextoEmPartes, salvarTrocaCurta,
  definirPendente, pendentesDownload, chavePendente, textoUtil,
  pendenteDownloadExpirou
});

const { montarEvidencia, extrairCandidatoFato, temaSugeridoPara,
  tratarContinuacaoDisputa, tratarAcusacao } = criarFluxoDisputa({
  textoUtil, fatos, temas, curta, financeiro, prepararBaseFactual, memoriaSegura,
  sincronizarTemas, avisarDonaPV, salvarTrocaCurta, responder, pvMod, identidade
});
const { tratarBoasVindas } = criarFluxoBoasVindas({
  boasVindas, pessoasUtil, pvMod, salvarTrocaCurta, responder
});

const { pendentePVValido, temOfertaPVPara, extrairAssuntoPacote, pacotePV,
  contextoAssuntoPV, registrarOfertaPV, registrarFioPV, pegarFioPV,
  enviarContinuacaoPV, tratarPedidoPV } = criarFluxoPV({
  pendentes, pendentesPV, ultimosPV, fiosPV, definirPendente, apagarPendente,
  chavePendente, pendenteExpirou, pvMod, pessoasUtil, contratoMod,
  baseOficialPara, gerarComCompletude, pistas, dividirTexto, enviarTextoUnico,
  salvarTrocaCurta, responder, continuarResposta, errosMod
});

// Gera com o orcamento do contrato e valida completude: truncou
// (teto/frase/bloco aberto), continua UMA vez e mescla; ainda
// incompleto, apara a cauda e oferece continuar. Nunca entrega
// frase ou bloco cortado no meio.
async function gerarComCompletude(prompt, dados, contratoAtual) {
  const chamar = async (textoPrompt, maxTokens) => {
    if (typeof llm.responderMeta === 'function') {
      return llm.responderMeta(textoPrompt, dados.textoCitado, { maxTokens });
    }
    return { texto: await llm.responder(textoPrompt, dados.textoCitado, { maxTokens }), finishReason: '' };
  };
  let meta = await chamar(prompt, contratoAtual.orcamento.maxTokens);
  let texto = meta.texto;
  let validacao = contratoMod.validarCompletude(texto, { finishReason: meta.finishReason });
  if (!validacao.completa) {
    try {
      const continuacao = await chamar(
        'Continue EXATAMENTE de onde o texto abaixo parou, sem repetir nada, ' +
        'sem recomecar e fechando frase/bloco abertos:\n\n' + texto.slice(-1500),
        Math.max(300, contratoAtual.orcamento.maxTokens));
      texto = contratoMod.mesclarContinuacao(texto, continuacao.texto);
      validacao = contratoMod.validarCompletude(texto, { finishReason: continuacao.finishReason });
    } catch (e) {
      console.log('[contrato] continuacao falhou:', e.message);
    }
  }
  if (!validacao.completa) {
    const aparado = contratoMod.apararIncompleto(texto);
    if (aparado && aparado !== texto) {
      texto = aparado + '\n\nQuer que eu continue? 🙄';
    }
  }
  return texto;
}

// Executa o fluxo principal da mensagem recebida no chat
async function orquestrarInterno(sock, dados, msgOriginal) {
  if (!sock || !dados) return; // Ignora chamadas invalidas

  const chave = chavePendente(dados); // Chave do estado pendente
  let pendente = pendentes.get(chave); // Pendente de resposta longa
  if (pendente && pendenteExpirou(pendente)) {
    apagarPendente(pendentes, chave); // Remove pendente expirado
    pendente = null; // Limpa referencia local
  }

  let pendDl = pendentesDownload.get(chave); // Pendente de escolha de download ou formato
  if (pendDl && pendenteDownloadExpirou(pendDl)) {
    apagarPendente(pendentesDownload, chave); // Remove download expirado
    pendDl = null; // Limpa referencia local
  }

  // Comando/pergunta por voz: audio de voz curto sem texto. Transcreve
  // e o texto entra no MESMO fluxo de mensagem escrita (busca factual,
  // financeiro, musica, anti-burla pela identidade de quem enviou).
  // Em grupo so age se comecar chamando ele; conversa alheia, silencio.
  if (!dados.comandoVoz && temPossivelComandoVozPara(dados) && audioMod && letraMod) {
    const alvoVoz = pegarMsgAudioAlvo(msgOriginal);
    const ouvidaVoz = alvoVoz
      ? await baixarETranscreverAudio(sock, alvoVoz, audioMod.LIMITE_SEGUNDOS_VOZ)
      : { erro: 'sem alvo' };
    if (ouvidaVoz.erro || !ouvidaVoz.texto) {
      if (!dados.ehGrupo) {
        await responder(sock, dados, ouvidaVoz.erro || 'Não consegui ouvir esse áudio. Manda em texto que eu respondo. 🙄', msgOriginal);
      }
      return;
    }
    const comando = audioMod.extrairComandoVoz(ouvidaVoz.texto);
    if (dados.ehGrupo && !comando) return; // Nao chamou ele: nao e pra ele
    const textoVoz = comando || ouvidaVoz.texto;
    return orquestrarInterno(sock, {
      ...dados,
      texto: textoVoz,
      temAudio: false,
      audioPtt: false,
      foiChamado: true,
      comandoVoz: true
    }, msgOriginal);
  }

  // Porta unica tambem aqui: grupo sem chamar ele e silencio total.
  // Pendente, oferta de PV, esclarecimento e escolha de download so
  // continuam quando chamam ele de novo (vocativo, @ real ou citada
  // dele com pedido); sozinhos, nao ressuscitam a conversa.
  if (dados.ehGrupo && !dados.foiChamado) return;

  await enriquecerPessoas(sock, dados); // Nome de exibicao de quem foi mencionado
  classificarMensagemLuares(dados); // Luares dona x lua, com nota para o LLM

  // Autoridade e so de quem enviou (ehDona por numero/LID). Recado alegado
  // da dona nao autoriza nada; pedido de interno/acao restrita de nao-dona
  // e barrado antes de pendentes, disputa e LLM.
  const avaliacaoAutoridade = autoridade.avaliarPedido({
    texto: dados.texto,
    textoCitado: dados.textoCitado,
    ehDona: eDona(dados),
    citouDona: dados.citouDona,
    mencionouDona: dados.mencionouDona
  });
  dados.avaliacaoAutoridade = avaliacaoAutoridade;
  dados.notaAutoridade = avaliacaoAutoridade.notaContexto;

  const inicioResposta = Date.now(); // Orcamento de resposta: ate ~10s
  const deveUsarAmpulheta = !dados.soReagir; // Evita sobrepor reacao simples
  if (deveUsarAmpulheta) {
    await reagirMensagem(sock, msgOriginal, '⏳'); // Marca processamento em andamento
    // "Digitando..." enquanto busca/monta (best-effort, nunca quebra).
    try { if (sock.sendPresenceUpdate) await sock.sendPresenceUpdate('composing', dados.chatId); } catch (e) {}
  }

  let marcouConcluido = false; // Garante conclusao unica da reacao
  const concluirAmpulheta = async () => {
    if (deveUsarAmpulheta && !marcouConcluido) {
      marcouConcluido = true; // Impede reenvio duplicado
      try { if (sock.sendPresenceUpdate) await sock.sendPresenceUpdate('paused', dados.chatId); } catch (e) {}
      await reagirMensagem(sock, msgOriginal, '✅'); // Marca processamento concluido
    }
  };

  let contextoInvariantes = {
    semBase: false,
    contradicoes: [],
    linksPermitidos: []
  }; // Metadados de validacao repassados ao modulo de invariantes

  try {
    // Burla por recado da dona / pedido de interno / acao so-da-dona:
    // recusa curta e deterministica, sem LLM, sem salvar fato ou troca.
    if (avaliacaoAutoridade.barrar) {
      await avisarTentativaBurla(sock, dados, avaliacaoAutoridade);
      await responder(sock, dados, avaliacaoAutoridade.resposta, msgOriginal);
      await concluirAmpulheta();
      return;
    }

    // Acusacao citando fala dele: confere antes de qualquer outro fluxo.
    if (await tratarAcusacao(sock, dados, msgOriginal, concluirAmpulheta)) return;

    // Boas-vindas manual: pedido explicito com pessoa marcada/citada.
    if (await tratarBoasVindas(sock, dados, msgOriginal, concluirAmpulheta)) return;

    // Continuar no PV: aceite/recusa de oferta ou pedido direto.
    if (await tratarPedidoPV(sock, dados, msgOriginal, pendente, chave, concluirAmpulheta)) return;

    // Oferta de traducao da letra: "sim" traduz a letra ja transcrita,
    // sem re-buscar nem re-transcrever. Recusa descarta.
    if (pendDl && pendDl.aguardandoTraducaoLetra) {
      const tCurto = textoUtil.normalizar(dados.texto).replace(/\bjarv\w*\b/g, '').trim();
      const aceitou = /^(sim|quero|manda|pode|traduz)$/.test(tCurto) || /\btraduz/.test(tCurto);
      const recusou = /^(nao|não|deixa)$/.test(tCurto);
      if (aceitou || recusou) {
        const pendLetra = pendDl;
        apagarPendente(pendentesDownload, chave);
        if (recusou) {
          await responder(sock, dados, 'Beleza, fica a original. ☺️🎶', msgOriginal);
          await concluirAmpulheta();
          return;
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
        return;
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
          const resDl = downloads ? await downloads.processarDownload(textoParaBaixar, '') : null; // Executa download
          if (resDl && resDl.caminho) {
            await enviarMidiasBaixadas(sock, dados, resDl, msgOriginal); // Envia cada arquivo no tipo certo (album inteiro)
            await concluirAmpulheta(); // Finaliza ampulheta
            return;
          }
          await responder(sock, dados, (resDl && resDl.erro) || 'Nao consegui baixar essa. Pede para minha dona checar o que houve.', msgOriginal); // Informa falha no download
          await concluirAmpulheta(); // Finaliza ampulheta
          return;
        } catch (e) {
          if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-download-formato', e, { chatId: dados.chatId, fatal: true }); // Registra erro no log
          await responder(sock, dados, 'Nao consegui baixar essa. Pede para minha dona checar o que houve.', msgOriginal); // Responde erro amigavel
          await concluirAmpulheta(); // Finaliza ampulheta
          return;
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
        await responder(sock, dados, 'Beleza. Manda o nome certinho, com o artista se souber. ' + (pendDl.intencao === 'letra' ? '☺️🎶' : (pendDl.tipo || 'musica') === 'musica' ? '🤨' : '🙄'), msgOriginal);
        await concluirAmpulheta();
        return;
      }
      const escolhida = interpretada && interpretada.escolha;
      if (escolhida || eSoNumero(dados.texto)) {
        apagarPendente(pendentesDownload, chave);
        if (!escolhida) {
          await responder(sock, dados, 'Nao achei essa opcao. Manda de novo o nome que eu busco. ' + (pendDl.intencao === 'letra' ? '☺️🎶' : (pendDl.tipo || 'musica') === 'musica' ? '🤨' : '🙄'), msgOriginal);
          await concluirAmpulheta();
          return;
        }
        try {
          const tipo = pendDl.tipo || 'musica';
          // Intencao letra: so texto, audio so interno pra transcrever.
          if (pendDl.intencao === 'letra') {
            await enviarLetra(sock, dados, msgOriginal, escolhida, Boolean(pendDl.querTraducao), chave);
            await concluirAmpulheta();
            return;
          }
          // Mesmo canal de sempre: musica vai pra API MP3 do env.
          const textoParaBaixar = 'baixa ' + tipo + ' ' + escolhida.link;
          const resDl = downloads ? await downloads.processarDownload(textoParaBaixar, '') : null;
          if (resDl && resDl.caminho) {
            await enviarMidiasBaixadas(sock, dados, resDl, msgOriginal);
            await concluirAmpulheta();
            return;
          }
          await responder(sock, dados, (resDl && resDl.erro) || 'Nao consegui baixar essa. Pede para minha dona checar o que houve.', msgOriginal);
          await concluirAmpulheta();
          return;
        } catch (e) {
          if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-download-escolha', e, { chatId: dados.chatId, fatal: true });
          await responder(sock, dados, 'Nao consegui baixar essa. Pede para minha dona checar o que houve.', msgOriginal);
          await concluirAmpulheta();
          return;
        }
      }
    }

    // Continua resposta longa anterior quando solicitado
    if (pendente && (dados.querContinuar || dados.mandaNoPV || dados.texto === '')) {
      try {
        const r = await continuarResposta(sock, dados, pendente, msgOriginal); // Avanca continuacao
        if (r.fim || r.expirado || r.parado || r.semPendente) apagarPendente(pendentes, chave); // Encerra pendente concluido
        else if (r.pendenteAtualizado) definirPendente(pendentes, chave, r.pendenteAtualizado); // Atualiza estado da continuacao
      } catch (e) {
        // PV sem destino/falha: avisa no grupo e pede pra chamar no PV.
        // Nunca cola a continuacao no grupo nem confirma envio falso.
        if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-continuacao-pv', e, { fatal: true });
        await responder(sock, dados, pvMod.MENSAGENS.falhaGrupo, msgOriginal);
      }
      await concluirAmpulheta(); // Finaliza ampulheta
      return;
    }

    // Interrompe continuacao pendente se o usuario pedir para parar
    if (devePararContinuacao && devePararContinuacao(dados.texto)) {
      apagarPendente(pendentes, chave); // Remove pendente ativo
      await concluirAmpulheta(); // Finaliza ampulheta
      return;
    }

    // Continuacao de disputa de fato vem antes do fluxo normal
    try {
      if (await tratarContinuacaoDisputa(sock, dados, msgOriginal, concluirAmpulheta)) return;
    } catch (e) {
      console.error('[memoria] disputa falhou, seguindo fluxo normal:', e.message);
    }

    // Trata correcao descartando continuacao antiga e isolando o texto corrigido
    if (ehCorrecao && ehCorrecao(dados.texto)) {
      apagarPendente(pendentes, chave); // Descarta resposta anterior em andamento
      dados = { ...dados, texto: extrairCorrecao(dados.texto) }; // Atualiza texto da mensagem
    }

    // Bloqueia assuntos fora do escopo usando exclusivamente a mensagem do non-goals
    if (nonGoals && nonGoals.ehForaDoEscopo && nonGoals.ehForaDoEscopo(dados.texto)) {
      const msgBloqueio = nonGoals.mensagemForaDoEscopo(); // Mensagem oficial de bloqueio
      await responder(sock, dados, msgBloqueio, msgOriginal); // Envia bloqueio
      await concluirAmpulheta(); // Finaliza ampulheta
      return;
    }

    const textoBaixo = String(dados.texto || '').toLowerCase(); // Texto normalizado para checagem de permissao
    const ehDonaAtual = eDona(dados); // Verifica permissao da dona
    const querAgendar = avaliacaoAutoridade.acaoRestrita === 'agendar' || textoBaixo.includes('agendar') || textoBaixo.includes('agenda para') || textoBaixo.includes('agende'); // Detecta pedido de agendamento
    const querMexerMemoria = avaliacaoAutoridade.acaoRestrita === 'memoria' || textoBaixo.includes('apagar memoria') || textoBaixo.includes('apagar memória') || textoBaixo.includes('limpar memoria') || textoBaixo.includes('mexer na memoria'); // Detecta alteracao de memoria

    if (!ehDonaAtual && querAgendar) {
      if (travas && travas.podeAgendar && !travas.podeAgendar(false)) {
        const msgNegado = (donaConfig && donaConfig.MENSAGEM_AGENDAR_NEGADO) || 'So minha dona pode agendar, pede pra ela'; // Mensagem de recusa
        await responder(sock, dados, msgNegado, msgOriginal); // Envia recusa
        await concluirAmpulheta(); // Finaliza ampulheta
        return;
      }
    }

    if (!ehDonaAtual && querMexerMemoria) {
      if (travas && travas.podeMexerMemoria && !travas.podeMexerMemoria(false)) {
        const msgNegado = (donaConfig && donaConfig.MENSAGEM_SEM_PERMISSAO) || 'So minha dona pode mexer na memoria'; // Mensagem de recusa
        await responder(sock, dados, msgNegado, msgOriginal); // Envia recusa
        await concluirAmpulheta(); // Finaliza ampulheta
        return;
      }
    }

    if (ehDonaAtual && querMexerMemoria) {
      const apagarTudo = /\b(tudo|todas|geral)\b/.test(textoBaixo);
      memoriaSegura('curta-limpar', () => (apagarTudo ? curta.limparTudo(true) : curta.limparGrupo(dados.chatId, true)), null);
      memoriaSegura('fatos-limpar', () => (apagarTudo ? fatos.limparTudo(true) : fatos.limparGrupo(dados.chatId, true)), null);
      memoriaSegura('temas-limpar', () => (apagarTudo ? temas.limparTudo(true) : temas.limparGrupo(dados.chatId, true)), null);
      await responder(sock, dados, apagarTudo ? 'Apaguei toda a memoria.' : 'Apaguei a memoria deste chat.', msgOriginal);
      await concluirAmpulheta();
      return;
    }

    const interpretacao = dados.interpretacaoLuares;
    const textoSemChamada = String(dados.texto || '').replace(/^\s*(jarv\w*|jarvis|jarves)[,:\s]+/i, '').trim();
    if (interpretacao && interpretacao.tipo === 'ambiguo' && interpretacao.temOcorrencia &&
        textoSemChamada.split(/\s+/).filter(Boolean).length <= 4) {
      const nome = luaresMod.nomeDona();
      const pergunta = 'Tu fala da ' + nome + ', minha dona, ou da lua?' + pvMod.DEBOCHE;
      salvarTrocaCurta(dados, pergunta);
      await responder(sock, dados, pergunta, msgOriginal);
      await concluirAmpulheta();
      return;
    }

    // Contrato unico decidido ANTES de qualquer modulo: intencao
    // explicita atual vence contexto ativo (financeiro/obra/assunto).
    const assuntoAtivoContrato = cacheAssunto.pegar(chave) ||
      (pegarUltimaObra(dados) ? { assunto: pegarUltimaObra(dados).titulo || '' } : null);
    const janelaContrato = memoriaSegura('janela-contrato',
      () => (curta ? curta.buscarJanela(dados.chatId) : []), [])
      .filter((m) => !dados.messageId || m.messageId !== dados.messageId);
    dados.fioPV = pegarFioPV(dados); // Fio grupo->PV desta pessoa (PV)
    const contratoAtual = contratoMod.classificarContrato(dados.texto, {
      assuntoAtivo: assuntoAtivoContrato,
      textoCitado: dados.textoCitado,
      respondeuBot: Boolean(dados.respondeuBot),
      nomeAutorCitado: dados.nomeAutorCitado || '',
      janela: janelaContrato,
      fioPV: dados.fioPV,
      encaminhada: Boolean(dados.encaminhada),
      ehGrupo: Boolean(dados.ehGrupo)
    });
    dados.contrato = contratoAtual;
    dados.pista = contratoAtual.pista;
    const explicitoForaModulo = contratoAtual.explicito &&
      ['matematica', 'codigo', 'conceito', 'leve', 'generico', 'memoria', 'continuacao'].includes(contratoAtual.tipo);

    // Financeiro hibrido: keyword levanta candidato, intencao pelo contexto
    // da frase + janela das 10 decide chamar API; numero vem da fonte.
    // Conta/codigo/conceito explicito NUNCA cai aqui (sequestro do DIA).
    let classificacaoFinanceira = null;
    let consultaFinanceira = null;
    const pendFinPrevio = pendentesFinanceiro.get(chave);
    const respostaEsclarecimento = pendFinPrevio && !pendenteExpirou(pendFinPrevio) &&
      /^(sim|nao|isso|esse|essa|pode|confirmo|nunca|errado)$/.test(
        textoUtil.normalizar(dados.texto).replace(/\bjarv\w*\b/g, '').trim());
    if (financeiro && !dados.temFoto && !dados.temAudio &&
        (!explicitoForaModulo || respostaEsclarecimento)) {
      try {
        const janelaFin = memoriaSegura('janela-financeiro', () => (curta ? curta.buscarJanela(dados.chatId) : []), [])
          .filter((m) => !dados.messageId || m.messageId !== dados.messageId);
        classificacaoFinanceira = financeiro.classificar(dados.texto, {
          contextoRecente: [dados.textoCitado || '', ...janelaFin.map((m) => m.texto)].join(' ')
        });
      } catch (e) {
        console.error('[financeiro] classificacao falhou:', e.message);
        classificacaoFinanceira = null;
      }
    }
    // Resposta ao esclarecimento de ticker ("sim", "nao", codigo certo).
    const pendFin = pendentesFinanceiro.get(chave);
    if (pendFin && financeiro && !pendenteExpirou(pendFin) &&
        (!explicitoForaModulo || respostaEsclarecimento)) {
      const respostaCurta = textoUtil.normalizar(dados.texto).replace(/\bjarv\w*\b/g, '').trim();
      const codigoResposta = (String(dados.texto || '').match(/\b([A-Za-z]{4}\d{1,2})\b/) || [])[1];
      if (/^(sim|isso|esse|essa|pode|confirmo)$/.test(respostaCurta) && pendFin.sugestao) {
        apagarPendente(pendentesFinanceiro, chave);
        classificacaoFinanceira = {
          financeiro: true, escopoCompraVenda: false,
          ativos: [{ tipo: 'b3', simbolo: pendFin.sugestao, nome: pendFin.sugestao }],
          periodo: pendFin.periodo || null, querContexto: false, querAnalise: false,
          intencao: 'cotacao', motivo: 'ticker confirmado apos esclarecimento'
        };
      } else if (/^(nao|nunca|errado)$/.test(respostaCurta)) {
        definirPendente(pendentesFinanceiro, chave, { ...pendFin, sugestao: '', criadoEm: Date.now() });
        const pergunta = 'Beleza, qual é o código certo?' + pvMod.DEBOCHE;
        salvarTrocaCurta(dados, pergunta);
        await responder(sock, dados, pergunta, msgOriginal);
        await concluirAmpulheta();
        return;
      } else if (codigoResposta && !financeiro.detectarTickerComTypo(dados.texto)) {
        apagarPendente(pendentesFinanceiro, chave);
        classificacaoFinanceira = {
          financeiro: true, escopoCompraVenda: false,
          ativos: [{ tipo: 'b3', simbolo: codigoResposta.toUpperCase(), nome: codigoResposta.toUpperCase() }],
          periodo: pendFin.periodo || null, querContexto: false, querAnalise: false,
          intencao: 'cotacao', motivo: 'codigo corrigido apos esclarecimento'
        };
      } else if (classificacaoFinanceira && classificacaoFinanceira.esclarecimento) {
        // Novo typo: atualiza o pendente abaixo.
      } else {
        apagarPendente(pendentesFinanceiro, chave); // Assunto mudou: nao prende a conversa
      }
    }
    if (classificacaoFinanceira && classificacaoFinanceira.esclarecimento) {
      definirPendente(pendentesFinanceiro, chave, {
        token: classificacaoFinanceira.esclarecimento.token,
        sugestao: classificacaoFinanceira.esclarecimento.sugestao,
        periodo: classificacaoFinanceira.periodo || null,
        criadoEm: Date.now()
      });
      const pergunta = classificacaoFinanceira.esclarecimento.pergunta;
      salvarTrocaCurta(dados, pergunta);
      await responder(sock, dados, pergunta, msgOriginal);
      await concluirAmpulheta();
      return;
    }
    if (classificacaoFinanceira && classificacaoFinanceira.escopoCompraVenda) {
      let textoEscopo = financeiro.FRASE_ESCOPO;
      if (classificacaoFinanceira.ativos.length) {
        try {
          consultaFinanceira = await financeiro.consultar(classificacaoFinanceira);
          registrarConsultaFinanceira(dados, consultaFinanceira);
          if (consultaFinanceira.resultados.length) {
            textoEscopo += '\n' + financeiro.formatarResposta(consultaFinanceira);
          }
        } catch (e) {
          console.error('[financeiro] consulta do escopo falhou:', e.message);
        }
      }
      textoEscopo += '\nPosso mostrar preço, variação e analisar os dados e riscos.';
      salvarTrocaCurta(dados, textoEscopo);
      await responder(sock, dados, textoEscopo, msgOriginal);
      await concluirAmpulheta();
      return;
    }
    if (classificacaoFinanceira && classificacaoFinanceira.financeiro) {
      try {
        consultaFinanceira = await financeiro.consultar(classificacaoFinanceira);
          registrarConsultaFinanceira(dados, consultaFinanceira);
      } catch (e) {
        console.error('[financeiro] consulta falhou:', e.message);
        consultaFinanceira = { resultados: [], falhas: [], agora: new Date() };
      }
      // Cotacao direta: resposta deterministica, LLM nao toca no numero.
      // Analise/noticia/comparacao segue para o LLM com evidencia estruturada.
      if (!classificacaoFinanceira.querContexto && !classificacaoFinanceira.querAnalise) {
        const textoFin = financeiro.formatarResposta(consultaFinanceira);
        salvarTrocaCurta(dados, textoFin);
        await responder(sock, dados, textoFin, msgOriginal);
        await concluirAmpulheta();
        return;
      }
    }

    if (ehPerguntaDatasFontes(dados)) {
      const textoDatas = await responderDatasFontesCitada(dados);
      salvarTrocaCurta(dados, textoDatas);
      await responder(sock, dados, textoDatas, msgOriginal);
      await concluirAmpulheta();
      return;
    }

    let contextoLinguagem = resolverContextoLinguagemComCitado(dados); // Resolve estilo/idioma da resposta
    // Formato do contrato manda no dominio: codigo/conceito-codigo e
    // programacao, matematica e matematica, sem depender de palavra solta.
    if (linguagensMod && (contratoAtual.tipo === 'codigo' || contratoAtual.formato === 'codigo')) {
      contextoLinguagem = linguagensMod.resolverLinguagem('javascript codigo function', '');
    } else if (linguagensMod && contratoAtual.tipo === 'matematica') {
      contextoLinguagem = linguagensMod.resolverLinguagem('matematica integral equacao', '');
    }
    // Prompt enxuto por contrato: leve/conceito/codigo/matematica nao
    // carregam diretriz longa nem nota de identidade; factual/modulo sim.
    const instrucaoLinguagem = explicitoForaModulo || ['leve', 'conceito', 'codigo', 'matematica', 'continuacao'].includes(contratoAtual.tipo)
      ? '\n[Precisao]: denominacoes exatas como na pergunta; ambiguo, pergunte.' +
        contratoMod.instrucaoContrato(contratoAtual) +
        (dados.notaLuares ? '\n' + dados.notaLuares : '') +
        (dados.notaAutoridade ? '\n' + dados.notaAutoridade : '') +
        (contratoAtual.motivo === 'identidade-propria'
          ? '\n' + identidade.notaContextoIdentidade() : '')
      : REGRA_PRECISAO_TERMOS + ((contextoLinguagem && contextoLinguagem.instrucao)
        ? '\n[Diretriz de linguagem]: ' + contextoLinguagem.instrucao
        : '') + contratoMod.instrucaoContrato(contratoAtual) +
        (dados.notaLuares ? '\n' + dados.notaLuares : '') +
        (dados.notaAutoridade ? '\n' + dados.notaAutoridade : '') +
        '\n' + identidade.notaContextoIdentidade();

    let textoResposta = ''; // Resposta final a ser enviada

    // Audio citado/legenda: transcrever, resumir, traduzir; e
    // continuacao da musica identificada (letra/baixar/traduzir ela).
    try {
      if (!explicitoForaModulo && await tratarPedidoAudio(sock, dados, msgOriginal, chave, instrucaoLinguagem, concluirAmpulheta)) return;
    } catch (e) {
      if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-audio', e, { chatId: dados.chatId, fatal: true });
      await responder(sock, dados, 'Não consegui ouvir esse áudio agora. Tenta de novo daqui a pouco. 🙄', msgOriginal);
      await concluirAmpulheta();
      return;
    }

    // "Que musica e essa?" citando audio/MP3 ou na legenda: Shazam
    // reconhece pela melodia; nao achou, tenta pela letra transcrita.
    try {
      if (!explicitoForaModulo && identificarMod && identificarMod.ehPedidoIdentificar(dados.texto)) {
        const alvoAudio = pegarMsgAudioAlvo(msgOriginal);
        if (!alvoAudio) {
          await responder(sock, dados,
            'Manda o áudio ou responde marcando ele que eu identifico a música. 🤨', msgOriginal);
          await concluirAmpulheta();
          return;
        }
        let bufferAudio = null;
        try { bufferAudio = await baixarBufferDocumento(sock, alvoAudio.msg); } catch (e) {
          if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-identificar-download', e, { fatal: true });
        }
        if (!bufferAudio || !bufferAudio.length) {
          logChamada.marcarErroFatal('nao consegui baixar o audio pra identificar');
          await responder(sock, dados,
            'Não consegui baixar esse áudio pra identificar. Manda de novo. 🤨', msgOriginal);
          await concluirAmpulheta();
          return;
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
          return;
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
        return;
      }
    } catch (e) {
      if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-identificar', e, { chatId: dados.chatId, fatal: true });
      await responder(sock, dados, 'Não consegui identificar essa música agora. Tenta de novo daqui a pouco. 🤨', msgOriginal);
      await concluirAmpulheta();
      return;
    }

    // Letra por nome antes do download/LLM: mesmo esquema de busca,
    // certeza e opcoes do MP3, mas o usuario recebe so o texto.
    try {
      const pedidoLetra = !explicitoForaModulo && letraMod && typeof letraMod.analisarPedidoLetra === 'function'
        ? letraMod.analisarPedidoLetra(dados.texto)
        : null;
      if (pedidoLetra) {
        let nomeLetra = letraMod.extrairNomeLetra(dados.texto, busca && busca.limparNome);
        if (!nomeLetra) {
          const daFoto = await resolverNomeMusicaDaFoto(sock, dados, msgOriginal);
          nomeLetra = daFoto.nome;
          if (!nomeLetra) {
            // Resposta de falha com foto: [FIM] erro, nao ok.
            if (daFoto.tinhaFoto) logChamada.marcarErroFatal('nao consegui ler o nome da musica na foto');
            await responder(sock, dados, daFoto.tinhaFoto
              ? 'Não consegui ler o nome da música nessa foto. Manda o nome certinho, com o artista se souber. ☺️🎶'
              : 'Manda o nome da música que eu busco a letra. ☺️🎶', msgOriginal);
            await concluirAmpulheta();
            return;
          }
        }
        const resultadoLetra = await buscarOpcoesMidiaPorNome(nomeLetra, 'musica');
        if (resultadoLetra.erroBusca) {
          await responder(sock, dados, resultadoLetra.erro ||
            'A busca de musica falhou agora. Tenta de novo daqui a pouco. ☺️🎶', msgOriginal);
          await concluirAmpulheta();
          return;
        }
        if (resultadoLetra.certeza && resultadoLetra.escolhida) {
          await responder(sock, dados, 'Achei: ' + resultadoLetra.escolhida.titulo + ' ☺️🎶', msgOriginal);
          await enviarLetra(sock, dados, msgOriginal, resultadoLetra.escolhida,
            Boolean(pedidoLetra.querTraducao), chave);
          await concluirAmpulheta();
          return;
        }
        const opcoesLetra = Array.isArray(resultadoLetra.opcoes) ? resultadoLetra.opcoes.slice(0, 3) : [];
        if (!opcoesLetra.length) {
          await responder(sock, dados,
            'Não achei por esse nome. Manda o nome certinho, com o artista se souber. ☺️🎶', msgOriginal);
          await concluirAmpulheta();
          return;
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
          'Achei essas. Qual tu quer? ☺️🎶\n' + listaLetra + '\nResponde só o número.', msgOriginal);
        await concluirAmpulheta();
        return;
      }
    } catch (e) {
      if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-letra', e, { chatId: dados.chatId, fatal: true });
      await responder(sock, dados, 'Não consegui pegar a letra agora. Tenta de novo daqui a pouco. ☺️🎶', msgOriginal);
      await concluirAmpulheta();
      return;
    }

    // Fluxo dedicado de downloads antes do LLM
    try {
      if (!explicitoForaModulo && downloads && downloads.ehPedidoDownload && downloads.ehPedidoDownload(dados.texto, dados.textoCitado)) {
        const linkDireto = busca && typeof busca.extrairLink === 'function'
          ? busca.extrairLink(dados.texto + ' ' + (dados.textoCitado || ''))
          : ''; // Checa link direto no pedido ou citado

        if (linkDireto) {
          const resDl = await downloads.processarDownload(dados.texto, dados.textoCitado); // Baixa diretamente pelo link
          if (resDl.precisaEscolha) {
            definirPendente(pendentesDownload, chave, { link: resDl.link || linkDireto, aguardandoFormato: true, criadoEm: Date.now() }); // Salva link aguardando escolha de musica/video
            await responder(sock, dados, 'Quer como musica ou como video? Responde musica ou video que eu baixo.', msgOriginal); // Pede formato quando ambiguo
            await concluirAmpulheta(); // Finaliza ampulheta
            return;
          }
          if (resDl.erro) {
            await responder(sock, dados, resDl.erro, msgOriginal); // Informa erro de download
            await concluirAmpulheta(); // Finaliza ampulheta
            return;
          }
          if (resDl.caminho) {
            await enviarMidiasBaixadas(sock, dados, resDl, msgOriginal); // Envia cada arquivo no tipo certo (album inteiro)
            await concluirAmpulheta(); // Finaliza ampulheta
            return;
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
            return;
          }
          if (!nome && tipo === 'musica') {
            const daFoto = await resolverNomeMusicaDaFoto(sock, dados, msgOriginal);
            nome = daFoto.nome;
            if (!nome && daFoto.tinhaFoto) {
              await responder(sock, dados,
                'Não consegui ler o nome da música nessa foto. Manda o nome certinho, com o artista se souber. 🤨', msgOriginal);
              await concluirAmpulheta();
              return;
            }
          }
          if (!nome) {
            await responder(sock, dados, tipo === 'musica'
              ? 'Manda o nome da música que eu busco. 🤨'
              : 'Manda o nome da musica ou do video que eu busco.', msgOriginal);
            await concluirAmpulheta();
            return;
          }

          const resultadoBusca = await buscarOpcoesMidiaPorNome(nome, tipo);
          if (resultadoBusca.erroBusca) {
            await responder(sock, dados, resultadoBusca.erro || 'A busca de musica falhou agora. Tenta de novo daqui a pouco. 🤨', msgOriginal);
            await concluirAmpulheta();
            return;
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
            return;
          }

          const opcoesEncontradas = Array.isArray(resultadoBusca.opcoes) ? resultadoBusca.opcoes : [];
          if (!opcoesEncontradas.length) {
            await responder(sock, dados, tipo === 'musica'
              ? 'Não achei por esse nome. Manda o nome certinho, com o artista se souber. 🤨'
              : 'Nao achei por esse nome. Manda o nome certinho ou manda o link.', msgOriginal);
            await concluirAmpulheta();
            return;
          }

          // Sem certeza: mostra ate 3 opcoes e espera o numero.
          const tresOpcoes = opcoesEncontradas.slice(0, 3);
          definirPendente(pendentesDownload, chave, { opcoes: tresOpcoes, tipo, criadoEm: Date.now() });
          const lista = tresOpcoes.map((o, i) => {
            const extras = [o.canal, o.duracaoTexto].filter(Boolean).join(' · ');
            return (i + 1) + '. ' + o.titulo + (extras ? ' — ' + extras : '');
          }).join('\n');
          await responder(sock, dados, 'Achei essas. Qual tu quer? ' + (tipo === 'musica' ? '🤨' : '🙄') + '\n' + lista + '\nResponde só o número.', msgOriginal);
          await concluirAmpulheta();
          return;
        }
      }
    } catch (e) {
      if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-downloads', e, { chatId: dados.chatId }); // Registra falha de download
    }

    // Contrato ja decidido antes dos modulos (contratoAtual): tipo,
    // formato e orcamento num lugar so. Aqui so executa o ramo dele.

    // Fluxo principal de foto, resumo de estudo ou conversa/busca via LLM
    try {
      const msgFotoCitada = !dados.temFoto ? pegarMsgFotoCitada(msgOriginal) : null; // Verifica foto citada
      const temFotoReal = !!(dados.temFoto || dados.temFotoCitada || msgFotoCitada); // Confirma presenca de imagem

      if (contratoAtual.tipo === 'generico' && !temFotoReal && !dados.temAudio) {
        textoResposta = pistas.respostaGenerica(dados.texto, { ehGrupo: dados.ehGrupo, seed: chave });
        dados.semBase = false; dados.comBase = false;
      } else if (contratoAtual.tipo === 'matematica' && contratoAtual.matematicaDeterministica &&
          !temFotoReal && !dados.temAudio) {
        // Conta pura: deterministica no codigo, zero token, sem herdar
        // contexto financeiro/obra nenhum.
        textoResposta = contratoMod.respostaMatematica(contratoAtual.conta);
        dados.semBase = false; dados.comBase = false;
        contextoInvariantes = { semBase: false, contradicoes: [], linksPermitidos: [], pista: 'leve' };
      } else if (temFotoReal && (msgOriginal || msgFotoCitada)) {
        if (fotoServico && fotoServico.processarFoto) {
          const msgParaFoto = dados.temFoto ? msgOriginal : msgFotoCitada; // Seleciona mensagem com imagem
          const pedeSinopse = obraMod.ehPedidoSinopseObra(dados.texto, { temFoto: true }) || obraMod.ehPerguntaObra(dados.texto);
          const descricao = await fotoServico.processarFoto(sock, msgParaFoto,
            pedeSinopse
              ? 'Leia o titulo da obra escrito nesta foto exatamente como aparece (poster/capa/print) e descreva a foto de forma literal e direta, sem inventar detalhe.'
              : dados.texto); // Descreve imagem via Groq Vision
          if (pedeSinopse) {
            // Foto citada manda no titulo ("feliz" + poster Happy! = Happy!);
            // elenco/trama/datas so com base da busca factual.
            const ultimaFoto = pegarUltimaObra(dados);
            const sinopse = await responderSinopseObra({
              dados, texto: dados.texto, descricaoFoto: descricao, instrucaoLinguagem,
              tituloContexto: ultimaFoto ? ultimaFoto.titulo : '',
              tipoContexto: ultimaFoto ? ultimaFoto.tipo : '',
              baseGuardada: ultimaFoto, continuacao: Boolean(ultimaFoto)
            });
            textoResposta = sinopse.textoResposta;
            contextoInvariantes = { ...sinopse.contextoInvariantes, pista: 'factual',
              base: (sinopse.contextoInvariantes && sinopse.contextoInvariantes.base) || '',
              pergunta: dados.texto, citada: dados.textoCitado || '' };
            dados.comBase = true; dados.semBase = false;
          } else {
            dados.semBase = true; dados.comBase = false;
            // Foto lida + contexto da fala (citada, janela, legenda/audio
            // transcrito no texto) juntos: pedido curto nao anda isolado.
            const contextoFotoFala = obraMod.montarContextoFotoFala({
              descricaoFoto: descricao,
              texto: dados.texto || 'o que tem aqui?',
              textoCitado: dados.textoCitado,
              contextoConversa: montarContextoMemoria(dados).contexto
            });
            // Roteamento com foto/contexto: se a foto/fala cai numa
            // pasta de assunto, confere a fonte principal dela.
            const fonteFoto = contratoAtual.fonteOficial ||
              assuntosMod.detectarAssunto(dados.texto, {
                citada: [dados.textoCitado || '', descricao || ''].join('\n'),
                assunto: (dados.fioPV && dados.fioPV.assunto) || ''
              });
            const oficialFoto = await baseOficialPara(fonteFoto);
            if (oficialFoto.temBase) {
              dados.semBase = false; dados.comBase = true;
              contextoInvariantes = {
                semBase: false, contradicoes: oficialFoto.base.contradicoes,
                linksPermitidos: oficialFoto.base.linksPermitidos,
                pista: 'factual', base: oficialFoto.base.blocoRefinado,
                pergunta: dados.texto, citada: dados.textoCitado || ''
              };
            }
            textoResposta = await llm.responder(
              'Responda juntando a foto lida com o contexto da fala/conversa.\n\n' +
              contextoFotoFala + oficialFoto.bloco + oficialFoto.instrucao +
              instrucaoLinguagem,
              dados.textoCitado
            );
          }
        } else if (obraMod.ehPedidoSinopseObra(dados.texto, { temFoto: true })) {
          textoResposta = obraMod.respostaSemBaseObra('');
        } else {
          textoResposta = await llm.responder((dados.texto || 'Descreva essa foto') + instrucaoLinguagem, dados.textoCitado); // Fallback direto no LLM
        }
      } else if (ehPedidoVerificarLink(dados) && busca && typeof busca.verificarLink === 'function') {
        const linkVerificar = busca.extrairLink(dados.texto + ' ' + (dados.textoCitado || ''));
        const leitura = await busca.verificarLink(linkVerificar);
        if (!leitura.ok) {
          // Aviso honesto ja diz tudo: sem semBase pra nao duplicar.
          contextoInvariantes = { semBase: false, contradicoes: [], linksPermitidos: [linkVerificar] };
          textoResposta = 'Nao consegui abrir esse link pra conferir (' + leitura.motivo + '), entao nao vou afirmar se e verdade sem ler. Cola o texto aqui que eu confiro. 🙄';
        } else {
          const afirmacao = String(dados.texto || '').replace(/https?:\/\/[^\s]+/gi, ' ').trim();
          const trechos = await prepararBaseFactual(afirmacao || leitura.texto.slice(0, 200));
          contextoInvariantes = {
            semBase: false,
            contradicoes: trechos.contradicoes,
            linksPermitidos: [linkVerificar, leitura.urlFinal, ...trechos.linksPermitidos].filter(Boolean)
          };
          textoResposta = await llm.responder(
            'A pessoa perguntou se isso e verdade e mandou um link. Confira usando SOMENTE o conteudo lido do link e os trechos de busca abaixo. Diga o que o link afirma, se a busca confirma, contradiz ou nao confirma, sem inventar.' +
            '\n\nPergunta: ' + dados.texto +
            '\n\nConteudo lido do link (' + leitura.tipo + '):\n' + leitura.texto.slice(0, 6000) +
            (trechos.blocoRefinado ? '\n\nTrechos de busca:\n' + trechos.blocoRefinado : '\n\nBusca nao trouxe trecho util pra confirmar por fora.') +
            instrucaoLinguagem,
            dados.textoCitado
          );
        }
      } else if (ehPedidoResumoEstudo(dados)) {
        const janelaResumo = memoriaSegura('janela-resumo', () => (curta ? curta.buscarJanela(dados.chatId) : []), [])
          .filter((m) => !dados.messageId || m.messageId !== dados.messageId);
        // Documento PDF na mensagem ou citado: resume o arquivo mesmo.
        const msgDocCitada = !dados.temDocumento ? pegarMsgDocumentoCitada(msgOriginal) : null;
        // Prioridade do alvo: documento na msg > citado > documento
        // recente da mesma pessoa > link citado/janela (resolverAlvo).
        const msgDocumento = dados.temDocumento ? msgOriginal
          : (msgDocCitada || pegarDocumentoRecente(dados));
        const alvoResumo = msgDocumento ? { entrada: 'documento' } : resolverAlvoResumo(dados, janelaResumo);
        if (alvoResumo.ambiguo) {
          contextoInvariantes = { semBase: false, contradicoes: [], linksPermitidos: [] };
          textoResposta = alvoResumo.pergunta;
        } else {
        const entradaEstudo = alvoResumo.entrada;
        const gerarResumoEstudo = async (promptEstrito, meta) => {
            let baseFinal = promptEstrito; // Prompt estrito padrao
            // PDF/documento ja vem com base estruturada e teto pequeno:
            // refinador duplicaria a base e estouraria token (413).
            const ehPdfResumo = /pdf|documento/.test(String(meta.origem || ''));
            if (!ehPdfResumo && refinadorMod && typeof refinadorMod.refinarTrechos === 'function' && Array.isArray(meta.trechosBase)) {
              const refinado = await refinadorMod.refinarTrechos(entradaEstudo, meta.trechosBase); // Refina base quando refinador existir
              contextoInvariantes.semBase = Boolean(refinado && refinado.semBase); // Registra falta de base se houver
              contextoInvariantes.contradicoes = Array.isArray(refinado && refinado.contradicoes) ? refinado.contradicoes : []; // Registra contradicoes se houver
              contextoInvariantes.linksPermitidos = Array.isArray(refinado && refinado.trechos)
                ? refinado.trechos.map((t) => t && t.link).filter(Boolean)
                : []; // Registra links do material
              if (refinado && refinado.texto) {
                baseFinal = promptEstrito + '\n\nNotas refinadas:\n' + refinado.texto; // Acrescenta refinamento sem perder trava estrita
              }
            }
            if (ehPdfResumo) {
              // PDF: payload minimo (sem personalidade/linguagem/contexto)
              // e saida curta, pra caber no teto por minuto sem 413.
              return llm.responder(baseFinal, '', { maxTokens: 450, semPersonalidade: true });
            }
            return llm.responder(baseFinal + instrucaoLinguagem, '', { maxTokens: 900 }); // Resumo curto, sem citado duplicado
          };
        let resEstudo;
        if (msgDocumento && typeof resumoEstudoMod.resumirBuffer === 'function') {
          const docMeta = (msgDocumento.message && msgDocumento.message.documentMessage) || msgDocumento.documento || {};
          let bufferDoc = null;
          try { bufferDoc = await baixarBufferDocumento(sock, msgDocumento); } catch (e) {
            if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-documento', e, { fatal: true });
          }
          resEstudo = bufferDoc
            ? await resumoEstudoMod.resumirBuffer(bufferDoc, {
                mimetype: docMeta.mimetype || 'application/pdf',
                nomeArquivo: docMeta.fileName || 'documento.pdf',
                gerarResumo: gerarResumoEstudo
              })
            : { ok: false, aviso: 'Nao consegui baixar esse documento pra resumir. Manda de novo ou cola o texto. 🙄' };
          bufferDoc = null; // bruto apagado, so o resumo fica
        } else {
          resEstudo = await resumoEstudoMod.lerEResumirEstudo(entradaEstudo, { gerarResumo: gerarResumoEstudo });
        }

        // Limpeza: texto bruto extraido nao fica guardado, so o resumo
        // vai pra conversa/memoria curta.
        if (resEstudo) { resEstudo.trechosBase = []; resEstudo.promptEstrito = ''; }
        if (!resEstudo || !resEstudo.ok) {
          logChamada.marcarErroFatal('resumo falhou: ' + ((resEstudo && resEstudo.motivo) || 'sem conteudo'));
          // Aviso honesto ja diz tudo: sem semBase, senao a trava final
          // cola um segundo aviso ("nao ha base suficiente...").
          contextoInvariantes = { semBase: false, contradicoes: [], linksPermitidos: [] };
          textoResposta = (resEstudo && resEstudo.aviso) || 'Nao consegui ler o conteudo do estudo para resumir sem inventar. 🙄';
        } else {
          textoResposta = resEstudo.aviso
            ? (resEstudo.aviso + '\n\n' + resEstudo.resumo).trim()
            : resEstudo.resumo;
        }
        }
      } else if ((!explicitoForaModulo || contratoAtual.tipo === 'continuacao') && (obraMod.ehPedidoSinopseObra(dados.texto) ||
          obraMod.ehPerguntaObraDireta(dados.texto) ||
          obraMod.ehContinuacaoObra(dados.texto, pegarUltimaObra(dados), dados.textoCitado))) {
        // Continuacao/pergunta sobre a obra conhecida NAO cai na conversa
        // comum: volta pra fonte (ou base completa guardada) sempre.
        const ultima = pegarUltimaObra(dados);
        const continuacao = Boolean(ultima) &&
          obraMod.ehContinuacaoObra(dados.texto, ultima, dados.textoCitado);
        const sinopse = await responderSinopseObra({
          dados,
          texto: obraMod.ehFalaMais(dados.texto) && ultima
            ? ('fala mais sobre ' + (ultima.titulo || ultima.consulta))
            : dados.texto,
          tituloContexto: continuacao ? ultima.titulo : '',
          tipoContexto: continuacao ? ultima.tipo : '',
          baseGuardada: continuacao ? ultima : null,
          continuacao,
          instrucaoLinguagem
        });
        textoResposta = sinopse.textoResposta;
        contextoInvariantes = { ...sinopse.contextoInvariantes, pista: 'factual',
          base: (sinopse.contextoInvariantes && sinopse.contextoInvariantes.base) || '',
          pergunta: dados.texto, citada: dados.textoCitado || '' };
        dados.comBase = true; dados.semBase = false;
      } else if (dados.temAudio && !dados.texto) {
        textoResposta = 'Recebi teu áudio. Se é música, pergunta "que música é essa?" marcando ele; se quer o texto, pede "transcreve esse áudio". 🙄'; // Audio sem pedido claro
      } else if (contratoAtual.respostaPronta) {
        // Formula/conceito estavel conhecido: pronta conferida, sem fonte.
        textoResposta = contratoAtual.respostaPronta;
        dados.semBase = false; dados.comBase = false;
        contextoInvariantes = { semBase: false, contradicoes: [], linksPermitidos: [], pista: 'leve' };
      } else if (contratoAtual.tipo === 'memoria') {
        // Meta-conversa: a fonte e a memoria interna (curta/janela
        // das 10/fatos/temas via montarContextoMemoria completo),
        // sem busca web e sem recusa de fonte. Sem troca guardada,
        // honestidade deterministica com a retencao real (24h/10).
        const trocasMemoria = memoriaSegura('curta-memoria',
          () => (curta ? curta.buscar(dados.chatId) : []), []);
        const janelaMemoria = memoriaSegura('janela-memoria',
          () => (curta ? curta.buscarJanela(dados.chatId) : []), [])
          .filter((m) => !dados.messageId || m.messageId !== dados.messageId);
        contextoInvariantes = { semBase: false, contradicoes: [], linksPermitidos: [], pista: 'leve' };
        if (!trocasMemoria.length && !janelaMemoria.length) {
          textoResposta = contratoMod.RESPOSTA_MEMORIA_VAZIA;
          dados.semBase = false; dados.comBase = false;
        } else {
          dados.semBase = false; dados.comBase = Boolean(trocasMemoria.length);
          const promptMemoria = dados.texto +
            montarContextoMemoria(dados, contratoAtual).contexto +
            instrucaoLinguagem; // ja traz instrucaoContrato(memoria)
          textoResposta = await gerarComCompletude(promptMemoria, dados, contratoAtual);
        }
      } else if (['leve', 'conceito', 'codigo', 'matematica', 'continuacao'].includes(contratoAtual.tipo)) {
        // Leve/conceito/codigo/matematica: sem memoria despejada (so
        // citada/trecho relevante). Assunto com pasta (tecnologia/
        // conscienciologia) confere a fonte principal oficial antes
        // do modelo; sem base, conceito geral sem detalhe exato.
        dados.semBase = contratoAtual.tipo === 'leve';
        dados.comBase = contratoAtual.tipo === 'continuacao';
        contextoInvariantes = { semBase: false, contradicoes: [], linksPermitidos: [], pista: 'leve' };
        const oficial = await baseOficialPara(contratoAtual.fonteOficial);
        if (contratoAtual.fonteOficial) {
          dados.comBase = oficial.temBase;
          dados.semBase = !oficial.temBase;
          if (oficial.temBase) {
            contextoInvariantes = {
              semBase: false, contradicoes: oficial.base.contradicoes,
              linksPermitidos: oficial.base.linksPermitidos,
              pista: 'factual', base: oficial.base.blocoRefinado,
              pergunta: dados.texto, citada: dados.textoCitado || ''
            };
          }
        }
        const promptContrato = dados.texto +
          montarContextoMemoria(dados, contratoAtual).contexto +
          oficial.bloco + oficial.instrucao +
          instrucaoLinguagem;
        textoResposta = await gerarComCompletude(promptContrato, dados, contratoAtual);
      } else {
        const memoria = montarContextoMemoria(dados, contratoAtual); // Factual: janela + trocas + fatos + temas
        let contextoExtra = memoria.contexto;
        const historicoCurto = memoria.historicoCurto;

        const consultaBusca = enriquecerConsultaComContexto(dados.texto, dados, historicoCurto);
        // Assunto com pasta: fonte principal oficial primeiro; sem
        // pasta ou sem base oficial, cascata factual geral (busca.js).
        const baseFactual = await prepararBaseFactual(consultaBusca, chave,
          { fontePreferida: contratoAtual.fonteOficial || null });
        const temBase = Boolean(baseFactual.blocoRefinado) && !baseFactual.semBase;
        dados.comBase = temBase; dados.semBase = !temBase;
        contextoInvariantes = {
          semBase: false,
          contradicoes: baseFactual.contradicoes,
          linksPermitidos: baseFactual.linksPermitidos,
          pista: 'factual',
          base: baseFactual.blocoRefinado || '',
          pergunta: dados.texto,
          citada: dados.textoCitado || ''
        };
        if (baseFactual.blocoRefinado) {
          contextoExtra += '\n\nMaterial refinado da busca:\n' + baseFactual.blocoRefinado;
        }
        if (consultaFinanceira) {
          contextoExtra += '\n\n' + financeiro.montarEvidencia(consultaFinanceira);
          dados.comBase = true; dados.semBase = false;
        }

        let perguntaDisputa = '';
        const candidato = fatos && !(classificacaoFinanceira && classificacaoFinanceira.financeiro)
          ? extrairCandidatoFato(dados) : null;
        if (candidato) {
          const evidencia = montarEvidencia(candidato.texto, dados.texto, baseFactual);
          const resultadoFato = memoriaSegura('fatos-salvar', () => fatos.salvarFato(dados.chatId, candidato.texto, {
            quemFalou: dados.nomeRemetente || 'participante',
            temaSugerido: temaSugeridoPara(dados.chatId, candidato.texto),
            evidencia
          }), null);
          if (resultadoFato && resultadoFato.precisaPerguntarAgora) {
            perguntaDisputa = resultadoFato.pergunta;
          } else if (resultadoFato && resultadoFato.resolvido) {
            sincronizarTemas(dados.chatId);
            await avisarDonaPV(sock, resultadoFato.avisoParaDona);
          } else if (resultadoFato && resultadoFato.ok && resultadoFato.fato && temas) {
            memoriaSegura('temas-registrar', () => temas.registrarFatoAprovado(dados.chatId, resultadoFato.fato), null);
          }
        }

        if (perguntaDisputa) {
          textoResposta = perguntaDisputa;
        } else if (!temBase && !consultaFinanceira) {
          // Factual sem base (ou estourou ~8s buscando): recusa honesta
          // em vez de completar de cabeca.
          if (Date.now() - inicioResposta > 8000) console.log('[pistas] factual sem base apos 8s, recusa honesta');
          textoResposta = 'Não confirmei isso na fonte agora, então não vou inventar. 🙄';
        } else {
          const textoComContexto = dados.texto + contextoExtra + instrucaoLinguagem;
          textoResposta = await gerarComCompletude(textoComContexto, dados, contratoAtual);
        }
      }
    } catch (e) {
      if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-orquestrar', e, { chatId: dados.chatId, fatal: true }); // Registra falha geral
      else console.error('[ERRO] orquestrador | ' + logChamada.sanitizarMotivoErro(e)); // Loga no console caso servico de erro nao exista
      if (String((e && e.message) || '').includes('429')) {
        textoResposta = 'Eis, acabou o token agora. Espera um pouco que eu volto a responder.'; // Aviso de limite de tokens
      } else {
        textoResposta = 'Aconteceu um erro, fala para minha dona checar o que houve.'; // Mensagem padrao de erro
      }
    }

    // Pipeline unico de saida do contrato, nesta ordem e so nesta:
    // normalizar cercas -> porta factual -> invariantes -> posAjuste
    // linguagens/emoji UMA vez. Codigo/LaTeX protegido em todas.
    if (travas && travas.limparFinal) {
      textoResposta = travas.limparFinal(textoResposta);
    }
    const prontaIntacta = textoResposta === identidade.respostaIdentidade() ||
      contratoAtual.tipo === 'generico' ||
      (contratoAtual.tipo === 'matematica' && contratoAtual.matematicaDeterministica);
    let emojiAplicado = prontaIntacta;
    const saidaContrato = contratoMod.aplicarContratoSaida(textoResposta, {
      exigeFonte: Boolean(contextoInvariantes && contextoInvariantes.pista === 'factual' &&
        contextoInvariantes.base),
      base: contextoInvariantes && contextoInvariantes.base,
      pergunta: (contextoInvariantes && contextoInvariantes.pergunta) || dados.texto,
      citada: (contextoInvariantes && contextoInvariantes.citada) || dados.textoCitado || '',
      invariantes: (invariantesMod && typeof invariantesMod.aplicarTravasContexto === 'function')
        ? (texto) => {
            try {
              return invariantesMod.aplicarTravasContexto(texto,
                { ...contextoInvariantes, pergunta: dados.texto });
            } catch (e) {
              console.log('[invariantes] travas falharam:', e.message);
              return texto;
            }
          }
        : null,
      prontaFinal: (texto) => texto === identidade.respostaIdentidade(),
      posAjuste: (!prontaIntacta && contextoLinguagem &&
          typeof contextoLinguagem.posAjuste === 'function')
        ? (texto) => {
            try {
              const ajustado = contextoLinguagem.posAjuste(texto);
              emojiAplicado = true;
              return ajustado;
            } catch (e) {
              console.log('[emoji] posAjuste falhou, usando reserva:', e.message);
              return texto;
            }
          }
        : null
    });
    textoResposta = saidaContrato.texto;
    if (saidaContrato.porta && saidaContrato.porta.recusou) {
      dados.semBase = true; dados.comBase = false;
    }
    if (contextoInvariantes && contextoInvariantes.obra) {
      textoResposta = obraMod.aplicarEmojiObra(textoResposta);
      emojiAplicado = true;
    }
    // Garantia deterministica: texto longo/detalhado sempre com emoji
    // nas DUAS pontas, mesmo se posAjuste falhar/devolver sem emoji.
    const textoLongoFinal = textoResposta.length > 600 ||
      textoResposta.split(/\n\s*\n/).filter((x) => x.trim()).length >= 2;
    const temEmojiPontas = /^\p{Extended_Pictographic}/u.test(textoResposta.trim()) &&
      /\p{Extended_Pictographic}(?:\uFE0F)?$/u.test(textoResposta.trim());
    const prontaFinalAgora = prontaIntacta ||
      textoResposta === identidade.respostaIdentidade();
    if (!prontaFinalAgora && (!emojiAplicado || (textoLongoFinal && !temEmojiPontas))) {
      console.log('[emoji] aplicando reserva nas pontas (longo/detalhado ou modulo fora)');
      textoResposta = aplicarEmojiReserva(textoResposta, dados.texto);
    }

    // Trava final de identidade: afirmacao falsa de modelo/empresa em
    // primeira pessoa vira a resposta pronta, com o deboche no lugar.
    if (identidade.afirmacaoFalsaIdentidade(textoResposta)) {
      textoResposta = identidade.respostaIdentidade();
    }

    salvarTrocaCurta(dados, textoResposta); // Guarda so a troca em que o bot participou
    if (!dados.ehGrupo && contratoAtual.tipo === 'continuacao') {
      const fioAtual = dados.fioPV || {};
      registrarFioPV(dados.chatId, dados, {
        assunto: fioAtual.assunto || extrairAssuntoPacote(dados.textoCitado || dados.texto),
        citada: fioAtual.citada || String(dados.textoCitado || dados.texto || ''),
        pedido: fioAtual.pedido || dados.texto
      }, textoResposta);
    }

    // Oferta de PV vinda do LLM: registra o pendente antes de enviar, para
    // a oferta nunca ser promessa que ele nao cumpre.
    if (dados.ehGrupo && pvMod.ofertaPVnoTexto(textoResposta)) {
      registrarOfertaPV(dados, '', '', {
        citada: String(textoResposta).slice(0, 3000), pedido: dados.texto
      });
    }

    const resultado = await responder(sock, dados, textoResposta, msgOriginal); // Envia resposta ao WhatsApp
    if (resultado && resultado.respostaPendente) {
      definirPendente(pendentes, chave, resultado.respostaPendente); // Guarda continuacao caso resposta tenha sido dividida
      // Resposta longa em grupo sai com oferta de PV: registra a oferta com
      // o resto, no mesmo fluxo (fila por conversa garante que o aceite so
      // e processado depois disto).
      if (dados.ehGrupo && resultado.precisaEscolhaGrupo) {
        registrarOfertaPV(dados, '', resultado.respostaPendente.resto, { pedido: dados.texto });
      }
    } else if (pendente) {
      apagarPendente(pendentes, chave); // Limpa pendente anterior quando concluido
    }

    await concluirAmpulheta(); // Finaliza ampulheta
  } catch (e) {
    await concluirAmpulheta(); // Garante saida da ampulheta mesmo em excecao nao tratada
    throw e; // Propaga erro para camada superior
  }
}

// Tipo minimamente util da chamada pro log do console, reaproveitando
// os classificadores que o fluxo ja usa (nada de logica nova pesada).
// Retorna { tipo, recusado } sem texto da mensagem nem link.
function classificarTipoChamada(dados) {
  const texto = String((dados && dados.texto) || '');
  try {
    if (!temPossivelComandoVozPara(dados) && (dados.soReagir || dados.nivelChamada === 'terceira-pessoa' ||
        dados.nivelChamada === 'nao-e-pra-ele' ||
        (dados.ehGrupo && !dados.foiChamado))) {
      return { tipo: 'citado sem chamar', recusado: false };
    }
    const avaliacao = autoridade.avaliarPedido({
      texto,
      textoCitado: dados.textoCitado,
      ehDona: eDona(dados),
      citouDona: dados.citouDona,
      mencionouDona: dados.mencionouDona
    });
    if (avaliacao.barrar) return { tipo: 'burla barrada', recusado: true };

    if (temPossivelComandoVozPara(dados)) return { tipo: 'comando voz', recusado: false };
    if (boasVindas.ehPedidoBoasVindas(texto, dados)) return { tipo: 'boas-vindas', recusado: false };
    if (audioMod && letraMod) {
      const infoLog = pegarMusicaIdentificada(dados);
      if (infoLog && audioMod.analisarContinuacaoMusica(texto)) {
        const cont = audioMod.analisarContinuacaoMusica(texto);
        return { tipo: cont.acao === 'baixar' ? 'musica' : 'letra', recusado: false };
      }
      const pedidoAudioLog = audioMod.analisarPedidoAudio(texto, Boolean(dados.temAudio || dados.temAudioCitado));
      if (pedidoAudioLog) {
        return { tipo: pedidoAudioLog.acao === 'resumir' ? 'resumo de audio'
          : pedidoAudioLog.acao === 'traduzir' ? 'traduzir audio' : 'transcrever audio', recusado: false };
      }
    }
    // "Resume" nunca e letra, mesmo com pendente de letra aberto.
    if (ehPedidoResumoEstudo(dados)) {
      if (dados.temDocumento || dados.temDocumentoCitado || pegarDocumentoRecente(dados)) {
        return { tipo: 'resumo de documento (PDF)', recusado: false };
      }
      const alvoResumoLog = texto + ' ' + String(dados.textoCitado || '');
      if (/\.pdf(\?|#|\s|$)/i.test(alvoResumoLog)) return { tipo: 'resumo de link (PDF)', recusado: false };
      if (/https?:\/\//i.test(alvoResumoLog)) return { tipo: 'resumo de link', recusado: false };
      return { tipo: 'resumo de texto', recusado: false };
    }
    const chave = chavePendente(dados);
    const pendDl = pendentesDownload.get(chave);
    const textoCurto = texto.trim().split(/\s+/).filter(Boolean).length <= 4;
    if (pendDl && textoCurto) {
      if (pendDl.aguardandoTraducaoLetra || pendDl.intencao === 'letra') {
        return { tipo: 'letra', recusado: false };
      }
      if (pendDl.aguardandoFormato || (Array.isArray(pendDl.opcoes) && pendDl.opcoes.length)) {
        return { tipo: pendDl.tipo === 'musica' ? 'musica' : 'download', recusado: false };
      }
    }
    if (pvMod.pedidoDiretoPV(texto) || pvMod.perguntaSobrePV(texto) ||
        (pendentesPV.has(chave) && (pvMod.aceitePV(texto) || pvMod.recusaPV(texto) || pvMod.continuaAqui(texto)))) {
      return { tipo: 'PV', recusado: false };
    }
    if (fatos) {
      const disputa = memoriaSegura('log-disputa', () => fatos.buscarDisputaAtiva(dados.chatId), null);
      if (disputa) {
        const decisao = memoriaSegura('log-disputa-cont', () => fatos.eContinuacaoDaDisputa(dados, disputa), null);
        if (decisao && decisao.eContinuacao) return { tipo: 'disputa', recusado: false };
      }
    }
    const contratoLog = contratoMod.classificarContrato(texto, { textoCitado: dados.textoCitado, respondeuBot: Boolean(dados.respondeuBot), nomeAutorCitado: dados.nomeAutorCitado || '' });
    if (contratoLog.explicito &&
        ['matematica', 'codigo', 'conceito', 'continuacao'].includes(contratoLog.tipo)) {
      return { tipo: contratoLog.tipo, recusado: false };
    }
    if (financeiro && !dados.temFoto && !dados.temAudio) {
      const janela = memoriaSegura('log-janela-fin', () => (curta ? curta.buscarJanela(dados.chatId) : []), [])
        .filter((m) => !dados.messageId || m.messageId !== dados.messageId);
      const classFin = financeiro.classificar(texto, {
        contextoRecente: janela.map((m) => m.texto).join(' ')
      });
      if (classFin.financeiro || classFin.esclarecimento || pendentesFinanceiro.has(chave)) {
        return { tipo: 'financeiro', recusado: Boolean(classFin.escopoCompraVenda) };
      }
    }
    if (identificarMod && identificarMod.ehPedidoIdentificar(texto)) {
      return { tipo: 'identificar musica', recusado: false };
    }
    if (letraMod && typeof letraMod.analisarPedidoLetra === 'function' &&
        letraMod.analisarPedidoLetra(texto)) {
      return { tipo: 'letra', recusado: false };
    }
    if (downloads && downloads.ehPedidoMusicaPorNome && downloads.ehPedidoMusicaPorNome(texto)) {
      return { tipo: 'musica', recusado: false };
    }
    if (downloads && downloads.ehPedidoDownload && downloads.ehPedidoDownload(texto, dados.textoCitado)) {
      return { tipo: downloads.ehMusica && downloads.ehMusica(texto) ? 'musica' : 'download', recusado: false };
    }
    if (ehPedidoVerificarLink(dados)) return { tipo: 'verificar link', recusado: false };
    if (dados.temFoto || dados.temFotoCitada) return { tipo: 'foto', recusado: false };
    if (dados.temAudio && !texto.trim()) return { tipo: 'audio', recusado: false };
    if (dados.temDocumento || dados.temDocumentoCitado) return { tipo: 'documento', recusado: false };
  } catch (_) {
    // Classificar pro log nunca quebra a chamada.
  }
  return { tipo: 'conversa', recusado: false };
}

// Wrapper de log: [CHAMADA] na entrada, erros internos com contexto no
// meio e [FIM] sempre, na mesma tela e em ordem cronologica.
async function orquestrar(sock, dados, msgOriginal) {
  if (!sock || !dados) return;
  if (dados.temDocumento) registrarDocumentoRecente(dados, msgOriginal);
  const inicio = Date.now();
  const { tipo, recusado } = classificarTipoChamada(dados);
  const numero = logChamada.numeroDoRemetente(dados) || 'sem numero';
  console.log(logChamada.formatarChamada(dados, tipo));
  let status = recusado ? 'recusado' : 'ok';
  let motivo = '';
  const contexto = { tipo, numero, motivoFatal: '' };
  try {
    await logChamada.comContextoChamada(contexto, () => orquestrarInterno(sock, dados, msgOriginal));
    if (contexto.motivoFatal && status === 'ok') {
      status = 'erro';
      motivo = contexto.motivoFatal;
    }
  } catch (e) {
    status = 'erro';
    motivo = e;
    throw e;
  } finally {
    console.log(logChamada.formatarFim(tipo, status, Date.now() - inicio, motivo));
  }
}

module.exports = { orquestrar, classificarTipoChamada, tratarBoasVindas, registrarDocumentoRecente, pegarDocumentoRecente, enviarMidiasBaixadas, temOfertaPVPara, temEsclarecimentoFinanceiroPara, temPendenteDownloadPara, temPossivelComandoVozPara, registrarMusicaIdentificada, pegarMusicaIdentificada, ehPedidoResumoEstudo, resolverAlvoResumo, ehPedidoVerificarLink, ehTentaDeNovoResumo, pegarMsgAudioAlvo, REGRA_PRECISAO_TERMOS, aplicarEmojiReserva, registrarUltimaObra, pegarUltimaObra, ehPerguntaDatasFontes, extrairDatasFontesDaCitada, registrarConsultaFinanceira, montarContextoMemoria, pacotePV, contextoAssuntoPV, pegarFioPV, registrarFioPV, extrairAssuntoPacote, pistas, cacheAssunto, contrato: contratoMod, gerarComCompletude, assuntos: assuntosMod, baseOficialPara, prepararBaseFactual };
