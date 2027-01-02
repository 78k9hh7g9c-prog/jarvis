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
const { QUER_CONTINUAR, ERRO_OUVIR_AUDIO, MENU_FUNCOES, ehPedidoMenu, ehPedidoApresentacao } = require('./conversa/mensagens'); // Mensagens prontas num lugar so
const luaresMod = require('./regras/luares'); // Luares (dona) x lua/luar (astro)
const autoridade = require('./regras/autoridade'); // Recado da dona nao e autorizacao; interno barrado antes do LLM
const identidade = require('./regras/identidade'); // Verdade sobre quem ele e; acusacao confere, nao se defende no automatico
const pvMod = require('./conversa/pv'); // Continuar no PV de verdade: pedido, aceite, recusa, oferta
const boasVindas = require('./conversa/boas-vindas'); // Cartinha manual de boas-vindas (texto da dona)
const pessoasUtil = require('../whatsapp/pessoas'); // Nome de exibicao e mencoes
const logChamada = require('./log-chamada'); // Log de console: numero + tipo, sem texto/link
const obraMod = require('../assuntos/entretenimento');
const pistas = require('./pistas'); // Porta de saida factual + cache de assunto
const intencao = require('./intencao'); // Quadro unico de intencao atual + arbitro de rotas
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
const { criarFluxoAgenda, analisarPedidoAgenda, analisarPedidoPostagemImediata, ehIntencaoAgenda, ehPedidoListaAgendas, analisarPedidoCancelar } = require('./fluxos/agenda');
const { criarFluxoPV } = require('./fluxos/pv');
const { criarFluxoPendentes } = require('./fluxos/pendentes');
const { criarFluxoFinanceiro } = require('./fluxos/financeiro');
const { criarFluxoConversa } = require('./fluxos/conversa');
const { criarFluxoDownloads } = require('./fluxos/downloads');
const { criarFluxoResumoVideo } = require('./fluxos/resumo-video');
const resumoVideoMod = require('../servicos/resumo-video');
const { criarFluxoLeitura } = require('./fluxos/leitura');
const { criarFluxoImagem, analisarPedidoImagem, montarPerguntaVisaoRefazer, SYSTEM_TRADUCAO } = require('./fluxos/imagem');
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
// Motor da formula em imagem (MathJax + resvg): se a dependencia nao
// instalou no deploy, aparece aqui na subida em vez de a imagem
// sumir em silencio na conversa (print 18:59).
try {
  const diagFormula = require('../servicos/formula-imagem').diagnostico();
  console.log('[formula] motor ' + (diagFormula.ok
    ? 'ok' : 'INDISPONIVEL: ' + diagFormula.motivo));
} catch (e) {
  console.log('[formula] motor INDISPONIVEL: ' + String((e && e.message) || e).slice(0, 200));
}

// Reforco da regra de precisao que mora na personalidade: repetida
// perto do fim do prompt, depois do material e antes da diretriz de
// linguagem, porque recencia pesa mais que system distante.
const REGRA_PRECISAO_TERMOS = '\n[Precisao de termos]: use as denominacoes exatas de pessoas, temas, conceitos e termos tecnicos como aparecem no material e na pergunta; nao troque por sinonimo generico, apelido ou nome inventado. Ambiguo, pergunte.';

const { pendentes, pendentesDownload, pendentesPV, pendentesFinanceiro,
  ultimosPV, fiosPV, EXPIRACAO_DOWNLOAD_MS, salvarPendentes, avisoBurlaRecente,
  registrarAvisoBurla, definirPendente, apagarPendente, chavePendente,
  pendenteDownloadExpirou, interpretarEscolhaFormato, eSoNumero,
  temEsclarecimentoFinanceiroPara, tratarContinuacaoPendente } =
  criarFluxoPendentes({
    pendenteExpirou, textoUtil, continuarResposta, responder, pvMod,
    errosMod, devePararContinuacao
  });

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
  enriquecerPessoas, classificarMensagemLuares, tratarPortasRegras } = criarFluxoMemoriaContexto({
  curta, fatos, temas, pessoasUtil, identidade, luaresMod, donaMod, donaConfig,
  pvMod, errosMod, avisoBurlaRecente, registrarAvisoBurla,
  nonGoals, travas, donaConfig, responder, ehCorrecao, extrairCorrecao,
  apagarPendente, pendentes
});

