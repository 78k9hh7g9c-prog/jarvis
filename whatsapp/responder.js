// whatsapp/responder.js
// Entrega a resposta no WhatsApp sem poluir grupo, controlando continuação, PV, áudio e correções.

const fs = require('fs'); // Módulo nativo para ler arquivos de áudio do disco
const pessoasUtil = require('./pessoas'); // Mencao de verdade e rede contra LID cru
const pvMod = require('../core/conversa/pv');
const segmentos = require('../linguagens/segmentos'); // Mensagens prontas de PV (com deboche)
const { normalizar } = require('../core/texto'); // Canonica: sem pontuacao

const TEMPO_PENDENTE = 5 * 60 * 60 * 1000; // Validade de 5 horas para respostas pendentes de continuação
const LIMITE_MSG = 3500; // Limite máximo de caracteres por mensagem enviada
const LIMITE_PRIMEIRO_GRUPO = 1000; // Limite inicial em grupo quando o usuário não pediu resposta longa

// Verifica se o usuário pediu para encerrar uma continuação pendente
function devePararContinuacao(texto) {
  const t = normalizar(texto); // Normaliza o texto recebido
  if (!t) return false; // Texto vazio não encerra continuação
  if (t.includes('continua') || t.includes('manda no pv') || t.includes('manda no privado') || t.includes('ler mais')) return false; // Preserva pedidos explícitos de continuação
  const paradas = [
    'obrigado', 'obrigada', 'valeu', 'ja entendi', 'pode parar',
    'ja deu', 'chega', 'ja esta bom', 'entendi obrigado', 'entendi obrigada'
  ]; // Expressões de encerramento
  return paradas.includes(t); // Retorna verdadeiro se o texto exato for uma expressão de parada
}

// Identifica se a mensagem tenta corrigir o que foi dito ou entendido antes
function ehCorrecao(texto) {
  const t = normalizar(texto); // Normaliza o texto para checagem
  if (!t) return false; // Texto vazio não é correção
  return t.includes('eu quis dizer') ||
    t.includes('eu queria dizer') ||
    t.includes('corrigindo') ||
    t.includes('na verdade eu queria') ||
    t.includes('na verdade foi') ||
    t.includes('era isso que eu queria') ||
    t.includes('o que eu queria era') ||
    t.includes('nao era isso') ||
    t.includes('nao foi isso') ||
    t.includes('voce entendeu errado') ||
    t.includes('entendeu errado') ||
    t.includes('nao e isso') ||
    t.includes('nao e assim') ||
    t.includes('nao e esse') ||
    t.includes('nao era esse'); // Checa marcadores de correção
}

// Extrai o trecho corrigido após o marcador de correção, ou devolve o texto original
function extrairCorrecao(texto) {
  const original = String(texto || ''); // Preserva capitalização e pontuação originais
  const t = original.toLowerCase(); // Versão minúscula para localizar o marcador
  const marcadores = [
    'eu quis dizer', 'eu queria dizer', 'corrigindo', 'na verdade eu queria',
    'na verdade foi', 'era isso que eu queria', 'o que eu queria era',
    'nao era isso', 'nao foi isso', 'voce entendeu errado', 'entendeu errado'
  ]; // Marcadores usados para cortar o prefixo
  for (const m of marcadores) {
    const idx = t.indexOf(m); // Procura posição do marcador
    if (idx >= 0) {
      let resto = original.slice(idx + m.length).trim(); // Pega o conteúdo após o marcador
      resto = resto.replace(/^[:,\- ]+/, '').trim(); // Remove separadores iniciais após o marcador
      if (resto) return resto; // Retorna o trecho corrigido se houver conteúdo
      return original; // Fallback para o texto original se ficar vazio
    }
  }
  return original; // Retorna texto original se nenhum marcador casar
}

// Indica se um objeto pendente já ultrapassou o tempo limite de 5 horas
function pendenteExpirou(pendente) {
  if (!pendente || !pendente.criadoEm) return true; // Considera expirado se faltar pendente ou data de criação
  return (Date.now() - Number(pendente.criadoEm)) > TEMPO_PENDENTE; // Compara tempo decorrido contra 5h
}

