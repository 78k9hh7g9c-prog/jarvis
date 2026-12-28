// core/fluxos/disputa.js
// Disputa/acusacao: evidencia, candidato a fato, continuacao e conferencia.

function criarFluxoDisputa(deps) {
  const { textoUtil, fatos, temas, curta, financeiro, prepararBaseFactual, memoriaSegura, sincronizarTemas, avisarDonaPV, salvarTrocaCurta, responder, pvMod, identidade } = deps;
  return { montarEvidencia, extrairCandidatoFato, temaSugeridoPara, tratarContinuacaoDisputa, tratarAcusacao };

// Evidencia a partir da base factual ja preparada: pesquisa confirma quando
// os trechos refinados batem com a afirmacao, sem contradicao entre fontes;
// logica confirma quando, alem disso, ha justificativa ou confirmacao direta.
function montarEvidencia(afirmacao, textoOriginal, baseFactual) {
  const trechos = (baseFactual && baseFactual.trechos) || [];
  const fontes = ((baseFactual && baseFactual.linksPermitidos) || []).filter(Boolean);
  const termos = textoUtil.palavrasChave(afirmacao).length;
  // Polaridade importa: fonte afirmando o contrario nao confirma a afirmacao
  // so porque as palavras batem ("defendia" x "nao defendia").
  const afirmacaoNegada = (' ' + textoUtil.normalizar(afirmacao) + ' ').includes(' nao ');
  let maiorOverlap = 0;
  for (const t of trechos) {
    const trechoNegado = (' ' + textoUtil.normalizar((t.titulo || '') + ' ' + (t.trecho || '')) + ' ').includes(' nao ');
    if (trechoNegado !== afirmacaoNegada) continue;
    const overlap = textoUtil.contarPalavrasComuns(afirmacao, (t.titulo || '') + ' ' + (t.trecho || ''));
    if (overlap > maiorOverlap) maiorOverlap = overlap;
  }
  const semContradicao = !baseFactual || !(baseFactual.contradicoes || []).length;
  const pesquisaConfirma = fontes.length > 0 && trechos.length > 0 && semContradicao &&
    maiorOverlap >= 2 && maiorOverlap >= Math.ceil(termos * 0.35);
  const logicaConfirma = pesquisaConfirma &&
    (textoUtil.temJustificativa(textoOriginal) || maiorOverlap >= 3 ||
      ((baseFactual && baseFactual.fatosRefinados) || []).length > 0);
  return {
    pesquisaConfirma,
    logicaConfirma,
    fontes,
    resumo: trechos.map((t) => t.titulo).filter(Boolean).join('; ').slice(0, 500)
  };
}

// Candidato a fato, conservador: so correcao explicita, opiniao justificada
// ou afirmacao de estudo. Conversa comum e pergunta nunca viram fato.
// ehDona (ja verificado por numero/LID) viaja no candidato: quem salva
// (memoria/fatos.js) exige evidencia forte de terceiro, dona nao.
function extrairCandidatoFato(dados) {
  const bruto = String(dados.texto || '').trim();
  const interpretacao = dados.interpretacaoLuares;
  if (interpretacao && interpretacao.temOcorrencia && interpretacao.tipo !== 'dona' &&
      /\b(luares|lua|luar|lu)\b/i.test(bruto)) {
    return null; // Lua ou ambiguo: nao salva fato, nao abre disputa, nao avisa a dona
  }
  if (!bruto || bruto.length < 25) return null;
  if (/https?:\/\//i.test(bruto)) return null; // Link tem fluxo proprio
  const semChamada = textoUtil.semVocativoInicial(bruto).trim();
  const t = textoUtil.normalizar(semChamada);
  const ehPergunta = semChamada.includes('?') && /^(o que|como|qual|onde|quando|quem|por que)\b/.test(t);

  const ehCorrecaoExplicita = /(na verdade|corrigindo|isso esta errado|isso ta errado|esta errado|ta errado)/.test(t);
  if (ehCorrecaoExplicita && !ehPergunta) {
    const afirmacao = semChamada
      .replace(/^(na verdade|corrigindo)[,:\s]+/i, '')
      .replace(/\b(isso esta errado|isso ta errado|esta errado|ta errado)\b[,:\s]*/i, '')
      .trim();
    if (afirmacao.length >= 20) return { texto: afirmacao, motivo: 'correcao', ehDona: dados.ehDona === true };
    return null;
  }
  if (ehPergunta) return null;

  if (textoUtil.eOpiniao(semChamada)) {
    if (!textoUtil.temJustificativa(semChamada)) return null; // Opiniao solta: nem candidato
    const afirmacao = semChamada
      .replace(/^(eu acho que|eu acho|na minha opiniao|pra mim)[,:\s]+/i, '')
      .trim();
    if (afirmacao.length >= 20) return { texto: afirmacao, motivo: 'opiniao_justificada', ehDona: dados.ehDona === true };
    return null;
  }

  if (textoUtil.temSinalEstudo(semChamada) && /\b(e|foi|era|defendia|defende|significa|representa)\b/.test(t)) {
    return { texto: semChamada, motivo: 'afirmacao_estudo', ehDona: dados.ehDona === true };
  }
  return null;
}

function temaSugeridoPara(chatId, texto) {
  if (!temas) return '';
  const existentes = memoriaSegura('temas-listar', () => temas.buscarTemas(chatId), {});
  const t = textoUtil.normalizar(texto);
  for (const nome of Object.keys(existentes || {})) {
    if (nome && nome !== 'geral' && t.includes(nome)) return nome;
  }
  return '';
}
// Continuidade de disputa vem antes do fluxo normal: uma pergunta so no
// grupo, resolucao avisa a dona no PV. Retorna true se tratou a mensagem.
async function tratarContinuacaoDisputa(sock, dados, msgOriginal, concluirAmpulheta) {
  if (!fatos) return false;
  const disputa = memoriaSegura('fatos-disputa-ativa', () => fatos.buscarDisputaAtiva(dados.chatId), null);
  if (!disputa) return false;
  const decisao = memoriaSegura('fatos-e-continuacao', () => fatos.eContinuacaoDaDisputa(dados, disputa), null);
  if (!decisao || !decisao.eContinuacao) return false; // Pergunta nova: disputa fica pendente

  const baseFactual = await prepararBaseFactual(disputa.novo + ' ' + dados.texto);
  // Disputa sobre preco: dado financeiro com timestamp entra como evidencia
  // do momento (preco nao vira fato permanente).
  if (financeiro) {
    try {
      const janelaDisputa = memoriaSegura('janela-disputa-financeiro', () => (curta ? curta.buscarJanela(dados.chatId) : []), []);
      const classFin = financeiro.classificar(disputa.novo + ' ' + dados.texto, {
        contextoRecente: janelaDisputa.map((m) => m.texto).join(' ')
      });
      if (classFin.financeiro && !classFin.escopoCompraVenda && classFin.ativos.length) {
        const consultaFin = await financeiro.consultar(classFin);
        if (consultaFin.resultados.length) {
          baseFactual.trechos = [...(baseFactual.trechos || []), {
            titulo: 'Dado financeiro com data/hora',
            trecho: financeiro.montarEvidencia(consultaFin),
            link: ''
          }];
        }
      }
    } catch (e) {
      console.error('[financeiro] evidencia de disputa falhou:', e.message);
    }
  }
  const evidencia = montarEvidencia(disputa.novo, dados.texto, baseFactual);
  const resultado = memoriaSegura('fatos-continuar-disputa', () => fatos.continuarDisputaPorMensagem(
    dados.chatId, dados,
    { evidencia, ehDona: dados.ehDona === true, quemFalou: dados.nomeRemetente || 'participante', temaSugerido: temaSugeridoPara(dados.chatId, disputa.novo) }
  ), null);
  if (!resultado || !resultado.eContinuacao) return false;

  let textoResposta = '';
  if (resultado.resolvido) {
    sincronizarTemas(dados.chatId);
    await avisarDonaPV(sock, resultado.avisoParaDona);
    textoResposta = 'Fechou. Fica assim: ' + resultado.novo;
  } else if (resultado.parou) {
    textoResposta = resultado.pergunta || 'Beleza, deixo quieto.';
  } else if (resultado.pergunta) {
    textoResposta = resultado.pergunta;
  }
  if (!textoResposta) return false;
  salvarTrocaCurta(dados, textoResposta);
  await responder(sock, dados, textoResposta, msgOriginal);
  await concluirAmpulheta();
  return true;
}

// "Voce mentiu/errou" citando fala dele: conferencia, nao defesa
// automatica. Identidade confere contra a verdade do codigo; fato do
// mundo confere com pesquisa + logica (mesma evidencia da disputa).
// Com a fala citada na frente, "nao lembro" e proibido.
async function tratarAcusacao(sock, dados, msgOriginal, concluirAmpulheta) {
  if (!identidade.detectarAcusacao(dados.texto)) return false;
  const citado = String(dados.textoCitado || '').trim();
  const dirigida = dados.respondeuBot || citado ||
    new RegExp('\\b(' + textoUtil.NOME_BOT_COM_DIGITOS + '|voce|vc|tu)\\b').test(textoUtil.normalizar(dados.texto));
  if (!dirigida) return false;

  let textoResposta = '';
  if (!citado) {
    textoResposta = 'Qual fala minha? Cita ela aí que eu confiro na hora, sem chute.' + pvMod.DEBOCHE;
  } else if (identidade.afirmacaoFalsaIdentidade(citado)) {
    textoResposta = identidade.correcaoIdentidade(citado);
  } else if (identidade.afirmacaoSobreIdentidade(citado)) {
    textoResposta = 'Nessa eu não menti: ' + identidade.respostaIdentidade();
  } else {
    const baseFactual = await prepararBaseFactual(citado);
    const evidencia = montarEvidencia(citado, citado, baseFactual);
    const trechos = baseFactual.trechos || [];
    const citadoNegado = (' ' + textoUtil.normalizar(citado) + ' ').includes(' nao ');
    const trechoContrario = trechos.find((t) => {
      const textoTrecho = (t.titulo || '') + ' ' + (t.trecho || '');
      if (textoUtil.contarPalavrasComuns(citado, textoTrecho) < 2) return false;
      const trechoNorm = ' ' + textoUtil.normalizar(textoTrecho) + ' ';
      const citadoNorm = ' ' + textoUtil.normalizar(citado) + ' ';
      // Negacao colada na palavra-chave ("nao e plana" x "e plana")
      // refuta mesmo se outra negacao da frase igualar a polaridade geral.
      const negacaoColada = textoUtil.palavrasChave(citado).some((palavra) =>
        (trechoNorm.includes(' nao e ' + palavra + ' ') || trechoNorm.includes(' nao foi ' + palavra + ' ')) &&
        !citadoNorm.includes(' nao e ' + palavra + ' ') && !citadoNorm.includes(' nao foi ' + palavra + ' '));
      if (negacaoColada) return true;
      const trechoNegado = trechoNorm.includes(' nao ');
      return trechoNegado !== citadoNegado;
    });
    if (evidencia.pesquisaConfirma && !trechoContrario) {
      const fonte = trechos[0] ? (trechos[0].titulo || '') : '';
      textoResposta = 'Conferi a fala citada e sustento: ' + citado.slice(0, 300) +
        (fonte ? ' Fonte: ' + fonte + '.' : '') + pvMod.DEBOCHE;
    } else if (trechoContrario || (baseFactual.contradicoes || []).length) {
      const correcao = trechoContrario
        ? String(trechoContrario.trecho || trechoContrario.titulo || '').slice(0, 400)
        : String(baseFactual.contradicoes[0] || '').slice(0, 400);
      textoResposta = 'Errei nessa. Conferindo a fala citada: ' + correcao + pvMod.DEBOCHE;
    } else {
      textoResposta = 'Conferi a fala citada, mas não consegui confirmar nem refutar com a pesquisa. ' +
        'Não vou inventar uma correção.' + pvMod.DEBOCHE;
    }
  }
  if (identidade.temNaoLembro(textoResposta)) {
    textoResposta = identidade.respostaIdentidade();
  }
  salvarTrocaCurta(dados, textoResposta);
  await responder(sock, dados, textoResposta, msgOriginal);
  await concluirAmpulheta();
  return true;
}
}

module.exports = { criarFluxoDisputa };
