// core/fluxos/obra.js
// Obra: ultima obra, datas/fontes citadas e sinopse com base.

function criarFluxoObra(deps) {
  const { obraMod, llm, textoUtil, financeiro, chavePendente, EXPIRACAO_DOWNLOAD_MS, prepararBaseFactual, montarContextoMemoria, curta, memoriaSegura } = deps;
  const ultimasConsultasFinanceiras = new Map(); // Fonte/data da ultima consulta por chat+remetente (RAM, 5h)
  return { registrarUltimaObra, pegarUltimaObra, limparUltimaObra, registrarConsultaFinanceira, ehPerguntaDatasFontes, extrairDatasFontesDaCitada, responderDatasFontesCitada, responderMetaCitada, responderSinopseObra, ehPedidoPesquisaDeNovo, recuperarPerguntaOriginal, perguntaOriginalDaJanela };

function registrarUltimaObra(dados, obra) {
  if (dados) obraMod.registrarUltimaObra(chavePendente(dados), obra);
}
function pegarUltimaObra(dados) {
  return dados ? obraMod.pegarUltimaObra(chavePendente(dados)) : null;
}
function limparUltimaObra(dados) {
  if (dados && obraMod.limparUltimaObra) obraMod.limparUltimaObra(chavePendente(dados));
}

function registrarConsultaFinanceira(dados, consulta) {
  if (!dados || !consulta || !financeiro) return;
  try {
    ultimasConsultasFinanceiras.set(chavePendente(dados), {
      criadoEm: Date.now(),
      linhas: financeiro.formatarResposta(consulta),
      fontes: (consulta.resultados || []).map((r) => ({
        nome: r.nome || r.simbolo || '', fonte: r.fonte || '',
        carimbo: r.carimbo ? new Date(r.carimbo).toISOString() : ''
      }))
    });
  } catch { /* guardar fonte/data nunca quebra a resposta */ }
}


// "Pesquisa ae" citando a recusa dele: nao e pergunta sobre data/fonte
// da citada, e ordem de pesquisar de novo a pergunta original, que
// esta na janela (pergunta da pessoa antes da recusa do bot) ou na
// citada anterior guardada na janela.
function ehPedidoPesquisaDeNovo(dados) {
  if (!dados) return false;
  const t = textoUtil.semNomeBot(textoUtil.normalizar(dados.texto), '');
  if (!/^(pesquisa|pesquisar|procura|procurar|confere|conferir|busca|buscar)( ae| ai| isso| de novo| denovo| por favor| pfv)?$/.test(t)) return false;
  const citado = textoUtil.normalizar(dados.textoCitado || '');
  return /nao confirmei|nao consegui confirmar|sem base|nao vou inventar/.test(citado);
}

function recuperarPerguntaOriginal(dados, janela) {
  const itens = (Array.isArray(janela) ? janela : [])
    .filter((m) => m && (!dados.messageId || m.messageId !== dados.messageId));
  // Citada anterior: a recusa citada veio respondendo uma pergunta
  // guardada como textoCitado de algum item da janela.
  for (let i = itens.length - 1; i >= 0; i--) {
    const m = itens[i];
    if (m.quem === 'bot' && /nao confirmei|nao consegui confirmar/.test(textoUtil.normalizar(m.texto || ''))) {
      for (let j = i - 1; j >= 0; j--) {
        const antes = itens[j];
        if (antes.quem !== 'bot' && String(antes.texto || '').trim() &&
            !/^(pesquisa|procura|confere|busca)\b/.test(textoUtil.normalizar(antes.texto))) {
          return String(antes.texto).trim();
        }
        if (antes.textoCitado && String(antes.textoCitado).trim() &&
            !/nao confirmei/.test(textoUtil.normalizar(antes.textoCitado))) {
          return String(antes.textoCitado).trim();
        }
      }
    }
  }
  for (let i = itens.length - 1; i >= 0; i--) {
    const m = itens[i];
    if (m.quem !== 'bot' && /\?/.test(String(m.texto || ''))) return String(m.texto).trim();
  }
  return '';
}

function perguntaOriginalDaJanela(dados) {
  const janela = memoriaSegura
    ? memoriaSegura('janela-pesquisa-de-novo', () => (curta ? curta.buscarJanela(dados.chatId) : []), [])
    : (curta ? curta.buscarJanela(dados.chatId) : []);
  return recuperarPerguntaOriginal(dados, janela);
}

// "Quais sao as datas dessas pesquisas/fontes?" citando a resposta dele:
// resolve pela citada + ultima consulta guardada, sem pedir titulo.
function ehPerguntaDatasFontes(dados) {
  if (!dados || !String(dados.textoCitado || '').trim()) return false;
  if (ehPedidoPesquisaDeNovo(dados)) return false;
  const t = textoUtil.semNomeBot(textoUtil.normalizar(dados.texto), '');
  // Pergunta nova com titulo/fato explicito nao e meta sobre a citada:
  // "quando foi publicada Harry Potter?" citando Duna pesquisa Harry.
  if (obraMod.ehPerguntaObraDireta && obraMod.ehPerguntaObraDireta(dados.texto)) return false;
  const meta = /\b(datas?|fontes?)\b[^?]*\b(dessa|desta|da|de|do)\b[^?]*\b(pesquisa|pesquisas|resposta|mensagem|citada|consulta)\b/.test(t) ||
    /^(quais|qual|que)\b[^?]*\b(datas?|fontes?)\b/.test(t) ||
    /\bquando\b[^?]*\b(consultou|pesquisou|atualizou)\b/.test(t) ||
    /\bde onde\b[^?]*\b(veio|tirou|pesquisou)\b/.test(t);
  return meta && t.split(' ').filter(Boolean).length <= 12;
}

function extrairDatasFontesDaCitada(textoCitado) {
  const texto = String(textoCitado || '');
  const datas = [...new Set([
    ...(texto.match(/\b\d{1,2}\/\d{1,2}\/\d{2,4}(?:\s*(?:as|às)\s*\d{1,2}h\d{2})?/gi) || []),
    ...(texto.match(/\b(?:hoje|ontem)\s*(?:as|às)\s*\d{1,2}h\d{2}/gi) || []),
    ...(texto.match(/\b\d{1,2}\s+de\s+(?:janeiro|fevereiro|marco|março|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)(?:\s+de\s+\d{4})?/gi) || [])
  ])];
  const fontes = ['AwesomeAPI', 'Banco Central', 'BCB', 'PTAX', 'brapi', 'Twelve Data', 'CoinGecko', 'TVMaze', 'AniList', 'TMDB', 'Open Library', 'Google Books', 'Wikipedia']
    .filter((f) => texto.toLowerCase().includes(f.toLowerCase()));
  return { datas, fontes };
}

async function responderDatasFontesCitada(dados) {
  const guardada = ultimasConsultasFinanceiras.get(chavePendente(dados));
  if (guardada && Date.now() - guardada.criadoEm <= EXPIRACAO_DOWNLOAD_MS && guardada.linhas) {
    return '💰 As datas e fontes daquela resposta são as da consulta que eu fiz:\n' +
      guardada.linhas.replace(/^💰\s*/, '').replace(/\s*📈$/, '') + ' 📈';
  }
  const { datas, fontes } = extrairDatasFontesDaCitada(dados.textoCitado);
  if (datas.length || fontes.length) {
    return '💰 Na mensagem citada, ' +
      (fontes.length ? 'a fonte é ' + fontes.join(', ') + ' e ' : '') +
      (datas.length ? 'a data que aparece é ' + datas.join('; ') + '.' : 'não aparece data/hora do dado.') +
      ' 📈';
  }
  // Citada sem data/fonte e sem consulta guardada (ex.: restart): consulta
  // agora o assunto da citada e diz a data nova, sem pedir titulo.
  if (financeiro) {
    const classe = financeiro.classificar(dados.textoCitado, { contextoRecente: dados.texto });
    if (classe.financeiro && classe.ativos.length) {
      const consulta = await financeiro.consultar(classe);
      registrarConsultaFinanceira(dados, consulta);
      return '💰 Naquela mensagem citada não veio data nem fonte, então consultei de novo agora:\n' +
        financeiro.formatarResposta(consulta).replace(/^💰\s*/, '').replace(/\s*📈$/, '') + ' 📈';
    }
  }
  return '💰 Na mensagem citada não veio data nem fonte da pesquisa, então não vou inventar uma. ' +
    'Se quiser, consulto o assunto dela de novo agora e te passo com fonte e data/hora. 📈';
}

// Meta sobre a resposta citada (fontes/datas da pesquisa): responde
// pela proveniencia da citada/consulta guardada, sem nova busca e
// sem herdar entidade da citada como pergunta nova.
async function responderMetaCitada(dados) {
  const citada = String(dados.textoCitado || '');
  const ehFinanceira = /AwesomeAPI|Banco Central|PTAX|brapi|Twelve Data|CoinGecko|dólar|dolar|💰/i.test(citada);
  if (ehFinanceira) return responderDatasFontesCitada(dados);
  const { datas, fontes } = extrairDatasFontesDaCitada(citada);
  if (fontes.length || datas.length) {
    return 'Na mensagem citada, ' +
      (fontes.length ? 'a fonte é ' + fontes.join(', ') : 'não aparece a fonte') +
      (datas.length ? ' e a data que aparece é ' + datas.join('; ') + '.' : '; não aparece data/hora da consulta.') +
      ' 🙄';
  }
  return 'Na mensagem citada não veio fonte nem data da pesquisa, então não vou inventar uma. 🙄';
}

// Sinopse com base: busca factual antes de responder; sem base, honesto.
async function responderSinopseObra({ dados, texto, descricaoFoto, tituloContexto, tipoContexto, baseGuardada, continuacao, instrucaoLinguagem, quadro = null }) {
  const quadroObra = quadro || dados.quadro || null;
  const { titulo, tipo, consulta } = obraMod.montarConsultaObra({
    texto,
    descricaoFoto,
    textoCitado: dados.textoCitado,
    tituloContexto: quadroObra && !quadroObra.contextoAutorizado ? '' : tituloContexto,
    tipoContexto: quadroObra && !quadroObra.contextoAutorizado ? '' : tipoContexto,
    quadro: quadroObra
  });
  if (!consulta) {
    return { textoResposta: obraMod.respostaSemBaseObra('', tipo), contextoInvariantes: { semBase: false, contradicoes: [], linksPermitidos: [], obra: true } };
  }
  // Cascata de entretenimento: principal do tipo pedido, depois as outras
  // fontes sucessivamente; so sem resultado compativel em nenhuma cai na
  // busca factual anti-invencao (Wikipedia na cadeia).
  let baseFactual = await obraMod.buscarObra({
    titulo, tipo,
    contexto: [descricaoFoto,
      quadroObra && !quadroObra.contextoAutorizado ? '' : dados.textoCitado,
      texto].filter(Boolean).join('\n')
  });
  if (!obraMod.temBaseObra(baseFactual)) {
    // Fallback generico so com trecho da obra do titulo exato: busca que
    // devolve outra obra nao vira sinopse (HAPPY! nao vira Off Campus).
    let generica = await prepararBaseFactual(consulta);
    baseFactual = obraMod.filtrarBaseFactualPorTitulo(generica, titulo);
    if (!obraMod.temBaseObra(baseFactual)) {
      // Consulta reformulada antes de recusar: titulo + fato pedido
      // (livro: ano de publicacao/autor; Wikipedia entra na cadeia
      // da busca factual como ultimo degrau).
      const reformulada = tipo === 'livro'
        ? `${titulo} livro ano de publicacao autor wikipedia`
        : `${titulo} ${tipo} ano lancamento wikipedia`;
      generica = await prepararBaseFactual(reformulada);
      baseFactual = obraMod.filtrarBaseFactualPorTitulo(generica, titulo);
    }
    baseFactual = baseFactual ||
      { blocoRefinado: '', semBase: true, contradicoes: [], linksPermitidos: [] };
    console.log(`[entretenimento] fonte=busca-factual tipoPedido=${tipo} resultado=${obraMod.temBaseObra(baseFactual) ? 'achou' : 'nao-achou'}`);
  }
  // Fonte caiu agora mas a base completa da mesma obra esta guardada:
  // usa ela, nunca a cabeca do modelo.
  if (!obraMod.temBaseObra(baseFactual) && obraMod.temBaseObra(baseGuardada) &&
      obraMod.tituloExato(titulo, baseGuardada)) {
    baseFactual = baseGuardada;
  }
  if (!obraMod.temBaseObra(baseFactual)) {
    return { textoResposta: obraMod.respostaSemBaseObra(titulo, tipo), contextoInvariantes: { semBase: false, contradicoes: [], linksPermitidos: baseFactual.linksPermitidos || [], obra: true } };
  }
  const tipoEncontrado = baseFactual.tipoEncontrado || tipo;
  // Base completa guardada por chat+remetente pra continuacao.
  registrarUltimaObra(dados, {
    ...baseFactual, titulo: baseFactual.titulo || titulo, tipo: tipoEncontrado, consulta
  });
  // Fato direto (elenco/anos/temporadas/nota/plataforma) sai da base,
  // deterministicamente, sem LLM completar.
  const fato = obraMod.respostaFatoObra(texto, baseFactual, quadroObra);
  if (fato) {
    return {
      textoResposta: fato,
      contextoInvariantes: {
        semBase: false, contradicoes: baseFactual.contradicoes,
        linksPermitidos: baseFactual.linksPermitidos, obra: true,
        base: baseFactual.blocoRefinado || '', evidencia: baseFactual.evidencia || null,
        baseObra: baseFactual
      }
    };
  }
  const contextoFotoFala = obraMod.montarContextoFotoFala({
    descricaoFoto,
    texto,
    // Citada-fundo (entidade atual nova) nao entra no prompt da obra.
    textoCitado: quadroObra && !quadroObra.contextoAutorizado ? '' : dados.textoCitado,
    contextoConversa: montarContextoMemoria(dados, { tipo: 'factual' }).contexto
  });
  const prompt = obraMod.montarPromptObra({
    texto, titulo, descricaoFoto, contextoFotoFala, baseFactual, continuacao,
    tipoPedido: tipo, tipoEncontrado
  }) + instrucaoLinguagem;
  // 🎬...🍿 deterministico aqui, sem depender do LLM/pos-ajuste.
  const textoResposta = obraMod.aplicarEmojiObra(
    await llm.responder(prompt, '', { maxTokens: 900 })); // citada ja no contextoFotoFala; teto sinopse
  return {
    textoResposta,
    contextoInvariantes: {
      semBase: false,
      contradicoes: baseFactual.contradicoes,
      linksPermitidos: baseFactual.linksPermitidos,
      obra: true,
      base: baseFactual.blocoRefinado || '',
      evidencia: baseFactual.evidencia || null,
      baseObra: baseFactual
    }
  };
}
}

module.exports = { criarFluxoObra };