// Divide respeitando o contrato de saida: nunca corta dentro de bloco
// protegido (codigo/LaTeX) nem no meio de frase. Bloco maior que o
// limite sozinho e fatiado por linhas, fechando e reabrindo a cerca.
function dividirTexto(texto, limite = LIMITE_MSG) {
  const t = String(texto || '');
  if (t.length <= limite) return [t];
  const unidades = [];
  for (const seg of segmentos.dividirSegmentos(t)) {
    if (seg.tipo === 'codigo') {
      const bloco = '```\n' + seg.conteudo + '\n```';
      if (bloco.length <= limite) { unidades.push(bloco); continue; }
      let atual = [];
      for (const linha of seg.conteudo.split('\n')) {
        const candidato = '```\n' + [...atual, linha].join('\n') + '\n```';
        if (candidato.length > limite && atual.length) {
          unidades.push('```\n' + atual.join('\n') + '\n```');
          atual = [linha];
        } else atual.push(linha);
      }
      if (atual.length) unidades.push('```\n' + atual.join('\n') + '\n```');
      continue;
    }
    if (seg.tipo !== 'texto') { unidades.push(seg.conteudo); continue; }
    // Texto: unidades por paragrafo, depois por frase.
    for (const paragrafo of seg.conteudo.split(/\n\s*\n/)) {
      const p = paragrafo.trim();
      if (!p) continue;
      if (p.length <= limite) { unidades.push(p); continue; }
      const frases = p.split(/(?<=[.!?…])\s+/).filter(Boolean);
      for (const frase of frases) {
        if (frase.length <= limite) { unidades.push(frase); continue; }
        let resto = frase;
        while (resto.length > limite) {
          let corte = resto.lastIndexOf(' ', limite);
          if (corte <= limite * 0.5) corte = limite;
          unidades.push(resto.slice(0, corte).trim());
          resto = resto.slice(corte).trim();
        }
        if (resto) unidades.push(resto);
      }
    }
  }
  const partes = [];
  let atual = '';
  for (const unidade of unidades) {
    const candidato = atual ? atual + '\n\n' + unidade : unidade;
    if (candidato.length <= limite) { atual = candidato; continue; }
    if (atual) partes.push(atual);
    atual = unidade;
  }
  if (atual) partes.push(atual);
  return partes.length ? partes : [t.slice(0, limite)];
}

// Reage à mensagem original com ✅ ao responder
async function reagir(sock, dados, msgOriginal) {
  try {
    if (!sock || !dados || !msgOriginal || !msgOriginal.key) return; // Sai se faltar socket, dados ou chave da mensagem
    await sock.sendMessage(dados.chatId, { react: { text: '✅', key: msgOriginal.key } }); // Envia reação ✅ na mensagem
  } catch {}
}

// PONTO UNICO de envio de midia: o Baileys grava temporario em
// os.tmpdir() ao montar imagem/video/audio/documento (arquivos
// image...-enc/-original); na hospedagem o TMPDIR aponta pra pasta
// que nao existe e todo envio de midia estoura ENOENT (log 19:04,
// formula). Criar a pasta aqui, antes de qualquer midia, pra
// nenhum fluxo esquecer. Texto/reacao nao gravam temporario.
async function enviarMidia(sock, destino, conteudo, opcoes) {
  require('../apis/voz').garantirPastaTemporaria();
  return sock.sendMessage(destino, conteudo, opcoes);
}

// Envia uma mensagem de texto, citando a mensagem original quando informado.
// Toda saida de texto passa pela preparacao de mencoes: "@Nome" de pessoa
// conhecida vira mencao de verdade (mentions) e identificador cru do LLM
// nunca sai no grupo.
async function enviarTextoUnico(sock, destino, texto, msgOriginal, dados) {
  const preparado = await pessoasUtil.prepararTextoComMencoes(sock, texto, dados || {});
  const conteudo = { text: preparado.texto };
  if (preparado.mentions.length) conteudo.mentions = preparado.mentions;
  if (msgOriginal) {
    await sock.sendMessage(destino, conteudo, { quoted: msgOriginal }); // Envia citando a mensagem original
  } else {
    await sock.sendMessage(destino, conteudo); // Envia mensagem simples sem citação
  }
}

// Envia um áudio de voz a partir de caminho de arquivo, Buffer ou URL.
// A voz gera MP3, mas PTT do WhatsApp e OGG/Opus: MP3 rotulado
// ptt:true nao baixa no aparelho. prepararAudioVoz converte e
// declara o formato real (conversao falhou: MP3 tocavel, sem PTT).
async function enviarAudioUnico(sock, destino, audio, msgOriginal) {
  // Baileys grava temporario no TMPDIR ao montar o PTT; na
  // hospedagem a pasta nao existe e estoura ENOENT.
  const vozApi = require('../apis/voz');
  let conteudo; // Payload de áudio para o Baileys
  if (typeof audio === 'string' && fs.existsSync(audio)) {
    conteudo = await vozApi.prepararAudioVoz(fs.readFileSync(audio));
  } else if (Buffer.isBuffer(audio)) {
    conteudo = await vozApi.prepararAudioVoz(audio);
  } else if (typeof audio === 'string') {
    // URL: sem os bytes nao da pra converter nem conferir o
    // formato; audio comum declarado, nunca PTT no escuro.
    conteudo = { audio: { url: audio }, mimetype: 'audio/mpeg', ptt: false };
  } else {
    return false; // Retorna falso se o formato de áudio não for suportado
  }
  await enviarMidia(sock, destino, conteudo,
    msgOriginal ? { quoted: msgOriginal } : undefined); // Audio pelo ponto unico
  return true; // Confirma envio do áudio
}

