// core/llm.js
// Camada de resposta textual via Groq com rotacao de chaves (chave 3 primeiro, depois chave 2 e chave 1).

const config = require('../config/config'); // Configuracoes centrais do projeto
const { registrarErro } = require('../servicos/erros'); // Registro centralizado de falhas

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions'; // Endpoint de chat completions da Groq
const GROQ_TIMEOUT_MS = Number(process.env.GROQ_TIMEOUT_MS) > 0 ? Number(process.env.GROQ_TIMEOUT_MS) : 60000; // Prazo maximo por chamada a Groq
const FUSO_HORARIO = 'America/Recife'; // Fuso horario padrao de operacao

let PERSONALIDADE = ''; // Instrucao de personalidade carregada externamente
try {
  const p = require('./personalidade'); // Carrega modulo de personalidade sem duplicar regras aqui
  PERSONALIDADE = p.PROMPT_SISTEMA || p.PERSONALIDADE || ''; // Aceita nome novo ou legado exportado
} catch (e) {
  registrarErro('llm-personalidade-nao-carregou', e, {}); // Registra falha ao carregar personalidade
  PERSONALIDADE = ''; // Mantem vazio sem usar prompt antigo escondido
}

// Retorna data e hora atuais formatadas em portugues no fuso America/Recife
function pegarDataAtual() {
  return new Date().toLocaleString('pt-BR', {
    timeZone: FUSO_HORARIO,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }); // Formata data e hora locais
}

// Monta a lista de chaves da Groq priorizando GROQ_API_KEY_3, depois GROQ_API_KEY_2 e GROQ_API_KEY
function obterChavesGroqOrdenadas(ordem = '3-2-1') {
  const k1 = String(process.env.GROQ_API_KEY || config.groqKey || '').trim(); // Chave 1
  const k2 = String(process.env.GROQ_API_KEY_2 || '').trim(); // Chave 2
  const k3 = String(process.env.GROQ_API_KEY_3 || '').trim(); // Chave 3
  const extras = Array.isArray(config.groqKeys) ? config.groqKeys.map((k) => String(k || '').trim()) : []; // Chaves adicionais configuradas

  const baseOrdem = ordem === '1-2-3' ? [k1, k2, k3] : [k3, k2, k1]; // Define ordem principal solicitada
  const fila = []; // Lista final sem duplicatas
  for (const chave of [...baseOrdem, ...extras]) {
    if (chave && !fila.includes(chave)) {
      fila.push(chave); // Preserva ordem estrita de prioridade
    }
  }
  return fila; // Devolve chaves prontas para rotacao
}

