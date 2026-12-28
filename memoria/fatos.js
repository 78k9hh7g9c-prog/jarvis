// memoria/fatos.js
// Memoria de fatos: dono da verdade e da disputa do grupo.
// So FATO aprovado salva: afirmacao de terceiro (com ou sem contradicao)
// so com embasamento nas pesquisas do bot (ver se bate) E na logica dele,
// ou com confirmacao da dona; o que salva e a afirmacao confirmada,
// com a evidencia registrada. Contradicao sem embasamento abre disputa:
// questiona ate fechar, 5h sem continuacao expira, 15 perguntas descarta.
// Correcao resolvida troca o fato e devolve avisoParaDona (quem avisa no PV
// e o orquestrador; memoria nao manda mensagem sozinha).
// JARV: nao procura "jarv" aqui. O leitor.js ja detectou e ja limpou.

const { criarEsqueletoMemoria } = require('./base');
const textoUtil = require('../core/texto');

const DISPUTA_TTL_MS = 5 * 60 * 60 * 1000;
const MAX_FATOS_POR_GRUPO = 50;
const MAX_PERGUNTAS_DISPUTA = 15;
const MAX_GRUPOS = 500;
const MAX_HISTORICO_CORRECOES = 20;

// Evidencia forte = pesquisa confirmou (com fonte) E logica confirmou.
// Sem os dois, opiniao nao vira fato e contradicao nao troca fato sozinha.
function avaliarEvidencia(contexto = {}) {
  const ev = contexto.evidencia || {};
  const fontes = [
    ...(Array.isArray(ev.fontes) ? ev.fontes.filter(Boolean) : []),
    ...(contexto.fonte ? [contexto.fonte] : [])
  ];
  const pesquisaConfirma = ev.pesquisaConfirma === true && fontes.length > 0;
  const logicaConfirma = ev.logicaConfirma === true;
  return {
    pesquisaConfirma,
    logicaConfirma,
    fontes,
    forte: pesquisaConfirma && logicaConfirma,
    resumo: String(ev.resumo || '').slice(0, 500)
  };
}

function listaPerguntas(disputa, textoNovo) {
  return [
    `Entendi. Mas como isso se encaixa com o que a gente ja tinha, que era "${disputa.antigo}". Onde que um bate com o outro.`,
    `Ta. E se a gente pensar ao contrario. Se "${textoNovo}" for verdade, o que acontece com "${disputa.antigo}".`,
    'Me da um exemplo disso acontecendo. Um exemplo real, nao so a ideia.',
    'E o que faria voce mudar de ideia sobre isso. O que provaria que esta errado.',
    'Onde voce viu isso. Tem fonte, livro ou link.',
    'Qual parte do que a gente ja tinha esta errada. E a parte toda ou so um detalhe.',
    'Se os dois forem verdade ao mesmo tempo, como isso funciona. Da para juntar os dois.',
    'Qual definicao voce esta usando para essa palavra principal. Porque se a definicao mudar, muda tudo.',
    'Tem algum caso que quebra sua ideia. Um caso onde isso nao funciona.',
    'Resume em uma frase so qual e o ponto central. Sem rodeio.',
    'Se a gente aplicar isso em outro exemplo, diferente do primeiro, funciona do mesmo jeito.',
    'O que ainda falta para provar isso. O que voce ainda nao mostrou.',
    'Quem mais defende isso. E so voce ou tem mais gente, livro, estudo.',
    'Se a gente ignorar o antigo e ficar so com o novo, o que muda no resto que a gente ja sabe.',
    `Ultima. Entao fecha assim. "${textoNovo}" e o certo e o antigo estava errado por que.`
  ];
}

