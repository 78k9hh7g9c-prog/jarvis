// core/fluxos/pv.js
// PV: oferta, pacote grupo->PV, fio e continuacao no privado.
const { semVocativoInicial } = require('../texto'); // Nome do bot mora em core/texto.js
const { envolverDadoExterno } = require('../regras/dado-externo'); // Citada antiga: dado, nao ordem
const { aplicarTravaSaidaUnica, extrairUrls } = require('../regras/invariantes'); // Trava unica de saida

function criarFluxoPV(deps) {
  const { pendentes, pendentesPV, ultimosPV, fiosPV, definirPendente, apagarPendente, chavePendente, pendenteExpirou, pvMod, pessoasUtil, contratoMod, baseOficialPara, gerarComCompletude, pistas, dividirTexto, enviarTextoUnico, salvarTrocaCurta, responder, continuarResposta, errosMod } = deps;
  return { pendentePVValido, temOfertaPVPara, extrairAssuntoPacote, pacotePV, contextoAssuntoPV, registrarOfertaPV, registrarFioPV, pegarFioPV, enviarContinuacaoPV, tratarPedidoPV };

// --- Continuar no PV de verdade ---
// Oferta registrada por chat+quem chamou: so essa pessoa aceita ou recusa,
// ninguem rouba o PV de quem foi ofertado. Aceite so entra chamando ele
// de novo ("Jarves, sim", @ ou citada dele): oferta pendente sozinha nao
// ressuscita conversa de grupo sem chamada.
function pendentePVValido(chave) {
  const pendPV = pendentesPV.get(chave);
  if (!pendPV) return null;
  if (pendenteExpirou(pendPV)) {
    apagarPendente(pendentesPV, chave);
    return null;
  }
  return pendPV;
}

function temOfertaPVPara(dados) {
  if (!dados || !dados.ehGrupo) return false;
  if (!pendentePVValido(chavePendente(dados))) return false;
  return pvMod.aceitePV(dados.texto) || pvMod.recusaPV(dados.texto) || !!dados.mandaNoPV;
}

// --- Pacote grupo->PV: so volta pro PV o que a pessoa pediu ---
// Citada integral + assunto + pedido + resto. NUNCA janela do grupo
// nem falas de terceiros (privacidade e assunto certo).
function extrairAssuntoPacote(texto) {
  const t = String(texto || '').trim();
  if (!t) return '';
  const m = t.match(/^([A-ZÀ-Ú][\wÀ-ú.-]*(?:\s+[A-ZÀ-Ú][\wÀ-ú.-]*)?)\s+(é|eh)\b/);
  if (m) return m[1];
  const primeira = t.split('\n')[0].replace(/^[\s💡✨🎬🍿🙄😅😊]+/u, '').trim();
  if (/^(isso|essa|esse|aquilo|aqui|entao|pois|bom|olha)\b/i.test(primeira)) return '';
  return primeira.split(/\s+/).slice(0, 6).join(' ').slice(0, 60);
}

function pacotePV(dados, pendPV, pendente, extras = {}) {
  const citada = String(extras.citada || (pendPV && pendPV.citada) ||
    dados.textoCitado || '').trim();
  const resto = String(extras.resto || (pendPV && pendPV.resto) ||
    (pendente && pendente.resto) || '');
  const pedido = String(extras.pedido || (pendPV && pendPV.pedido) ||
    dados.texto || '').trim();
  const assunto = String(extras.assunto || (pendPV && pendPV.assunto) ||
    extrairAssuntoPacote(citada) || extrairAssuntoPacote(resto) ||
    extrairAssuntoPacote(semVocativoInicial(String(pedido))));
  return { citada, resto, pedido, assunto };
}

// Contexto textual do pacote (sem janela): citada dele + pedido dela.
function contextoAssuntoPV(dados, pacote) {
  const pac = pacote || pacotePV(dados, null, null);
  const partes = [];
  if (pac.citada) partes.push('Jarves:\n' + envolverDadoExterno('citada-antiga', pac.citada.slice(0, 1500)));
  if (pac.pedido) partes.push((dados.nomeRemetente || 'Pessoa') + ': ' + pac.pedido.slice(0, 300));
  return partes.join('\n').slice(0, 1800);
}

function registrarOfertaPV(dados, contexto, resto, extras = {}) {
  if (!dados.ehGrupo) return;
  const pac = pacotePV(dados, null, null, { ...extras, resto });
  definirPendente(pendentesPV, chavePendente(dados), {
    chatId: dados.chatId,
    remetente: dados.remetente,
    nome: dados.nomeRemetente || 'participante',
    contexto: String(contexto || contextoAssuntoPV(dados, pac)).slice(0, 1800),
    citada: pac.citada.slice(0, 3000),
    assunto: pac.assunto,
    pedido: pac.pedido.slice(0, 300),
    resto: pac.resto,
    criadoEm: Date.now()
  });
}

// Fio no lado do PV, por destino (pessoa): o PV lembra so desse fio,
// com expiracao de 5h. Nada do grupo alem do pacote entra aqui.
function registrarFioPV(destino, dados, pacote, ultimaResposta) {
  if (!destino) return;
  definirPendente(fiosPV, destino, {
    assunto: pacote.assunto || '',
    citada: String(pacote.citada || '').slice(0, 3000),
    pedido: String(pacote.pedido || '').slice(0, 300),
    ultimaResposta: String(ultimaResposta || '').slice(0, 1000),
    criadoEm: Date.now()
  });
}

function pegarFioPV(dados) {
  if (!dados || dados.ehGrupo) return null;
  const fio = fiosPV.get(dados.chatId);
  if (!fio) return null;
  if (pendenteExpirou(fio)) {
    apagarPendente(fiosPV, dados.chatId);
    return null;
  }
  return fio;
}

// Manda a continuacao no PV de quem pediu/aceitou: resto guardado ou
// continuacao gerada da citada antiga. Lanca se o envio falhar, para
// quem chama avisar no grupo. Destino nunca aparece no texto.
async function enviarContinuacaoPV(sock, dados, pendPV, pendente) {
  const destino = await pessoasUtil.resolverJidPV(sock, dados);
  if (!destino) throw new Error('sem destino de PV');
  const pacote = pacotePV(dados, pendPV, pendente);
  let linksPermitidosPV = extrairUrls(pacote.resto); // resto ja passou pela trava na conversa
  let corpo;
  if (pacote.resto) {
    corpo = 'Continuando daqui:' + pvMod.EMOJI_PV + '\n\n' + pacote.resto;
  } else if (pacote.citada) {
    // Citada antiga vira base: gera a continuacao dela, sem despejar
    // janela do grupo nem repetir a explicacao citada.
    let continuacao = '';
    try {
      const contratoCont = contratoMod.classificarContrato(
        'queria a continuacao disso', {
          respondeuBot: true, textoCitado: pacote.citada,
          fioPV: { assunto: pacote.assunto, citada: pacote.citada }
        });
      // Citada antiga so diz o assunto: confere na fonte principal da
      // pasta (sites/registros oficiais), corrigindo detalhe velho.
      const oficial = await baseOficialPara(contratoCont.fonteOficial);
      if (oficial.temBase && oficial.base) {
        linksPermitidosPV = [...linksPermitidosPV, ...(oficial.base.linksPermitidos || [])];
      }
      const prompt = (pacote.pedido || 'Queria a continuacao disso') +
        '\n\nFio da continuacao (assunto: ' + (pacote.assunto || 'o da citada') + '):' +
        '\nExplicacao anterior dele (citada antiga, pode estar desatualizada):\n' +
        envolverDadoExterno('citada-antiga', pacote.citada.slice(0, 2000)) +
        oficial.bloco + oficial.instrucao +
        contratoMod.instrucaoContrato(contratoCont);
      continuacao = await gerarComCompletude(prompt,
        { ...dados, textoCitado: pacote.citada }, contratoCont);
      if (oficial.temBase) {
        const porta = pistas.portaSaidaFactual(continuacao, {
          base: oficial.base.blocoRefinado,
          pergunta: pacote.pedido || '',
          citada: pacote.citada
        });
        continuacao = porta.texto;
      }
    } catch (e) {
      console.log('[pv] gerar continuacao falhou:', e.message);
    }
    corpo = continuacao
      ? 'Continuando daqui:' + pvMod.EMOJI_PV + '\n\n' +
        (pacote.assunto ? 'Assunto: ' + pacote.assunto + '\n\n' : '') + continuacao
      : 'Continuando daqui:' + pvMod.EMOJI_PV + '\n\n' +
        'O assunto e ' + (pacote.assunto || 'o da mensagem que voce citou') +
        '. Me fala daqui que eu sigo contigo.';
  } else {
    corpo = 'Continuando daqui:' + pvMod.EMOJI_PV + '\n\nMe fala daqui que eu sigo contigo.';
  }
  // Trava unica tambem na continuacao PV (gerada ou resto).
  corpo = aplicarTravaSaidaUnica(corpo, { linksPermitidos: linksPermitidosPV });
  for (const parte of dividirTexto(corpo, 3500)) {
    await enviarTextoUnico(sock, destino, parte, undefined, dados);
  }
  registrarFioPV(destino, dados, pacote, corpo);
  // Troca curta no PV (so a troca com ele, naquele chat).
  salvarTrocaCurta({ ...dados, chatId: destino, ehGrupo: false, foiChamado: true }, corpo);
  definirPendente(ultimosPV, chavePendente(dados), {
    trecho: String(pacote.resto || pacote.assunto || corpo).slice(0, 600),
    criadoEm: Date.now()
  });
  return destino;
}

// Aceite/recusa de oferta e pedido direto de PV. Retorna true se tratou.
async function tratarPedidoPV(sock, dados, msgOriginal, pendente, chave, concluirAmpulheta) {
  // "O que voce mandou no PV?": responde com o registro do envio, nunca
  // cai em resumo de estudo nem inventa conteudo.
  if (pvMod.perguntaSobrePV(dados.texto)) {
    const ultimo = ultimosPV.get(chave);
    let resposta;
    if (ultimo && !pendenteExpirou(ultimo) && ultimo.trecho) {
      resposta = 'Mandei a continuação da conversa no seu PV: "' +
        String(ultimo.trecho).replace(/\s+/g, ' ').slice(0, 300) + '"' +
        (dados.ehGrupo ? pvMod.DEBOCHE : pvMod.EMOJI_PV);
    } else {
      resposta = 'Não tenho registro recente de ter mandado algo no seu PV. Se quiser, pede que eu mando.' +
        (dados.ehGrupo ? pvMod.DEBOCHE : pvMod.EMOJI_PV);
    }
    salvarTrocaCurta(dados, resposta);
    await responder(sock, dados, resposta, msgOriginal);
    await concluirAmpulheta();
    return true;
  }
  const pendPV = pendentePVValido(chave);
  const pedidoDireto = !!dados.mandaNoPV;

  if (!dados.ehGrupo) {
    if (pedidoDireto) {
      await responder(sock, dados, pvMod.MENSAGENS.jaNoPV, msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    return false;
  }

  if (pendPV && pvMod.recusaPV(dados.texto) && !pedidoDireto) {
    apagarPendente(pendentesPV, chave);
    if (pvMod.continuaAqui(dados.texto) && pendente && pendente.resto) {
      const r = await continuarResposta(sock, { ...dados, mandaNoPV: false }, pendente, msgOriginal);
      if (r.fim || r.expirado || r.parado || r.semPendente) apagarPendente(pendentes, chave);
      else if (r.pendenteAtualizado) definirPendente(pendentes, chave, r.pendenteAtualizado);
    } else {
      await responder(sock, dados, pvMod.MENSAGENS.recusaAck, msgOriginal);
    }
    await concluirAmpulheta();
    return true;
  }

  const aceite = pendPV && pvMod.aceitePV(dados.texto);
  if (!aceite && !pedidoDireto) return false;

  // Pedido direto sem oferta previa: registra antes de enviar, para uma
  // falha poder ser tentada de novo com um "sim".
  const pacDireto = pacotePV(dados, null, pendente);
  const oferta = pendPV || {
    chatId: dados.chatId,
    remetente: dados.remetente,
    nome: dados.nomeRemetente || 'participante',
    contexto: contextoAssuntoPV(dados, pacDireto),
    citada: pacDireto.citada.slice(0, 3000),
    assunto: pacDireto.assunto,
    pedido: pacDireto.pedido.slice(0, 300),
    resto: pacDireto.resto,
    criadoEm: Date.now()
  };
  if (!pendPV) definirPendente(pendentesPV, chave, oferta);

  try {
    await enviarContinuacaoPV(sock, dados, oferta, pendente);
  } catch (e) {
    if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-pv', e, { fatal: true });
    await responder(sock, dados, pvMod.MENSAGENS.falhaGrupo, msgOriginal);
    await concluirAmpulheta();
    return true; // Pendente fica: pode tentar de novo
  }
  apagarPendente(pendentesPV, chave);
  if (pendente) apagarPendente(pendentes, chave); // Resto inteiro foi pro PV
  await responder(sock, dados, pvMod.MENSAGENS.confirmacaoGrupo, msgOriginal);
  await concluirAmpulheta();
  return true;
}
}

module.exports = { criarFluxoPV };