// Envia mensagens para a Groq tentando cada chave na ordem definida ate obter resposta valida
async function chamarGroq(mensagens, opcoes = {}) {
  const chaves = obterChavesGroqOrdenadas(opcoes.ordem || '3-2-1'); // Obtem fila priorizada de chaves
  if (!chaves.length) {
    throw new Error('Nenhuma chave da Groq configurada.'); // Falha clara quando nao ha credencial
  }

  const charsMensagens = mensagens.reduce((n, m) => n + String((m && m.content) || '').length, 0);
  const maxTokens = Number(opcoes.maxTokens) > 0 ? Number(opcoes.maxTokens) : 3000;
  // Log so de tamanhos/modelo (sem conteudo nem chave): diagnostico de 413/429.
  console.log('[GROQ] modelo=' + (config.groqModel || 'openai/gpt-oss-120b') +
    ' charsMensagens=' + charsMensagens + ' tokensEst=' + Math.ceil(charsMensagens / 2.5) +
    ' maxTokens=' + maxTokens + ' totalEst=' + (Math.ceil(charsMensagens / 2.5) + maxTokens));
  let ultimoErro = null; // Guarda ultimo erro ocorrido durante a rotacao
  for (let i = 0; i < chaves.length; i++) {
    const chave = chaves[i]; // Seleciona chave atual da fila
    try {
      const res = await fetch(GROQ_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + chave
        },
        body: JSON.stringify({
          model: config.groqModel || 'openai/gpt-oss-120b',
          messages: mensagens,
          temperature: 0.7,
          max_tokens: maxTokens
        }),
        signal: AbortSignal.timeout(GROQ_TIMEOUT_MS) // Nao trava a conversa se a Groq pendurar
      }); // Envia requisicao ao endpoint da Groq

      if (res.status === 401 || res.status === 429) {
        ultimoErro = new Error('Groq chave falhou na posicao ' + (i + 1) + ': ' + res.status); // Registra falha de autenticacao ou limite de tokens
        continue; // Passa para a proxima chave (ex.: da chave 3 para a chave 2)
      }

      if (!res.ok) {
        console.log('[GROQ] posicao=' + (i + 1) + ' status=' + res.status +
          ' modelo=' + (config.groqModel || 'openai/gpt-oss-120b') + ' charsMensagens=' + charsMensagens + ' maxTokens=' + maxTokens);
        ultimoErro = new Error('Groq erro HTTP na posicao ' + (i + 1) + ': ' + res.status); // Registra erro HTTP da resposta
        continue; // Tenta proxima chave disponivel
      }

      const data = await res.json(); // Decodifica payload JSON
      const escolha = data && data.choices && data.choices[0];
      const texto = escolha && escolha.message && escolha.message.content;
      if (texto) {
        // finish_reason viaja junto: 'length' = truncou no teto, a
        // completude do contrato decide continuar em vez de entregar
        // frase/bloco cortado.
        return { texto: String(texto).trim(), finishReason: escolha.finish_reason || '' };
      }
    } catch (e) {
      registrarErro('llm-chamarGroq', e, { modelo: config.groqModel, tentativa: i + 1 }); // Registra falha de rede, timeout ou parse
      ultimoErro = (e && (e.name === 'TimeoutError' || e.name === 'AbortError'))
        ? new Error('Groq nao respondeu em ' + Math.round(GROQ_TIMEOUT_MS / 1000) + 's (timeout).')
        : e; // Timeout vira erro recuperavel: tenta a proxima chave
      continue; // Tenta proxima chave da fila
    }
  }

  throw ultimoErro || new Error('Groq sem resposta'); // Propaga erro caso todas as chaves falhem
}

// Monta o conteudo do usuario com data/hora atual e texto citado opcional sem alterar regras
function montarConteudoUsuario(texto, textoCitado) {
  const pergunta = String(texto || '').trim() || 'Oi'; // Garante texto minimo quando vazio
  const dataAtual = pegarDataAtual(); // Captura momento atual em America/Recife
  let conteudo = '[Data e hora atual: ' + dataAtual + ']\n' + pergunta; // Injeta contexto temporal no inicio
  if (textoCitado) {
    // Citada integral e o assunto da pergunta curta: resolve por ela,
    // nunca pede pra repetir titulo/assunto que ja esta na citada.
    conteudo += '\n\nMensagem citada integral (e sobre ela que a pessoa pergunta; ' +
      'resolva a pergunta por este conteudo e nunca peca pra repetir titulo ou assunto):\n' +
      textoCitado;
  }
  return conteudo; // Devolve mensagem formatada para o modelo
}

// Gera resposta textual usando PERSONALIDADE e a fila de chaves da Groq (padrao 3 -> 2 -> 1)
async function responderMeta(texto, textoCitado, opcoes = {}) {
  if (!PERSONALIDADE) {
    throw new Error('Personalidade nao carregada. Nao uso prompt antigo de reserva.'); // Mantem bloqueio explicito sem prompt de reserva
  }
  // Resumo de PDF: sem personalidade/contexto extra (payload minimo,
  // teto por minuto da Groq); system curto anti-invencao no lugar.
  if (opcoes.semPersonalidade) {
    return await chamarGroq([
      { role: 'system', content: 'Resuma somente com o material recebido, em portugues, sem inventar.' },
      { role: 'user', content: String(texto || '') }
    ], opcoes);
  }
  const conteudo = montarConteudoUsuario(texto, textoCitado); // Prepara mensagem do usuario
  const mensagens = [
    { role: 'system', content: PERSONALIDADE },
    { role: 'user', content: conteudo }
  ]; // Estrutura payload de chat
  return await chamarGroq(mensagens, opcoes); // Executa chamada com rotacao de chaves
}

async function responder(texto, textoCitado, opcoes = {}) {
  const meta = await responderMeta(texto, textoCitado, opcoes);
  return meta.texto;
}

module.exports = { responder, responderMeta, montarConteudoUsuario };