const { registrarUltimaObra, pegarUltimaObra, limparUltimaObra, registrarConsultaFinanceira,
  ehPerguntaDatasFontes, extrairDatasFontesDaCitada, responderDatasFontesCitada,
  responderMetaCitada,
  responderSinopseObra, ehPedidoPesquisaDeNovo, perguntaOriginalDaJanela } = criarFluxoObra({
  obraMod, llm, textoUtil, financeiro, chavePendente, EXPIRACAO_DOWNLOAD_MS,
  prepararBaseFactual, montarContextoMemoria, curta, memoriaSegura
});

const { tratarFinanceiro } = criarFluxoFinanceiro({
  financeiro, pendentesFinanceiro, definirPendente, apagarPendente,
  pendenteExpirou, textoUtil, memoriaSegura, curta, pvMod, salvarTrocaCurta,
  responder, registrarConsultaFinanceira, ehPerguntaDatasFontes,
  responderDatasFontesCitada
});

const { pegarMsgFotoCitada, ehDocumentoAudio, desembrulharDocumento,
  pegarMsgAudioAlvo, baixarBufferDocumento, resolverNomeMusicaDaFoto,
  buscarOpcoesMidiaPorNome, enviarLetra, registrarMusicaIdentificada,
  pegarMusicaIdentificada, limparMusicaIdentificada, registrarAudioRecente, ehAudioMusicaSemPedido,
  temPossivelComandoVozPara, baixarETranscreverAudio,
  amostraTranscricao, enviarLetraDaIdentificada, baixarIdentificada,
  tratarPedidoAudio, alvoTraduzMusica, temPendenteDownloadPara,
  tratarIdentificarMusica, tratarLetraPorNome } = criarFluxoAudioMusica({
  busca, letraMod, audioMod, fotoServico, errosMod, downloads, logChamada, llm,
  responder, enviarMidiasBaixadas, enviarTextoEmPartes, salvarTrocaCurta,
  definirPendente, pendentesDownload, chavePendente, textoUtil,
  pendenteDownloadExpirou, identificarMod
});

const { tratarResumoVideo, registrarVideoRecente, pegarVideoRecente } = criarFluxoResumoVideo({
  downloads, letraMod, llm, responder, enviarTextoEmPartes,
  salvarTrocaCurta, baixarBufferDocumento, fotoServico, errosMod,
  definirPendente, apagarPendente, pendentesDownload, enviarMidiasBaixadas,
  falarTextoCurto: (...args) => falarTextoCurto(...args)
});

