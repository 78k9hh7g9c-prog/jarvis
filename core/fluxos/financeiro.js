// core/fluxos/financeiro.js
// Financeiro no fluxo: classificacao, esclarecimento, escopo, cotacao e datas citadas.

function criarFluxoFinanceiro(deps) {
  const { financeiro, pendentesFinanceiro, definirPendente, apagarPendente, pendenteExpirou, textoUtil, memoriaSegura, curta, pvMod, salvarTrocaCurta, responder, registrarConsultaFinanceira, ehPerguntaDatasFontes, responderDatasFontesCitada } = deps;
  return { tratarFinanceiro };

async function tratarFinanceiro(ctx) {
  let { sock, dados, msgOriginal, chave, explicitoForaModulo, classificacaoFinanceira, consultaFinanceira, concluirAmpulheta } = ctx;
    // Financeiro hibrido: keyword levanta candidato, intencao pelo contexto
    // da frase + janela das 10 decide chamar API; numero vem da fonte.
    // Conta/codigo/conceito explicito NUNCA cai aqui (sequestro do DIA).
    const pendFinPrevio = pendentesFinanceiro.get(chave);
    const respostaEsclarecimento = pendFinPrevio && !pendenteExpirou(pendFinPrevio) &&
      /^(sim|nao|isso|esse|essa|pode|confirmo|nunca|errado)$/.test(
        textoUtil.semNomeBot(textoUtil.normalizar(dados.texto), '').trim());
    if (financeiro && !dados.temFoto && !dados.temAudio &&
        (!explicitoForaModulo || respostaEsclarecimento)) {
      try {
        const janelaFin = memoriaSegura('janela-financeiro', () => (curta ? curta.buscarJanela(dados.chatId) : []), [])
          .filter((m) => !dados.messageId || m.messageId !== dados.messageId);
        classificacaoFinanceira = financeiro.classificar(dados.texto, {
          contextoRecente: dados.quadro && !dados.quadro.contextoAutorizado
            ? ''
            : [dados.textoCitado || '', ...janelaFin.map((m) => m.texto)].join(' ')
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
      const respostaCurta = textoUtil.semNomeBot(textoUtil.normalizar(dados.texto), '').trim();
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
        return true; 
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
      return true; 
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
      return true; 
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
        return true; 
      }
    }

    if ((!dados.quadro || dados.quadro.ato === 'meta') && ehPerguntaDatasFontes(dados)) {
      const textoDatas = await responderDatasFontesCitada(dados);
      salvarTrocaCurta(dados, textoDatas);
      await responder(sock, dados, textoDatas, msgOriginal);
      await concluirAmpulheta();
      return true; 
    }
  ctx.classificacaoFinanceira = classificacaoFinanceira; ctx.consultaFinanceira = consultaFinanceira;
  return false;
}
}

module.exports = { criarFluxoFinanceiro };