// Monta o estado de resposta pendente para continuação posterior sem perder o trecho cortado
function criarPendente(textoCompleto, dados, primeiroEnviado, restoExplicito) {
  const todo = String(textoCompleto || ''); // Texto completo original
  const enviado = String(primeiroEnviado || ''); // Trecho já enviado ao usuário
  let resto = typeof restoExplicito === 'string' ? restoExplicito : todo;
  if (typeof restoExplicito !== 'string' && enviado && todo.startsWith(enviado)) {
    resto = todo.slice(enviado.length).trim(); // Preserva exatamente o que sobrou após o corte
  } else if (typeof restoExplicito !== 'string' && enviado) {
    const idx = todo.indexOf(enviado); // Localiza trecho caso tenha sofrido trim inicial
    if (idx >= 0) resto = todo.slice(idx + enviado.length).trim(); // Pega o restante após o trecho enviado
  }
  return {
    resto, // Texto restante para continuar
    todo, // Texto completo original
    criadoEm: Date.now(), // Timestamp de criação para controle das 5h
    chatId: dados.chatId, // Chat onde a resposta foi iniciada
    remetente: dados.remetente, // Remetente que pediu a resposta
    noPV: false // Indica se a continuação já foi movida para o PV
  };
}

// Fluxo principal de resposta: trata correção, parada, escolha de formato, corte de texto longo, áudio e reação
async function responder(sock, dados, resposta, msgOriginal) {
  if (!sock || !dados) return {}; // Retorna vazio se faltar socket ou dados da mensagem
  if (ehCorrecao(dados.texto)) {
    const certo = extrairCorrecao(dados.texto); // Extrai a correção informada
    return { corrigido: true, apagarPendente: true, apagarDaNuvem: true, textoCorrigido: certo }; // Sinaliza correção ao chamador
  }
  if (devePararContinuacao(dados.texto)) {
    return { parado: true }; // Sinaliza encerramento de continuação
  }
  const textoResposta = typeof resposta === 'string' ? resposta : (resposta && resposta.texto) || ''; // Obtém o texto da resposta
  const audioResposta = resposta && resposta.audio; // Obtém áudio opcional da resposta
  if (dados.perguntarSeContinuaEmAudio) {
    await enviarTextoUnico(sock, dados.chatId, 'Quer que eu continue em áudio ou mando em texto?', msgOriginal, dados); // Pergunta formato quando há dúvida de áudio
    return {
      precisaFormato: true,
      respostaPendente: {
        resto: textoResposta,
        todo: textoResposta,
        criadoEm: Date.now(),
        chatId: dados.chatId,
        remetente: dados.remetente,
        noPV: false
      }
    };
  }
  const ehGrupo = dados.ehGrupo; // Identifica se o chat é grupo
  const pediuLongo = dados.tamanhoDesejado === 'longo' || dados.querContinuar; // Verifica se o usuário pediu resposta longa ou continuação
  const textoLongo = textoResposta.length > LIMITE_MSG || (ehGrupo && !pediuLongo && textoResposta.length > LIMITE_PRIMEIRO_GRUPO); // Avalia se precisa dividir/cortar
  if (textoLongo) {
    const limiteInicial = (ehGrupo && !pediuLongo) ? LIMITE_PRIMEIRO_GRUPO : LIMITE_MSG; // Define teto da primeira mensagem
    const partesResposta = dividirTexto(textoResposta, limiteInicial);
    const primeiroEnviado = partesResposta[0]; // Nunca corta dentro de bloco/frase
    const textoPrimeiro = primeiroEnviado + '\n\n' + pvMod.MENSAGENS.ofertaLonga; // Oferta de continuação no chat ou PV; orquestrador registra o pendente de PV ao receber o retorno
    try {
      const usarAudio = !!dados.usarAudio; // Obedece flag definida em leitor.js
      if (usarAudio && audioResposta) {
        await enviarAudioUnico(sock, dados.chatId, audioResposta, msgOriginal); // Envia resposta em áudio
        await reagir(sock, dados, msgOriginal); // Reage com ✅
        return {};
      }
      await enviarTextoUnico(sock, dados.chatId, textoPrimeiro, msgOriginal, dados); // Envia primeira parte em texto
      await reagir(sock, dados, msgOriginal); // Reage com ✅ após envio
    } catch {
      try { await enviarTextoUnico(sock, dados.chatId, 'Aconteceu um erro, fala para minha dona checar o que houve.', msgOriginal, dados); } catch {} // Mensagem genérica de falha ao enviar
      return { erro: true };
    }
    return {
      respostaPendente: criarPendente(textoResposta, dados, primeiroEnviado,
        partesResposta.slice(1).join('\n\n')),
      precisaEscolhaGrupo: true
    }; // Devolve pendência com o restante do texto
  }
  try {
    const usarAudio = !!dados.usarAudio; // Obedece flag definida em leitor.js
    if (usarAudio && audioResposta) {
      await enviarAudioUnico(sock, dados.chatId, audioResposta, msgOriginal); // Envia resposta curta/normal em áudio
    } else {
      await enviarTextoUnico(sock, dados.chatId, textoResposta, msgOriginal, dados); // Envia resposta curta/normal em texto
    }
    await reagir(sock, dados, msgOriginal); // Reage com ✅ após envio
  } catch {
    try { await enviarTextoUnico(sock, dados.chatId, 'Aconteceu um erro, fala para minha dona checar o que houve.', msgOriginal, dados); } catch {} // Mensagem genérica de erro
    return { erro: true };
  }
  return {}; // Finaliza sem pendência
}