const { tratarPendentesDownload, tratarDownload } = criarFluxoDownloads({
  textoUtil, letraMod, enviarTextoEmPartes, salvarTrocaCurta, responder,
  downloads, enviarMidiasBaixadas, errosMod, busca, enviarLetra,
  definirPendente, apagarPendente, pendentesDownload, interpretarEscolhaFormato,
  eSoNumero, resolverNomeMusicaDaFoto, buscarOpcoesMidiaPorNome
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

const { tratarConversaPrincipal, finalizarResposta } = criarFluxoConversa({
  pistas, contratoMod, pegarMsgFotoCitada, fotoServico, obraMod, pegarUltimaObra,
  responderSinopseObra, montarContextoMemoria, assuntosMod, baseOficialPara, llm,
  busca, ehPedidoVerificarLink, prepararBaseFactual, ehPedidoResumoEstudo,
  memoriaSegura, curta, pegarMsgDocumentoCitada, pegarDocumentoRecente,
  resolverAlvoResumo, refinadorMod, resumoEstudoMod, baixarBufferDocumento,
  errosMod, logChamada, gerarComCompletude, enriquecerConsultaComContexto,
  financeiro, fatos, extrairCandidatoFato, montarEvidencia, temaSugeridoPara,
  sincronizarTemas, avisarDonaPV, temas, travas, identidade, invariantesMod,
  aplicarEmojiReserva, salvarTrocaCurta, registrarFioPV, extrairAssuntoPacote,
  pvMod, registrarOfertaPV, responder, definirPendente, apagarPendente, pendentes,
  falarTextoCurto: (...args) => falarTextoCurto(...args)
});

const { tratarAgenda, iniciarAgenda, registrarGrupoConhecido, temAgendaIncompletaPendente } = criarFluxoAgenda({
  responder, salvarTrocaCurta, avisarDonaPV, eDona,
  prepararBaseFactual, assuntosMod, llm, errosMod, enviarTextoUnico
});

const { analisarPedidoLeitura, tratarLeitura, falarTextoCurto, temConfirmacaoLeituraPendente } = criarFluxoLeitura({
  textoUtil, responder, enviarTextoUnico, salvarTrocaCurta, eDona,
  pegarMsgDocumentoCitada, pegarDocumentoRecente, baixarBufferDocumento,
  logChamada, ehCorrecao, extrairCorrecao, pessoasUtil,
  gerarAnalise: (prompt) => llm.responder(prompt, '', { maxTokens: 700 })
});

const { tratarImagem } = criarFluxoImagem({
  textoUtil, responder, salvarTrocaCurta, pegarMsgFotoCitada,
  // Refazer foto: visao devolve prompt enxuto (160 tokens, cabe
  // logo/texto exato + preservacao) ja com a mudanca; quem gera
  // e o FLUX, nunca ferramenta externa.
  descreverFotoPrompt: (sock, msg, mudanca) => fotoServico.processarFoto(
    sock, msg, montarPerguntaVisaoRefazer(mudanca), { maxTokens: 160 }),
  // FLUX entende melhor em ingles: traducao curta com o modelo,
  // gasto pequeno; falha cai na descricao original.
  // System curto + descricao crua: sem personalidade/data/contexto.
  traduzirPrompt: (descricao) => llm.responder(
    descricao, '', { maxTokens: 60, systemCurto: SYSTEM_TRADUCAO })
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
      texto = aparado + '\n\n' + QUER_CONTINUAR;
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

  // Musica mandada sozinha: guarda na janela (audio recente) e
  // silencio, sem pergunta de formato. O pedido seguinte ("letra
  // dessa musica") usa esse audio; uma resposta so.
  if (ehAudioMusicaSemPedido(dados, msgOriginal)) {
    registrarAudioRecente(dados, msgOriginal);
    return;
  }

  // Comando/pergunta por voz: audio de voz curto sem texto. Transcreve
  // e o texto entra no MESMO fluxo de mensagem escrita (busca factual,
  // financeiro, musica, anti-burla pela identidade de quem enviou).
  // Em grupo so age se comecar chamando ele; conversa alheia, silencio.
  if (!dados.comandoVoz && temPossivelComandoVozPara(dados) && audioMod && letraMod) {
    const alvoVoz = pegarMsgAudioAlvo(msgOriginal);
    const ouvidaVoz = alvoVoz
      ? await baixarETranscreverAudio(sock, alvoVoz,
          dados.ehGrupo ? audioMod.LIMITE_SEGUNDOS_VOZ : audioMod.LIMITE_SEGUNDOS_AUDIO)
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
      comandoVoz: true,
      // Regra da Lu: perguntou por audio, responde com audio
      // (Antonio). Arquivo/musica/letra longa saem pelos fluxos
      // proprios antes; voz fora do ar cai em texto no finalizar.
      responderEmAudio: true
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
    mencionouDona: dados.mencionouDona,
    nomeRemetente: dados.nomeRemetente,
    ehGrupo: dados.ehGrupo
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

  // Contexto unico das portas: cada fluxo recebe o mesmo ctx, trata ou
  // devolve false, e o roteador segue na ordem abaixo.
  const ctx = {
    sock, dados, msgOriginal, chave, pendente, pendDl, avaliacaoAutoridade,
    inicioResposta, concluirAmpulheta, contextoInvariantes,
    contratoAtual: null, explicitoForaModulo: false,
    classificacaoFinanceira: null, consultaFinanceira: null,
    contextoLinguagem: null, instrucaoLinguagem: '', textoResposta: '', quadro: null
  };

  try {
    // Quadro unico de intencao atual ANTES dos modulos: ato/alvo/
    // entidade/atributo/relacao/modulo/fonte/orcamento decididos uma
    // vez, com precedencia seguranca > provocacao/correcao/meta >
    // comando explicito > pendente se responde a ele > continuacao >
    // contexto ativo. Log so metadados seguros.
    const montarQuadroAtual = () => intencao.montarQuadroIntencao(dados.texto, {
      textoCitado: dados.textoCitado,
      respondeuBot: Boolean(dados.respondeuBot),
      assuntoAtivo: cacheAssunto.pegar(chave),
      ultimaObra: pegarUltimaObra(dados),
      musicaAtiva: pegarMusicaIdentificada(dados),
      pendenteDownload: pendDl,
      pendente,
      fioPV: pegarFioPV(dados),
      janela: memoriaSegura('janela-intencao',
        () => (curta ? curta.buscarJanela(dados.chatId) : []), [])
        .filter((m) => !dados.messageId || m.messageId !== dados.messageId),
      segurancaBarrar: Boolean(avaliacaoAutoridade.barrar),
      leituraPendente: temConfirmacaoLeituraPendente(dados),
      agendaIncompleta: temAgendaIncompletaPendente(dados),
      disputaAtiva: Boolean(memoriaSegura('fatos-disputa-quadro',
        () => (fatos ? fatos.buscarDisputaAtiva(dados.chatId) : null), null)),
      querContinuar: Boolean(dados.querContinuar),
      mandaNoPV: Boolean(dados.mandaNoPV),
      chamouJarv: Boolean(dados.chamouJarv),
      foiChamado: Boolean(dados.foiChamado),
      ehGrupo: Boolean(dados.ehGrupo)
    });
    let quadro = montarQuadroAtual();
    dados.quadro = quadro;
    ctx.quadro = quadro;

    // Burla por recado da dona / pedido de interno / acao so-da-dona:
    // recusa curta e deterministica, sem LLM, sem salvar fato ou troca.
    if (avaliacaoAutoridade.barrar) {
      console.log(intencao.formatarLogDecisao(quadro, { veredito: 'barrado' }));
      await avisarTentativaBurla(sock, dados, avaliacaoAutoridade);
      await responder(sock, dados, avaliacaoAutoridade.resposta, msgOriginal);
      await concluirAmpulheta();
      return;
    }

    // "Pesquisa ae" citando a recusa: retoma a pergunta original da
    // janela e pesquisa de novo, em vez de falar da citada. O quadro
    // e remontado sobre a pergunta retomada, sem a citada da recusa.
    if (ehPedidoPesquisaDeNovo(dados)) {
      const original = perguntaOriginalDaJanela(dados);
      if (original) {
        dados.texto = original;
        dados.textoCitado = '';
        dados.respondeuBot = false;
        ctx.dados = dados;
        quadro = montarQuadroAtual();
        dados.quadro = quadro;
        ctx.quadro = quadro;
      }
    }
    // Arbitro completo: cada modulo so executa se for dono da rota
    // (candidato explicito so vence quadro generico; perdedor de
    // intencao composta e meta/correcao/provocacao nao sequestram).
    const podeExecutar = (modulo, opcoes = {}) =>
      intencao.avaliarRota(quadro, modulo, { candidato: true, ...opcoes }).autorizado;
    ctx.podeExecutar = podeExecutar;

    // Correcao citando invalida o contexto antigo (assunto/obra
    // guardados nao voltam como verdade na proxima pergunta).
    if (quadro.ato === 'correcao' && quadro.invalidaContexto) {
      cacheAssunto.limpar(chave);
      limparUltimaObra(dados);
      if (limparMusicaIdentificada) limparMusicaIdentificada(dados);
      apagarPendente(fiosPV, dados.chatId);
      apagarPendente(pendentes, chave);
      memoriaSegura('curta-invalidar-correcao',
        () => (curta && curta.invalidarUltimaTroca
          ? curta.invalidarUltimaTroca(dados.chatId, { motivo: quadro.motivo }) : null), null);
    }

    // Acusacao/correcao citando fala dele: confere antes de agenda,
    // PV, pendente e contexto. Provocacao/meta nao viram acusacao.
    if (quadro.ato !== 'provocacao' && quadro.ato !== 'meta' &&
        await tratarAcusacao(sock, dados, msgOriginal, concluirAmpulheta)) return;

    // Provocacao dirigida atual vence musica/obra/citada/pendente:
    // deboche curto deterministico, zero busca e zero textao.
    if (quadro.ato === 'provocacao') {
      const respostaProvocacao = pistas.respostaProvocacaoIronica(
        dados.texto, { ehGrupo: dados.ehGrupo, quadro });
      await responder(sock, dados, respostaProvocacao, msgOriginal);
      salvarTrocaCurta(dados, respostaProvocacao);
      await concluirAmpulheta();
      return;
    }

    // Meta fontes/datas da pesquisa citada: proveniencia da citada,
    // sem nova busca e sem transformar a citada em pergunta nova.
    if (quadro.ato === 'meta' && quadro.atributoPedido === 'fontes') {
      const textoMeta = await responderMetaCitada(dados);
      salvarTrocaCurta(dados, textoMeta);
      await responder(sock, dados, textoMeta, msgOriginal);
      await concluirAmpulheta();
      return;
    }

    // Confirmacao da leitura ("Ok" apos "OK?") antes de qualquer
    // pendente generico/reacao: so com pendente valida (5h) e so se
    // o quadro nao for meta/correcao.
    if (quadro.ato !== 'meta' && quadro.ato !== 'correcao' &&
        temConfirmacaoLeituraPendente(dados) && podeExecutar('leitura') && await tratarLeitura(ctx)) return;

    // Boas-vindas/agenda/PV sao comando explicito: meta/correcao nao
    // sao sequestradas por esses modulos.
    if (quadro.ato !== 'meta' && quadro.ato !== 'correcao') {
      // Boas-vindas manual: pedido explicito com pessoa marcada/citada.
      if (podeExecutar('boas-vindas') && await tratarBoasVindas(sock, dados, msgOriginal, concluirAmpulheta)) return;

      // Agenda de postagens: dona direto, terceiro espera OK da dona
      // no PV; lista/cancela com desambiguacao numerada.
      if (podeExecutar('agenda') && await tratarAgenda(ctx)) return;

      // Continuar no PV: aceite/recusa de oferta ou pedido direto.
      if (podeExecutar('pv') && await tratarPedidoPV(sock, dados, msgOriginal, pendente, chave, concluirAmpulheta)) return;
    }

    // Pendentes de download/letra so continuam se a mensagem atual
    // responde a eles (escolha/formato/sim) ou e comando/continuacao;
    // pergunta nova/meta/correcao nao sao engolidas pelo pendente.
    if (quadro.pendenteAutorizado &&
        podeExecutar('pendente-download') && await tratarPendentesDownload(ctx)) return;
    pendDl = ctx.pendDl;

    // Continuacao de resposta longa / parar, na mesma regra.
    if (quadro.pendenteAutorizado &&
        podeExecutar('pendente') && await tratarContinuacaoPendente(ctx)) return;

    // Continuacao de disputa so com contexto autorizado pelo quadro.
    try {
      if ((quadro.contextoAutorizado || quadro.ato === 'continuacao' ||
          quadro.ato === 'comando') &&
          podeExecutar('disputa') && await tratarContinuacaoDisputa(sock, dados, msgOriginal, concluirAmpulheta)) return;
    } catch (e) {
      console.error('[memoria] disputa falhou, seguindo fluxo normal:', e.message);
    }

    // Correcao, fora de escopo, permissoes e Luares ambiguo.
    if (await tratarPortasRegras(ctx)) return;
    dados = ctx.dados;

    // Citada de audio entra LIDA, igual foto citada: "poderia falar
    // sobre?", "explica isso" citando um audio transcreve o citado e
    // ele vira o assunto/contexto. Sem isso o pedido caia factual sem
    // assunto e recusava por fonte. Pedidos proprios do audio
    // (transcrever/resumir/traduzir/identificar/letra) seguem nos
    // fluxos deles, sem transcrever duas vezes. Grupo so chega aqui
    // chamado (porta unica acima), PV sempre.
    if (quadro.ato !== 'meta' && quadro.ato !== 'correcao' &&
        dados.temAudioCitado && !String(dados.textoCitado || '').trim() &&
        audioMod && letraMod &&
        !audioMod.analisarPedidoAudio(dados.texto, true) &&
        !(identificarMod && identificarMod.ehPedidoIdentificar(dados.texto)) &&
        !(letraMod.analisarPedidoLetra && letraMod.analisarPedidoLetra(dados.texto)) &&
        !alvoTraduzMusica(dados, msgOriginal)) {
      const alvoCitado = pegarMsgAudioAlvo(msgOriginal);
      const ouvidaCitada = alvoCitado
        ? await baixarETranscreverAudio(sock, alvoCitado, audioMod.LIMITE_SEGUNDOS_AUDIO)
        : { erro: ERRO_OUVIR_AUDIO };
      if (ouvidaCitada.erro || !ouvidaCitada.texto) {
        await responder(sock, dados, ouvidaCitada.erro || ERRO_OUVIR_AUDIO, msgOriginal);
        await concluirAmpulheta();
        return;
      }
      dados.textoCitado = '[audio citado, transcrito] ' + ouvidaCitada.texto;
      dados.audioCitadoTranscrito = true;
    }

    // Contrato unico decidido ANTES de qualquer modulo: intencao
    // explicita atual vence contexto ativo (financeiro/obra/assunto).
    const assuntoAtivoContrato = quadro.contextoAutorizado
      ? (cacheAssunto.pegar(chave) ||
        (pegarUltimaObra(dados) ? { assunto: pegarUltimaObra(dados).titulo || '' } : null))
      : null;
    const janelaContrato = memoriaSegura('janela-contrato',
      () => (curta ? curta.buscarJanela(dados.chatId) : []), [])
      .filter((m) => !dados.messageId || m.messageId !== dados.messageId);
    dados.fioPV = quadro.contextoAutorizado ? pegarFioPV(dados) : null;
    const contratoAtual = contratoMod.classificarContrato(dados.texto, {
      quadro,
      assuntoAtivo: assuntoAtivoContrato,
      ultimaObra: quadro.contextoAutorizado ? pegarUltimaObra(dados) : null,
      musicaAtiva: quadro.contextoAutorizado ? pegarMusicaIdentificada(dados) : null,
      textoCitado: dados.textoCitado,
      respondeuBot: Boolean(dados.respondeuBot),
      nomeAutorCitado: dados.nomeAutorCitado || '',
      janela: janelaContrato,
      fioPV: dados.fioPV,
      encaminhada: Boolean(dados.encaminhada),
      audioCitadoTranscrito: Boolean(dados.audioCitadoTranscrito),
      ehGrupo: Boolean(dados.ehGrupo)
    });
    dados.contrato = contratoAtual;
    dados.pista = contratoAtual.pista;
    const explicitoForaModulo = contratoAtual.explicito &&
      ['matematica', 'codigo', 'conceito', 'leve', 'generico', 'memoria', 'continuacao'].includes(contratoAtual.tipo);
    ctx.contratoAtual = contratoAtual;
    ctx.explicitoForaModulo = explicitoForaModulo;

    // Financeiro + datas/fontes citadas.
    if (podeExecutar('financeiro') && await tratarFinanceiro(ctx)) return;
    const classificacaoFinanceira = ctx.classificacaoFinanceira;
    const consultaFinanceira = ctx.consultaFinanceira;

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
        contratoMod.instrucaoContrato(contratoAtual) + intencao.instrucaoQuadro(quadro) +
        (dados.notaLuares ? '\n' + dados.notaLuares : '') +
        (dados.notaAutoridade ? '\n' + dados.notaAutoridade : '') +
        (contratoAtual.motivo === 'identidade-propria'
          ? '\n' + identidade.notaContextoIdentidade() : '')
      : REGRA_PRECISAO_TERMOS + ((contextoLinguagem && contextoLinguagem.instrucao)
        ? '\n[Diretriz de linguagem]: ' + contextoLinguagem.instrucao
        : '') + contratoMod.instrucaoContrato(contratoAtual) + intencao.instrucaoQuadro(quadro) +
        (dados.notaLuares ? '\n' + dados.notaLuares : '') +
        (dados.notaAutoridade ? '\n' + dados.notaAutoridade : '') +
        '\n' + identidade.notaContextoIdentidade();

    let textoResposta = ''; // Resposta final a ser enviada

    // Audio citado/legenda: transcrever, resumir, traduzir; e
    // continuacao da musica identificada (letra/baixar/traduzir ela).
    try {
      if (podeExecutar('audio') && (!explicitoForaModulo || alvoTraduzMusica(dados, msgOriginal)) && await tratarPedidoAudio(sock, dados, msgOriginal, chave, instrucaoLinguagem, concluirAmpulheta)) return;
    } catch (e) {
      if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-audio', e, { chatId: dados.chatId, fatal: true });
      await responder(sock, dados, ERRO_OUVIR_AUDIO, msgOriginal);
      await concluirAmpulheta();
      return;
    }

    if (podeExecutar('identificar-musica') && await tratarIdentificarMusica(ctx)) return;

    if (podeExecutar('letra') && await tratarLetraPorNome(ctx)) return;

    // Resumo de video antes do download: "resume esse video" ouve e
    // conta, nao baixa e manda o arquivo de volta.
    if (podeExecutar('resumo-video') && await tratarResumoVideo(ctx)) return;

    if (podeExecutar('download') && await tratarDownload(ctx)) return;

    // Gerar imagem (Cloudflare FLUX): grupo so chamado, PV normal.
    if (podeExecutar('imagem') && await tratarImagem(ctx)) return;

    // Aba MENU de funcoes: pronta deterministica, zero token.
    // Grupo so chega aqui chamado (porta unica); PV normal.
    if (podeExecutar('menu') && ehPedidoMenu(textoUtil.semNomeBot(textoUtil.normalizar(dados.texto), ''))) {
      await enviarTextoUnico(sock, dados.chatId, MENU_FUNCOES, msgOriginal, dados);
      salvarTrocaCurta(dados, '[menu de funcoes]');
      await concluirAmpulheta();
      return;
    }

    // Leitura em audio (clube do livro) e resposta curta falada.
    // "Manda em audio: <pergunta>" segue pra conversa normal com a
    // pergunta limpa e a saida sai falada no finalizar.
    const pedidoLeitura = analisarPedidoLeitura(dados.texto);
    if (pedidoLeitura && pedidoLeitura.acao === 'audio-curto' &&
        pedidoLeitura.pergunta && !dados.textoCitado) {
      dados.textoOriginalAudio = dados.texto;
      dados.texto = pedidoLeitura.pergunta;
      dados.responderEmAudio = true;
      ctx.dados = dados;
    } else if (podeExecutar('leitura') && await tratarLeitura(ctx)) return;

    // Documento sozinho no PV: pergunta a acao pronta, zero token,
    // sem modelo inventando saudacao (print Lu 2026-12-25). A
    // resposta seguinte usa o documento recente/citado.
    if (!dados.ehGrupo && dados.temDocumento && !String(dados.texto || '').trim()) {
      await responder(sock, dados,
        'Recebi o documento. 📚 O que tu quer: que eu leia o capítulo 1 em áudio, resuma, ou analise comigo? ' +
        'Responde "lê o capítulo 1", "resume" ou "analisa comigo".', msgOriginal);
      salvarTrocaCurta(dados, '[documento recebido, aguardando acao]');
      await concluirAmpulheta();
      return;
    }

    // Conversa principal: foto, verificar link, resumo, obra, memoria,
    // leve/conceito/codigo e factual com base.
    ctx.instrucaoLinguagem = instrucaoLinguagem;
    ctx.contextoLinguagem = contextoLinguagem;
    if (podeExecutar('conversa')) await tratarConversaPrincipal(ctx);
    textoResposta = ctx.textoResposta;
    contextoInvariantes = ctx.contextoInvariantes;
    dados = ctx.dados;

    await finalizarResposta(ctx);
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
    if (temConfirmacaoLeituraPendente(dados)) return { tipo: 'leitura-audio', recusado: false };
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
      mencionouDona: dados.mencionouDona,
      nomeRemetente: dados.nomeRemetente,
      ehGrupo: dados.ehGrupo
    });
    if (avaliacao.tipo === 'apresentacao') return { tipo: 'apresentacao', recusado: false };
    if (avaliacao.barrar) return { tipo: 'burla barrada', recusado: true };

    if (temPossivelComandoVozPara(dados)) return { tipo: 'comando voz', recusado: false };
    if (boasVindas.ehPedidoBoasVindas(texto, dados)) return { tipo: 'boas-vindas', recusado: false };
    if (analisarPedidoAgenda(texto) || analisarPedidoPostagemImediata(texto) || ehIntencaoAgenda(texto) || ehPedidoListaAgendas(texto) || analisarPedidoCancelar(texto)) return { tipo: 'agenda', recusado: false };
    if (ehPedidoApresentacao(textoUtil.semNomeBot(textoUtil.normalizar(texto), ''))) {
      return { tipo: 'apresentacao', recusado: false };
    }
    if (ehPedidoMenu(textoUtil.semNomeBot(textoUtil.normalizar(texto), ''))) {
      return { tipo: 'menu', recusado: false };
    }
    if (analisarPedidoImagem(textoUtil.semNomeBot(textoUtil.normalizar(texto), ''))) {
      return { tipo: 'imagem', recusado: false };
    }
    if (analisarPedidoLeitura(texto)) return { tipo: 'leitura-audio', recusado: false };
    if ((!dados.ehGrupo && dados.temVideo && !texto.trim()) || // video sozinho: pergunta a acao
        (!dados.ehGrupo && resumoVideoMod.linkDeVideo(texto, '', (t) => require('../servicos/busca-midia').extrairLink(t)) && !texto.replace(/https?:\/\/\S+/g, '').trim()) ||
        resumoVideoMod.analisarPedidoResumoVideo(texto, {
      temVideo: Boolean(dados.temVideo || dados.temVideoCitada || pegarVideoRecente(dados)),
      temLinkVideo: Boolean(resumoVideoMod.linkDeVideo(texto, dados.textoCitado,
        (t) => require('../servicos/busca-midia').extrairLink(t)))
    })) return { tipo: 'resumo de video', recusado: false };
    if (audioMod && letraMod) {
      const infoLog = pegarMusicaIdentificada(dados);
      if (infoLog && audioMod.analisarContinuacaoMusica(texto)) {
        const cont = audioMod.analisarContinuacaoMusica(texto);
        return { tipo: cont.acao === 'baixar' ? 'musica' : 'letra', recusado: false };
      }
      if (letraMod && typeof letraMod.analisarPedidoLetra === 'function' &&
          letraMod.analisarPedidoLetra(texto)) {
        return { tipo: 'letra', recusado: false };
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
        return { tipo: 'resumo de documento', recusado: false };
      }
      const alvoResumoLog = texto + ' ' + String(dados.textoCitado || '');
      if (/\.(pdf|epub)(\?|#|\s|$)/i.test(alvoResumoLog)) return { tipo: 'resumo de link (documento)', recusado: false };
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
  registrarAudioRecente(dados, msgOriginal); // Janela: letra dessa musica depois
  registrarVideoRecente(dados, msgOriginal); // Janela: resume esse video depois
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

module.exports = { orquestrar, iniciarAgenda, registrarGrupoConhecido, temConfirmacaoLeituraPendente, classificarTipoChamada, tratarBoasVindas, registrarDocumentoRecente, pegarDocumentoRecente, enviarMidiasBaixadas, temOfertaPVPara, temEsclarecimentoFinanceiroPara, temPendenteDownloadPara, temPossivelComandoVozPara, registrarAudioRecente, registrarVideoRecente, pegarVideoRecente, ehAudioMusicaSemPedido, registrarMusicaIdentificada, pegarMusicaIdentificada, ehPedidoResumoEstudo, resolverAlvoResumo, ehPedidoVerificarLink, ehTentaDeNovoResumo, pegarMsgAudioAlvo, REGRA_PRECISAO_TERMOS, aplicarEmojiReserva, registrarUltimaObra, pegarUltimaObra, ehPerguntaDatasFontes, extrairDatasFontesDaCitada, registrarConsultaFinanceira, montarContextoMemoria, pacotePV, contextoAssuntoPV, pegarFioPV, registrarFioPV, extrairAssuntoPacote, pistas, intencao, cacheAssunto, contrato: contratoMod, gerarComCompletude, assuntos: assuntosMod, baseOficialPara, prepararBaseFactual };
