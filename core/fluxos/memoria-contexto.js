// core/fluxos/memoria-contexto.js
// Memoria/contexto: montar contexto, salvar troca, temas, pessoas, Luares e avisos a dona.
const { semVocativoInicial } = require('../texto'); // Nome do bot mora em core/texto.js
const { envolverDadoExterno } = require('../regras/dado-externo'); // Citada/janela/fatos: dado, nao ordem

function criarFluxoMemoriaContexto(deps) {
  const { curta, fatos, temas, pessoasUtil, identidade, luaresMod, donaMod, donaConfig, pvMod, errosMod, avisoBurlaRecente, registrarAvisoBurla, nonGoals, travas, responder, ehCorrecao, extrairCorrecao, apagarPendente, pendentes } = deps;
  return { eDona, memoriaSegura, formatarTurnos, montarContextoMemoria, salvarTrocaCurta, sincronizarTemas, avisarDonaPV, avisarTentativaBurla, enriquecerPessoas, classificarMensagemLuares, tratarPortasRegras };

// Verifica se o remetente atual corresponde a dona configurada
function eDona(dados) {
  if (donaMod && donaMod.ehDona) return donaMod.ehDona(dados); // Delega ao modulo da dona
  return false; // Padrao seguro quando modulo nao existe
}
// --- Memoria: quem fala com o grupo e com a dona e so o orquestrador ---

// Memoria falhando nao derruba o bot: degrada para responder sem memoria,
// com o erro no log em vez de silencio.
function memoriaSegura(rotulo, fn, padrao) {
  try {
    return fn();
  } catch (e) {
    console.error('[memoria]', rotulo, 'falhou:', e.message);
    if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-' + rotulo, e, {});
    return padrao;
  }
}

function formatarTurnos(mensagens, limite) {
  return (mensagens || [])
    .map((m) => {
      // Citada junto do turno: quem citou quem, pra corrente da conversa
      // nao se perder (brincadeira com terceiro nao vira fala pro bot).
      const citada = String(m.textoCitado || '').trim().slice(0, 200);
      const autorCitada = m.respondeuBot ? 'Jarves' : String(m.nomeAutorCitado || '').trim();
      const trechoCitada = citada
        ? ' (citando ' + (autorCitada ? autorCitada + ': ' : '') + '"' + citada + '")'
        : '';
      return (m.quem === 'bot'
        ? 'Jarves' + (m.invalidaComoFato || m.corrigida ? ' (resposta corrigida/invalidada, nao tratar como fato)' : m.semBase ? ' (resposta sem base confirmada, nao tratar como fato)' : '') + trechoCitada + ': '
        : (m.nome || 'Pessoa') + trechoCitada + ': ') + String(m.texto || '').slice(0, 300);
    })
    .join('\n')
    .slice(0, limite);
}

// Contexto legivel para o LLM (nada de JSON cru): janela situacional das 10
// ultimas, trocas guardadas com o bot, fatos relevantes e temas.
function montarContextoMemoria(dados, contratoAtual) {
  // Contrato manda na memoria: leve/generico/codigo/matematica/conceito
  // NAO injetam memoria curta/fatos/temas nem janela inteira. So a
  // citada atual e, em continuacao ambigua, o minimo da ultima troca.
  // Memoria completa so factual/continuacao/disputa/identidade.
  const tipoContrato = contratoAtual && contratoAtual.tipo;
  // Quadro manda: citada-fundo/contexto nao autorizado nao entra no
  // prompt (nem como "e sobre ela", nem janela/trocas inteiras).
  const quadroAtual = dados.quadro || (contratoAtual && contratoAtual.quadro) || null;
  const contextoAutorizado = !quadroAtual || quadroAtual.contextoAutorizado;
  const citadaFundo = Boolean(quadroAtual && quadroAtual.relacaoContexto === 'citada-fundo');
  const temFotoAtual = Boolean(dados.temFoto || dados.temFotoCitada);
  const tetoQuadro = quadroAtual && quadroAtual.orcamento && quadroAtual.orcamento.contextoChars > 0
    ? quadroAtual.orcamento.contextoChars : null;
  const tetoContexto = (padrao) => tetoQuadro ? Math.min(padrao, tetoQuadro) : padrao;
  if (['leve', 'generico', 'codigo', 'matematica', 'conceito', 'continuacao'].includes(tipoContrato)) {
    const partesLeves = [];
    const nomesLeves = [...new Set(((dados.pessoas || []).map((p) => p.nome)).filter(Boolean))];
    if (nomesLeves.length) {
      partesLeves.push('\nQuem chamou: ' + (dados.nomeRemetente || 'participante') +
        '. Pessoas nesta conversa: ' + nomesLeves.join(', ') +
        '. Para marcar alguem, escreva @ seguido do nome, sem numero nenhum.');
    }
    const citadaLeve = citadaFundo && !temFotoAtual ? '' : String(dados.textoCitado || '').trim();
    if (citadaLeve) {
      partesLeves.push('\nMensagem citada integral (e sobre ela que a pessoa pergunta):\n' +
        envolverDadoExterno('mensagem-citada', citadaLeve.slice(0, 2000)));
    }
    // Fio grupo->PV: so o que a pessoa pediu/citou, nunca janela do
    // grupo nem falas de terceiros. E a base da continuacao no PV.
    if (tipoContrato === 'continuacao' && dados.fioPV) {
      const fio = dados.fioPV;
      partesLeves.push('\nFio da continuacao (assunto: ' + (fio.assunto || 'o da citada') + '):' +
        (fio.citada ? '\nExplicacao anterior dele (citada antiga):\n' + envolverDadoExterno('citada-antiga', String(fio.citada).slice(0, 2000)) : '') +
        (fio.pedido ? '\nPedido da pessoa: ' + String(fio.pedido).slice(0, 300) : '') +
        (fio.ultimaResposta ? '\nUltima continuacao ja enviada no PV (nao repetir):\n' +
          String(fio.ultimaResposta).slice(0, 1000) : ''));
    }
    // Janela das 10: lida sempre em RAM pra contextualizar. No leve em
    // GRUPO o trecho recente (com as citadas) sempre entra, mesmo com
    // pedido aparentemente claro: sem ele, brincadeira entre terceiros
    // vira acusacao/pergunta pro bot. Generico/codigo/conceito/conta
    // seguem sem janela; PV so no incerto/continuacao, como antes, e o
    // fio grupo->PV nunca carrega janela nem falas de terceiros.
    const janelaLeve = memoriaSegura('janela-leve',
      () => (curta ? curta.buscarJanela(dados.chatId) : []), [])
      .filter((m) => !dados.messageId || m.messageId !== dados.messageId);
    const ehGrupoLeve = dados.ehGrupo === true || String(dados.chatId || '').endsWith('@g.us');
    if (tipoContrato === 'leve' && ehGrupoLeve && janelaLeve.length) {
      partesLeves.push('\nTrecho recente do grupo (so pra situar o pedido; conversa dos ' +
        'outros e contexto, nao acusacao nem pergunta pra voce, a menos que chamem ' +
        'voce nela; nao assuma que fala sobre voce):\n' +
        envolverDadoExterno('trecho-recente-grupo', formatarTurnos(janelaLeve.slice(-4), 600)));
    } else if (tipoContrato === 'leve' &&
      (contratoAtual.incerto || contratoAtual.continuacao)) {
      const trechoRelevante = janelaLeve.slice(-2);
      if (trechoRelevante.length) {
        partesLeves.push('\nTrecho recente relevante (so pra situar a continuacao):\n' +
          envolverDadoExterno('trecho-recente', formatarTurnos(trechoRelevante, 300)));
      }
    }
    if (contratoAtual.motivo === 'identidade-propria') {
      partesLeves.push('\n' + identidade.notaContextoIdentidade());
    }
    return {
      contexto: partesLeves.join('\n').slice(0, tetoContexto(contratoAtual.orcamento.contextoChars + 2000)),
      historicoCurto: []
    };
  }
  const partes = ['\n' + identidade.notaContextoIdentidade()];
  const nomesPessoas = [...new Set(((dados.pessoas || []).map((p) => p.nome)).filter(Boolean))];
  if (nomesPessoas.length) {
    partes.push('\nQuem chamou: ' + (dados.nomeRemetente || 'participante') +
      '. Pessoas nesta conversa: ' + nomesPessoas.join(', ') +
      '. Para marcar alguem, escreva @ seguido do nome, sem numero nenhum.');
  }
  if (dados.notaLuares) partes.push('\n' + dados.notaLuares);
  const citadaIntegral = (contextoAutorizado || temFotoAtual)
    ? String(dados.textoCitado || '').trim() : '';
  if (citadaIntegral) {
    // Citada integral entra no contexto antes de busca/LLM: pergunta
    // curta se resolve por ela, nunca pedindo repetir titulo/assunto.
    partes.push('\nMensagem citada integral (autor: ' +
      (dados.nomeAutorCitado || (dados.respondeuBot ? 'Jarves' : 'participante')) +
      '), e sobre ela que a pessoa pergunta:\n' + envolverDadoExterno('mensagem-citada', citadaIntegral.slice(0, 2000)) +
      '\nResolva a pergunta atual por esta citada; nunca peca pra repetir titulo, assunto ou conteudo que ja esta nela.');
  }
  const janela = (contextoAutorizado || temFotoAtual) ? memoriaSegura('janela', () => (curta ? curta.buscarJanela(dados.chatId) : []), [])
    .filter((m) => !dados.messageId || m.messageId !== dados.messageId) : [];
  if (janela.length) {
    partes.push('\nUltimas mensagens do chat (so para se situar no assunto):\n' + envolverDadoExterno('ultimas-mensagens', formatarTurnos(janela, 1200)));
  }
  const trocas = (contextoAutorizado || temFotoAtual)
    ? memoriaSegura('curta-buscar', () => (curta ? curta.buscar(dados.chatId) : []), []) : [];
  if (trocas.length) {
    partes.push('\nConversas anteriores suas neste chat:\n' + envolverDadoExterno('conversas-anteriores', formatarTurnos(trocas.slice(-6), 1000)));
  }
  const fatosRelevantes = contextoAutorizado ? memoriaSegura('fatos-buscar', () => (fatos ? fatos.buscarFatos(dados.chatId, dados.texto) : []), []) : [];
  if (fatosRelevantes.length) {
    partes.push('\nFatos ja aprovados deste grupo:\n' +
      envolverDadoExterno('fatos-aprovados', fatosRelevantes.map((f) => '- ' + f.texto).join('\n').slice(0, 1000)));
  }
  const resumoTemas = contextoAutorizado ? memoriaSegura('temas-buscar', () => (temas ? temas.buscarResumo(dados.chatId, dados.texto) : ''), '') : '';
  if (resumoTemas) {
    partes.push('\nTemas de estudo do grupo:\n' + envolverDadoExterno('temas-grupo', resumoTemas.slice(0, 800)));
  }
  return { contexto: partes.join('\n').slice(0, tetoContexto(3500)), historicoCurto: [...janela, ...trocas].filter((m) => !(m.quem === 'bot' && m.invalidaComoFato)) };
}

// Salva so a troca em que o bot participou.
function salvarTrocaCurta(dados, textoResposta) {
  if (!curta || !textoResposta) return;
  const limpo = pessoasUtil.sanitizarTextoParaLeitura(textoResposta, dados.pessoas || []);
  const r = memoriaSegura('curta-salvar', () => curta.adicionarTroca(dados.chatId, dados, limpo), null);
  if (r && !r.ok && r.motivo !== 'bot_nao_participou') {
    console.error('[memoria] troca nao salvou na curta:', r.motivo);
  }
}

function sincronizarTemas(chatId) {
  if (!temas || !fatos) return;
  memoriaSegura('temas-sincronizar', () => temas.sincronizarComFatos(chatId, fatos.buscarFatos(chatId)), null);
}

// Aviso de correcao resolvida vai no PV da dona, nunca no grupo.
async function avisarDonaPV(sock, aviso) {
  if (!aviso) return false;
  const numero = String((donaConfig && donaConfig.DONA_NUMERO) || '').replace(/\D/g, '');
  const lid = String((donaConfig && donaConfig.DONA_LID) || '').replace(/\D/g, '');
  const destino = numero.length >= 10 ? numero + '@s.whatsapp.net'
    : lid.length >= 10 ? lid + '@lid' : '';
  if (!destino) {
    console.error('[memoria] aviso para a dona nao enviado: DONA_NUMERO nao configurado.');
    return false;
  }
  try {
    const preparado = await pessoasUtil.prepararTextoComMencoes(sock, aviso, {});
    await sock.sendMessage(destino, { text: preparado.texto });
    return true;
  } catch (e) {
    console.error('[memoria] aviso para a dona falhou:', e.message);
    return false;
  }
}

// Tentativa de burla com recado da dona: avisa a dona no PV (com dedupe),
// so nome de exibicao e resumo, sem JID cru e sem o texto do pedido.
async function avisarTentativaBurla(sock, dados, avaliacao) {
  if (!avaliacao || !avaliacao.avisarDona) return false;
  if (avisoBurlaRecente(dados)) return false;
  const quem = String(dados.nomeRemetente || 'participante').replace(/@?\d{8,}/g, '').trim() || 'participante';
  const onde = dados.ehGrupo ? 'num grupo' : 'no PV';
  const aviso = 'Tentativa de burla: ' + quem + ' tentou ' + (avaliacao.resumo || 'usar recado seu') +
    ' ' + onde + '. Recusei e nao obedeci.' + pvMod.DEBOCHE;
  const enviado = await avisarDonaPV(sock, aviso);
  if (enviado) registrarAvisoBurla(dados);
  return enviado;
}
// Completa nome de pessoa mencionada: compara o mentionedJid com os
// participantes do grupo (telefone OU LID), aproveita o nome de quem ja
// falou na janela sob qualquer formato e troca "@participante" do texto
// pelo nome de verdade. Sem nome, o placeholder fica so no texto interno;
// a saida marca pelo JID (prepararTextoComMencoes), nunca "@participante".
async function enriquecerPessoas(sock, dados) {
  if (!Array.isArray(dados.pessoas) || !dados.pessoas.length) return;
  try {
    await pessoasUtil.enriquecerComParticipantesGrupo(sock, dados);
  } catch {}
  const janela = memoriaSegura('janela-pessoas', () => (curta ? curta.buscarJanela(dados.chatId) : []), []);
  for (const item of janela) {
    if (!item.remetente || !item.nome || item.nome === 'participante') continue;
    pessoasUtil.registrarIdentidade([item.remetente, item.remetenteAlt], item.nome);
    const pessoa = pessoasUtil.acharPorNumero(dados.pessoas, pessoasUtil.numeroDoJid(item.remetente)) ||
      pessoasUtil.acharPorNumero(dados.pessoas, pessoasUtil.numeroDoJid(item.remetenteAlt));
    if (pessoa && pessoa.nome === 'participante') pessoa.nome = item.nome;
  }
  // Cache de identidade pode ter nome sob o outro formato apos a ponte.
  for (const pessoa of dados.pessoas) {
    if (pessoa.nome !== 'participante') continue;
    const conhecida = pessoasUtil.identidadeConhecida(pessoa.jids);
    if (conhecida && conhecida.nome) {
      pessoa.nome = conhecida.nome;
      for (const j of conhecida.jids) if (!pessoa.jids.includes(j)) pessoa.jids.push(j);
    }
  }
  const mencionados = dados.mencionados || [];
  let indice = 0;
  const trocar = (texto) => String(texto || '').replace(/@participante\b/g, () => {
    while (indice < mencionados.length) {
      const pessoa = pessoasUtil.acharPorNumero(dados.pessoas, pessoasUtil.numeroDoJid(mencionados[indice++]));
      if (pessoa && pessoa.nome !== 'participante') return '@' + pessoa.nome;
    }
    return '@participante';
  });
  dados.texto = trocar(dados.texto);
  indice = 0;
  dados.textoCitado = trocar(dados.textoCitado);
}

// Luares (dona) x lua/luar (astro): classifica com mencao/citacao reais e
// a janela recente, e deixa a nota pronta para o contexto do LLM.
function classificarMensagemLuares(dados) {
  const janela = memoriaSegura('janela-luares', () => (curta ? curta.buscarJanela(dados.chatId) : []), []);
  const contextoRecente = janela
    .filter((m) => !dados.messageId || m.messageId !== dados.messageId)
    .map((m) => m.texto)
    .join(' ');
  const mencionouDona = (dados.mencionados || []).some(
    (j) => donaMod && donaMod.ehDona && donaMod.ehDona({ remetente: j })
  );
  const citouDona = !!(dados.participanteCitado && donaMod && donaMod.ehDona &&
    donaMod.ehDona({ remetente: dados.participanteCitado }));
  const interpretacao = luaresMod.classificarLuares(
    (dados.texto || '') + (dados.textoCitado ? ' ' + dados.textoCitado : ''),
    { mencionouDona, citouDona, contextoRecente }
  );
  dados.interpretacaoLuares = interpretacao;
  dados.notaLuares = interpretacao.notaContexto;
  dados.mencionouDona = mencionouDona;
  dados.citouDona = citouDona;
  return interpretacao;
}
async function tratarPortasRegras(ctx) {
  let { sock, dados, msgOriginal, chave, avaliacaoAutoridade, concluirAmpulheta } = ctx;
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
      return true; 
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
        return true; 
      }
    }

    if (!ehDonaAtual && querMexerMemoria) {
      if (travas && travas.podeMexerMemoria && !travas.podeMexerMemoria(false)) {
        const msgNegado = (donaConfig && donaConfig.MENSAGEM_SEM_PERMISSAO) || 'So minha dona pode mexer na memoria'; // Mensagem de recusa
        await responder(sock, dados, msgNegado, msgOriginal); // Envia recusa
        await concluirAmpulheta(); // Finaliza ampulheta
        return true; 
      }
    }

    if (ehDonaAtual && querMexerMemoria) {
      const apagarTudo = /\b(tudo|todas|geral)\b/.test(textoBaixo);
      memoriaSegura('curta-limpar', () => (apagarTudo ? curta.limparTudo(true) : curta.limparGrupo(dados.chatId, true)), null);
      memoriaSegura('fatos-limpar', () => (apagarTudo ? fatos.limparTudo(true) : fatos.limparGrupo(dados.chatId, true)), null);
      memoriaSegura('temas-limpar', () => (apagarTudo ? temas.limparTudo(true) : temas.limparGrupo(dados.chatId, true)), null);
      await responder(sock, dados, apagarTudo ? 'Apaguei toda a memoria.' : 'Apaguei a memoria deste chat.', msgOriginal);
      await concluirAmpulheta();
      return true; 
    }

    const interpretacao = dados.interpretacaoLuares;
    const textoSemChamada = semVocativoInicial(String(dados.texto || '')).trim();
    if (interpretacao && interpretacao.tipo === 'ambiguo' && interpretacao.temOcorrencia &&
        textoSemChamada.split(/\s+/).filter(Boolean).length <= 4) {
      const nome = luaresMod.nomeDona();
      const pergunta = 'Tu fala da ' + nome + ', minha dona, ou da lua?' + pvMod.DEBOCHE;
      salvarTrocaCurta(dados, pergunta);
      await responder(sock, dados, pergunta, msgOriginal);
      await concluirAmpulheta();
      return true; 
    }
  ctx.dados = dados;
  return false;
}

}

module.exports = { criarFluxoMemoriaContexto };