// Envia o próximo trecho de uma resposta pendente no chat atual ou no PV do remetente
async function continuarResposta(sock, dados, pendente, msgOriginal) {
  if (!pendente) return { semPendente: true }; // Sem pendência ativa
  if (pendenteExpirou(pendente)) return { expirado: true }; // Pendência venceu após 5h
  if (ehCorrecao(dados.texto)) {
    const certo = extrairCorrecao(dados.texto); // Extrai correção se o usuário corrigiu durante continuação
    return { corrigido: true, apagarPendente: true, apagarDaNuvem: true, textoCorrigido: certo };
  }
  if (devePararContinuacao(dados.texto)) return { parado: true }; // Encerra se usuário pediu para parar
  if (!pendente.resto || pendente.resto.length === 0) return { fim: true }; // Finaliza se não há mais texto restante
  if (dados.duvida) {
    return { manterPendente: true, pendenteAtualizado: pendente }; // Mantém pendência intacta se houver dúvida
  }
  const partes = dividirTexto(pendente.resto, LIMITE_MSG); // Divide o texto restante no limite permitido
  const pedaco = partes[0]; // Próximo bloco a ser enviado
  const restoNovo = partes.slice(1).join('\n\n').trim(); // Texto que ainda restará após este envio
  const textoEnviar = pedaco + (restoNovo ? '\n\n' + pvMod.MENSAGENS.querContinuar : ''); // Pergunta se deve continuar caso ainda haja texto
  if (dados.mandaNoPV) {
    const destino = await pessoasUtil.resolverJidPV(sock, dados); // So telefone resolvido; LID cru nao e destino
    if (!destino) throw new Error('sem destino de PV'); // Quem chama avisa no grupo, sem colar continuacao
    await enviarTextoUnico(sock, destino, textoEnviar, undefined, dados); // Envia no PV sem citar mensagem do grupo
    if (!restoNovo) return { fim: true }; // Encerra pendência se acabou o texto
    return { enviadoNoPV: true, pendenteAtualizado: { ...pendente, resto: restoNovo, noPV: true, criadoEm: pendente.criadoEm } }; // Atualiza pendência marcando envio no PV
  }
  const destino = pendente.noPV ? await pessoasUtil.resolverJidPV(sock, dados) : dados.chatId; // Mantém PV se já tinha ido para o PV, senão usa o chat atual
  if (!destino) throw new Error('sem destino de PV');
  const quoted = pendente.noPV ? undefined : msgOriginal; // Só cita mensagem original quando responde no mesmo chat
  await enviarTextoUnico(sock, destino, textoEnviar, quoted, dados); // Envia próximo bloco
  if (!restoNovo) return { fim: true }; // Encerra pendência quando não há mais resto
  return { enviado: true, pendenteAtualizado: { ...pendente, resto: restoNovo, criadoEm: pendente.criadoEm } }; // Retorna pendência atualizada
}

module.exports = {
  responder,
  continuarResposta,
  enviarTextoUnico,
  enviarMidia,
  devePararContinuacao,
  ehCorrecao,
  extrairCorrecao,
  pendenteExpirou,
  dividirTexto,
  TEMPO_PENDENTE,
  LIMITE_MSG,
  LIMITE_PRIMEIRO_GRUPO
}; // Exporta funções e constante de tempo de pendência