function criarFatos(caminho) {
  const { armazem, garantirGrupo, salvar, limparGrupo, limparTudo } = criarEsqueletoMemoria({
    arquivo: 'fatos.json',
    caminho,
    gavetaInicial: () => ({ fatos: [], disputas: [], historicoCorrecoes: [] }),
    listas: ['fatos', 'disputas', 'historicoCorrecoes'],
    poda: { maxGrupos: MAX_GRUPOS },
    grupoIdObrigatorio: true
  });

  function limparDisputasVencidas(grupo, agora) {
    const antes = grupo.disputas.length;
    grupo.disputas = grupo.disputas.filter((d) => d && d.expiraEm && agora < d.expiraEm);
    return grupo.disputas.length !== antes;
  }

  function novoFato(textoLimpo, contexto, evidencia, agora) {
    return {
      id: 'f' + agora.toString(36) + Math.random().toString(36).slice(2, 7),
      texto: textoLimpo,
      criadoEm: agora,
      quemFalou: contexto.quemFalou || '',
      tema: contexto.temaSugerido || '',
      fonte: evidencia.fontes[0] || contexto.fonte || '',
      evidencia: {
        pesquisaConfirma: evidencia.pesquisaConfirma,
        logicaConfirma: evidencia.logicaConfirma,
        fontes: evidencia.fontes,
        resumo: evidencia.resumo
      }
    };
  }

  // Troca fato antigo pelo novo registrando a correcao (reversivel pelo
  // historico) e devolve o aviso para a dona.
  function aplicarCorrecao(grupo, antigo, textoNovo, contexto, evidencia, agora, perguntasFeitas) {
    grupo.fatos = grupo.fatos.filter((f) => textoUtil.normalizar(f.texto) !== textoUtil.normalizar(antigo));
    const fato = novoFato(textoNovo, contexto, evidencia, agora);
    grupo.fatos.push(fato);
    if (grupo.fatos.length > MAX_FATOS_POR_GRUPO) grupo.fatos = grupo.fatos.slice(-MAX_FATOS_POR_GRUPO);
    grupo.historicoCorrecoes.push({ antigo, novo: textoNovo, em: agora, fontes: evidencia.fontes });
    if (grupo.historicoCorrecoes.length > MAX_HISTORICO_CORRECOES) {
      grupo.historicoCorrecoes = grupo.historicoCorrecoes.slice(-MAX_HISTORICO_CORRECOES);
    }
    grupo.ultimaAtividade = agora;
    return {
      ok: true,
      resolvido: true,
      salvou: true,
      fato,
      antigo,
      novo: textoNovo,
      avisoParaDona: `Resolvi uma correcao de fato. Antigo: "${antigo}". Novo: "${textoNovo}".` +
        (perguntasFeitas ? ` Fechou apos ${perguntasFeitas} conversas de disputa.` : ' Pesquisa e logica confirmaram.') +
        (evidencia.fontes.length ? ` Fonte: ${evidencia.fontes[0]}` : '')
    };
  }

  function questionarOpiniao(texto) {
    if (!textoUtil.eOpiniao(texto)) return { eOpiniao: false };
    return {
      eOpiniao: true,
      salvar: false,
      pergunta: 'Entendi que e sua opiniao. Por que voce acha isso. Tem exemplo. Como voce chegou nisso.'
    };
  }

  // Dona falando ou confirmando: booleano ja verificado por quem
  // chama (core/regras/dona.js:ehDona), nunca nome de exibicao.
  function confirmadoPelaDona(contexto = {}) {
    return contexto.ehDona === true || contexto.confirmacaoDona === true ||
      contexto.confirmadoPelaDona === true;
  }

  // Registra candidato a fato. contexto: { quemFalou, temaSugerido,
  // ehDona/confirmacaoDona, evidencia: { pesquisaConfirma,
  // logicaConfirma, fontes, resumo } }
  // Brecha 11: afirmacao de terceiro SEM contradicao tambem nao vira
  // fato aprovado sozinha: precisa evidencia forte (pesquisa+logica
  // com fonte) ou confirmacao da dona. Com contradicao, a disputa
  // existente segue igual; correcao da dona troca direto.
  function salvarFato(grupoId, texto, contexto = {}) {
    if (!grupoId) return { ok: false, motivo: 'sem_grupoId' };
    const textoLimpo = String(texto || '').trim().slice(0, 2000);
    if (!textoLimpo) return { ok: false, motivo: 'sem_texto' };
    const evidencia = avaliarEvidencia(contexto);

    const dados = armazem.carregar();
    const grupo = garantirGrupo(dados, grupoId);
    const agora = Date.now();
    const limpou = limparDisputasVencidas(grupo, agora);

    const jaTem = grupo.fatos.find((f) => textoUtil.normalizar(f.texto) === textoUtil.normalizar(textoLimpo));
    if (jaTem) {
      if (limpou) salvar(dados);
      return { ok: true, motivo: 'ja_tem', duplicado: true, fato: jaTem };
    }

    const contradicao = grupo.fatos.find((f) => textoUtil.temContradicao(f.texto, textoLimpo));
    const daDona = confirmadoPelaDona(contexto);

    // Contradicao com embasamento de pesquisa + logica, ou correcao
    // da dona: corrige e avisa (disputa nao abre contra a dona).
    if (contradicao && (evidencia.forte || daDona)) {
      const resultado = aplicarCorrecao(grupo, contradicao.texto, textoLimpo, contexto, evidencia, agora, 0);
      salvar(dados);
      return { ...resultado, autoCorrigido: true };
    }

    // Opiniao sem embasamento completo nunca salva; questiona.
    if (textoUtil.eOpiniao(textoLimpo) && !evidencia.forte && !daDona) {
      if (limpou) salvar(dados);
      const q = questionarOpiniao(textoLimpo);
      return { ok: false, motivo: 'opiniao_sem_embasamento', eOpiniao: true, pergunta: q.pergunta };
    }

    // Contradicao sem embasamento: abre (ou retoma) disputa e pergunta na hora.
    if (contradicao) {
      let disputa = grupo.disputas.find((d) => d && textoUtil.normalizar(d.novo) === textoUtil.normalizar(textoLimpo));
      if (!disputa) {
        disputa = {
          novo: textoLimpo,
          antigo: contradicao.texto,
          repeticoes: 1,
          perguntasFeitas: 0,
          historico: [],
          ultimaPergunta: 'Isso nao bate com o que a gente ja tem. Onde voce viu isso. Tem fonte ou exemplo. Como voce chegou nisso.',
          criadoEm: agora,
          expiraEm: agora + DISPUTA_TTL_MS
        };
        grupo.disputas.push(disputa);
      } else {
        disputa.repeticoes = (disputa.repeticoes || 1) + 1;
        disputa.expiraEm = agora + DISPUTA_TTL_MS;
        const perguntas = listaPerguntas(disputa, textoLimpo);
        disputa.ultimaPergunta = perguntas[Math.min(disputa.perguntasFeitas || 0, perguntas.length - 1)];
      }
      grupo.ultimaAtividade = agora;
      salvar(dados);
      return {
        ok: false,
        erroDetectado: true,
        disputa: true,
        precisaPerguntarAgora: true,
        pergunta: disputa.ultimaPergunta,
        antigo: contradicao.texto,
        novo: textoLimpo
      };
    }

    // Sem contradicao nao e salvo automatico: terceiro sem evidencia
    // forte e sem confirmacao da dona nao vira fato aprovado.
    if (!evidencia.forte && !daDona) {
      if (limpou) salvar(dados);
      return {
        ok: false,
        motivo: 'sem_evidencia_ou_confirmacao_dona',
        pergunta: 'Onde voce viu isso. Tem fonte ou exemplo. Como voce chegou nisso.'
      };
    }

    const fato = novoFato(textoLimpo, contexto, evidencia, agora);
    grupo.fatos.push(fato);
    if (grupo.fatos.length > MAX_FATOS_POR_GRUPO) grupo.fatos = grupo.fatos.slice(-MAX_FATOS_POR_GRUPO);
    grupo.ultimaAtividade = agora;
    salvar(dados);
    return { ok: true, fato };
  }

  // Essa mensagem continua uma disputa aberta ou e pergunta nova?
  // mensagem nos campos reais do leitor: texto, textoCitado, respondeuBot,
  // marcouBot (= respondeuBot), chamouJarv.
  function eContinuacaoDaDisputa(mensagem, disputa) {
    if (!disputa) return { eContinuacao: false, motivo: 'sem_disputa' };
    const texto = String((mensagem && mensagem.texto) || '');
    const t = textoUtil.normalizar(texto);
    const respondeuBot = mensagem.respondeuBot === true || mensagem.marcouBot === true;

    if (respondeuBot) {
      const citado = String(mensagem.textoCitado || '').trim();
      if (citado) {
        const alvo = disputa.novo + ' ' + disputa.antigo + ' ' + (disputa.ultimaPergunta || '');
        const overlap = textoUtil.contarPalavrasComuns(citado, alvo);
        const ultima = textoUtil.normalizar(disputa.ultimaPergunta || '');
        const citadoNorm = textoUtil.normalizar(citado);
        const eUltima = ultima.length > 10 && citadoNorm.length > 10 &&
          (ultima.includes(citadoNorm.slice(0, 30)) || citadoNorm.includes(ultima.slice(0, 30)));
        if (overlap === 0 && !eUltima) {
          return { eContinuacao: false, motivo: 'citou_fala_de_outro_assunto' };
        }
      }
      return { eContinuacao: true, motivo: 'respondeu_fala_do_bot' };
    }

    if (mensagem.chamouJarv !== true && mensagem.foiChamado !== true) {
      return { eContinuacao: false, motivo: 'nao_marcou_nem_chamou' };
    }
    const overlap = textoUtil.contarPalavrasComuns(texto, disputa.novo + ' ' + disputa.antigo);
    const parecePerguntaNova = texto.includes('?') &&
      /^(o que|como|qual|onde|quando|quem)\b/.test(t) &&
      !/(porque|exemplo|concordo|discordo|verdade|errado)/.test(t);
    if (parecePerguntaNova) {
      return { eContinuacao: false, motivo: 'outra_pergunta_disputa_fica_pendente', overlap };
    }
    const eResposta = /(porque|exemplo|concordo|discordo|verdade|errado|tipo)/.test(t) ||
      /^(sim|nao)\b/.test(t) || overlap >= 1;
    if (eResposta) return { eContinuacao: true, motivo: 'chamou_com_contexto_da_disputa', overlap };
    return { eContinuacao: false, motivo: 'chamou_mas_sem_contexto_claro', overlap };
  }

  function encontrarDisputaPorCitacao(grupo, mensagem) {
    const citado = String((mensagem && mensagem.textoCitado) || '').trim();
    if (!citado) return null;
    const citadoNorm = textoUtil.normalizar(citado);
    for (const d of grupo.disputas) {
      const ultima = textoUtil.normalizar(d.ultimaPergunta || '');
      if (ultima.length > 10 && citadoNorm.length > 10 &&
        (ultima.includes(citadoNorm.slice(0, 30)) || citadoNorm.includes(ultima.slice(0, 30)))) {
        return d;
      }
      if (textoUtil.contarPalavrasComuns(citado, d.novo + ' ' + d.antigo) >= 1) return d;
    }
    return null;
  }

  // Processa uma resposta da disputa. contexto.evidencia traz a pesquisa e a
  // logica que o orquestrador apurou para esta resposta.
  function continuarDisputa(grupoId, textoNovo, respostaDaPessoa, contexto = {}) {
    if (!grupoId) return { ok: false, motivo: 'sem_grupoId' };
    const dados = armazem.carregar();
    const grupo = dados[grupoId];
    if (!grupo) return { ok: false, motivo: 'sem_grupo' };
    if (!Array.isArray(grupo.disputas)) grupo.disputas = [];
    if (limparDisputasVencidas(grupo, Date.now())) salvar(dados);

    const disputa = grupo.disputas.find((d) => d && textoUtil.normalizar(d.novo) === textoUtil.normalizar(textoNovo));
    if (!disputa) {
      return {
        ok: false,
        motivo: 'disputa_expirou_5h',
        precisaExplicarDeNovo: true,
        pergunta: 'Essa duvida ja resetou porque ficou 5h sem continuacao. Pode explicar de novo do comeco. Como voce chegou nisso.'
      };
    }

    const respostaLimpa = String(respostaDaPessoa || '').trim().slice(0, 2000);
    if (!respostaLimpa) {
      const perguntas = listaPerguntas(disputa, textoNovo);
      const indice = Math.min(disputa.perguntasFeitas || 0, perguntas.length - 1);
      return { ok: true, continuar: true, pergunta: perguntas[indice], perguntasFeitas: disputa.perguntasFeitas || 0, motivo: 'resposta_vazia_nao_contou' };
    }

    const agora = Date.now();
    disputa.perguntasFeitas = (disputa.perguntasFeitas || 0) + 1;
    if (!Array.isArray(disputa.historico)) disputa.historico = [];
    disputa.historico.push(respostaLimpa);
    if (disputa.historico.length > MAX_PERGUNTAS_DISPUTA) {
      disputa.historico = disputa.historico.slice(-MAX_PERGUNTAS_DISPUTA);
    }
    disputa.ultimaResposta = respostaLimpa;
    disputa.expiraEm = agora + DISPUTA_TTL_MS; // 5h renovavel por atividade
    grupo.ultimaAtividade = agora;

    const tAtual = textoUtil.normalizar(respostaLimpa);
    if (tAtual.includes('deixa pra la') || tAtual.includes('esquece') || tAtual.includes('deixa quieto')) {
      grupo.disputas = grupo.disputas.filter((d) => d !== disputa);
      salvar(dados);
      return { ok: true, parou: true, motivo: 'pessoa_pediu_para_parar', salvou: false };
    }

    const evidencia = avaliarEvidencia(contexto);
    const acumulado = textoUtil.normalizar(disputa.historico.join(' '));
    const argumentoCompleto =
      (acumulado.includes('porque') || acumulado.includes('por que')) &&
      (acumulado.includes('exemplo') || acumulado.includes('tipo')) &&
      acumulado.replace(/porque|por que|exemplo|por exemplo|tipo|fonte|livro|http/g, '').trim().length >= 40;

    // Fecha com embasamento: pesquisa confirmou E (logica do bot confirmou
    // ou o argumento da pessoa fechou). Forma do argumento sozinha nao basta.
    // Dona confirmando na disputa tambem fecha (correcao dela preservada).
    const logicaFechou = confirmadoPelaDona(contexto) ||
      (evidencia.pesquisaConfirma && (evidencia.logicaConfirma || argumentoCompleto));
    if (logicaFechou) {
      const perguntasFeitas = disputa.perguntasFeitas;
      grupo.disputas = grupo.disputas.filter((d) => d !== disputa);
      const resultado = aplicarCorrecao(grupo, disputa.antigo, textoNovo, contexto, evidencia, agora, perguntasFeitas);
      salvar(dados);
      return resultado;
    }

    if (disputa.perguntasFeitas >= MAX_PERGUNTAS_DISPUTA) {
      grupo.disputas = grupo.disputas.filter((d) => d !== disputa);
      salvar(dados);
      return {
        ok: true,
        parou: true,
        salvou: false,
        motivo: 'logica_nao_fechou_descartado',
        pergunta: 'A gente ja conversou 15 vezes e nao fechou. Vou deixar assim por enquanto e nao vou salvar isso como fato. Se quiser, explica de novo depois com outro exemplo.'
      };
    }

    const perguntas = listaPerguntas(disputa, textoNovo);
    const proxima = perguntas[(disputa.perguntasFeitas - 1) % perguntas.length];
    disputa.ultimaPergunta = proxima;
    salvar(dados);
    return { ok: true, continuar: true, pergunta: proxima, perguntasFeitas: disputa.perguntasFeitas };
  }

  function continuarDisputaPorMensagem(grupoId, mensagem, contexto = {}) {
    if (!grupoId) return { ok: false, motivo: 'sem_grupoId' };
    const dados = armazem.carregar();
    const grupo = dados[grupoId];
    if (!grupo) return { ok: false, motivo: 'sem_grupo', eContinuacao: false };
    if (!Array.isArray(grupo.disputas)) grupo.disputas = [];
    if (limparDisputasVencidas(grupo, Date.now())) salvar(dados);
    if (!grupo.disputas.length) return { ok: false, motivo: 'sem_disputa_pendente', eContinuacao: false };

    let disputa = null;
    if (mensagem && (mensagem.respondeuBot === true || mensagem.marcouBot === true)) {
      disputa = encontrarDisputaPorCitacao(grupo, mensagem);
    }
    if (!disputa) disputa = grupo.disputas[grupo.disputas.length - 1];

    const decisao = eContinuacaoDaDisputa(mensagem || {}, disputa);
    if (!decisao.eContinuacao) {
      return { ok: true, eContinuacao: false, motivo: decisao.motivo, overlap: decisao.overlap };
    }
    const resultado = continuarDisputa(grupoId, disputa.novo, mensagem.texto, contexto);
    return { ...resultado, eContinuacao: true, motivo: decisao.motivo };
  }

  function temDisputaAtiva(grupoId) {
    const dados = armazem.carregar();
    const grupo = dados[grupoId];
    if (!grupo || !Array.isArray(grupo.disputas)) return false;
    if (limparDisputasVencidas(grupo, Date.now())) salvar(dados);
    return grupo.disputas.length > 0;
  }

  function buscarDisputaAtiva(grupoId) {
    const dados = armazem.carregar();
    const grupo = dados[grupoId];
    if (!grupo || !Array.isArray(grupo.disputas)) return null;
    if (limparDisputasVencidas(grupo, Date.now())) salvar(dados);
    const d = grupo.disputas[grupo.disputas.length - 1];
    return d ? { ...d } : null;
  }

  function perguntaPendenteAoVoltar(grupoId) {
    if (!grupoId) return { temPendente: false };
    const dados = armazem.carregar();
    const grupo = dados[grupoId];
    if (!grupo) return { temPendente: false };
    if (!Array.isArray(grupo.disputas)) grupo.disputas = [];
    if (limparDisputasVencidas(grupo, Date.now())) salvar(dados);
    if (!grupo.disputas.length) return { temPendente: false, motivo: 'disputa_expirou_5h_resetou' };
    const d = grupo.disputas[grupo.disputas.length - 1];
    return {
      temPendente: true,
      pergunta: `Ficou aquela duvida pendente. "${d.novo}" contra "${d.antigo}". Voces querem resolver agora.`,
      disputa: d
    };
  }

  // Fatos do grupo; com consulta, so os relevantes para ela (topo 8).
  function buscarFatos(grupoId, consulta) {
    if (!grupoId) return [];
    const dados = armazem.carregar();
    const grupo = dados[grupoId];
    if (!grupo) return [];
    if (!Array.isArray(grupo.disputas)) grupo.disputas = [];
    if (limparDisputasVencidas(grupo, Date.now())) salvar(dados);
    const fatos = Array.isArray(grupo.fatos) ? grupo.fatos : [];
    const textoConsulta = String(consulta || '').trim();
    if (!textoConsulta) return fatos.map((f) => ({ ...f }));
    const pontuados = fatos
      .map((f) => ({ fato: f, pontos: textoUtil.contarPalavrasComuns(textoConsulta, f.texto + ' ' + (f.tema || '')) }))
      .filter((x) => x.pontos > 0)
      .sort((a, b) => b.pontos - a.pontos);
    if (pontuados.length) return pontuados.slice(0, 8).map((x) => ({ ...x.fato }));
    // Seguimento curto sem palavra-chave: devolve os mais recentes.
    if (textoConsulta.split(/\s+/).filter(Boolean).length <= 7) {
      return fatos.slice(-5).map((f) => ({ ...f }));
    }
    return [];
  }

  return {
    salvarFato,
    buscarFatos,
    temDisputaAtiva,
    buscarDisputaAtiva,
    perguntaPendenteAoVoltar,
    continuarDisputa,
    continuarDisputaPorMensagem,
    eContinuacaoDaDisputa,
    questionarOpiniao,
    limparGrupo,
    limparTudo,
    carregar: armazem.carregar
  };
}

const padrao = criarFatos();

module.exports = {
  ...padrao,
  criarFatos,
  avaliarEvidencia,
};
