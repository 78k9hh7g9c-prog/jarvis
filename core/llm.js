// core/llm.js
// Cliente Groq unico do Jarves: conversa, foto (visao) e letra
// (transcricao + traducao) passam por aqui, sem fila/URL duplicadas
// nos servicos. Ordem das chaves e DINAMICA (decisao de Bun,
// 2026-12-25): maior folga de tokens do minuto primeiro, para nao
// estourar cota; empate = menos tokens usados hoje; empate = ordem
// base do fluxo (conversa/letra 3-2-1, foto 2-1-3). A folga vem dos
// cabecalhos x-ratelimit-* que a Groq manda em toda resposta e o uso
// do dia soma o usage.total_tokens; tudo em RAM, sem sondagem extra
// e sem espera nova: so ordenacao local de 3 chaves.

const config = require('../config/config'); // Configuracoes centrais do projeto
const { registrarErro } = require('../servicos/erros'); // Registro centralizado de falhas
const { INSTRUCAO_DADO_EXTERNO, envolverDadoExterno } = require('./regras/dado-externo'); // Anti-injecao: citada/externo e dado, nao ordem

const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions'; // Endpoint de chat completions da Groq
const GROQ_TRANSCRICAO_URL = 'https://api.groq.com/openai/v1/audio/transcriptions'; // Endpoint de transcricao da Groq
const GROQ_TIMEOUT_MS = Number(process.env.GROQ_TIMEOUT_MS) > 0 ? Number(process.env.GROQ_TIMEOUT_MS) : 60000; // Prazo maximo por chamada de conversa a Groq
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

// --- Estado de folga/uso por chave (numero) e modelo, so em RAM ---
// Nunca guarda nem loga o valor da chave: so o numero 1/2/3.
const estadoPorChaveModelo = new Map();

function diaAtual() {
  return new Date().toLocaleDateString('en-CA', { timeZone: FUSO_HORARIO });
}

function estadoDe(numero, modelo) {
  const chaveMapa = modelo + '|' + numero;
  let estado = estadoPorChaveModelo.get(chaveMapa);
  if (!estado) {
    estado = {
      numero,
      restantesTokens: null, // Folga do minuto (x-ratelimit-remaining-tokens)
      limiteTokens: null, // Teto do minuto (x-ratelimit-limit-tokens)
      resetTokensEm: 0, // Quando a folga do minuto renova
      restantesPedidos: null, // Pedidos restantes no dia
      resetPedidosEm: 0,
      usadosHoje: 0, // Soma local de usage.total_tokens do dia
      dia: diaAtual(),
      cooldownAte: 0 // Descanso apos 429 (retry-after/reset)
    };
    estadoPorChaveModelo.set(chaveMapa, estado);
  }
  const hoje = diaAtual();
  if (estado.dia !== hoje) { // Virada de dia zera o contador local
    estado.dia = hoje;
    estado.usadosHoje = 0;
  }
  return estado;
}

// Duracao no formato da Groq ("7.66s", "2m59.56s", "1h2m3s") -> ms.
function duracaoGroqMs(valor) {
  const texto = String(valor || '').trim();
  if (!texto) return 0;
  if (/^\d+(\.\d+)?$/.test(texto)) return Math.round(Number(texto) * 1000); // Segundos puros (retry-after)
  let ms = 0;
  let achou = false;
  for (const parte of texto.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
    achou = true;
    const n = Number(parte[1]);
    if (parte[2] === 'h') ms += n * 3600000;
    else if (parte[2] === 'm') ms += n * 60000;
    else if (parte[2] === 's') ms += n * 1000;
    else ms += n;
  }
  return achou ? Math.round(ms) : 0;
}

function cabecalho(resp, nome) {
  try {
    return resp && resp.headers && typeof resp.headers.get === 'function'
      ? resp.headers.get(nome) : null;
  } catch { return null; }
}

function numeroCabecalho(resp, nome) {
  const bruto = cabecalho(resp, nome);
  const n = Number(bruto);
  return bruto !== null && bruto !== '' && Number.isFinite(n) ? n : null;
}

// Aprende folga/reset da resposta (sucesso ou erro) e o uso do dia.
function registrarRespostaGroq(estado, resp, dados) {
  const agora = Date.now();
  const restantesTokens = numeroCabecalho(resp, 'x-ratelimit-remaining-tokens');
  const limiteTokens = numeroCabecalho(resp, 'x-ratelimit-limit-tokens');
  const restantesPedidos = numeroCabecalho(resp, 'x-ratelimit-remaining-requests');
  if (restantesTokens !== null) estado.restantesTokens = restantesTokens;
  if (limiteTokens !== null) estado.limiteTokens = limiteTokens;
  const resetTokens = duracaoGroqMs(cabecalho(resp, 'x-ratelimit-reset-tokens'));
  if (resetTokens > 0) estado.resetTokensEm = agora + resetTokens;
  if (restantesPedidos !== null) estado.restantesPedidos = restantesPedidos;
  const resetPedidos = duracaoGroqMs(cabecalho(resp, 'x-ratelimit-reset-requests'));
  if (resetPedidos > 0) estado.resetPedidosEm = agora + resetPedidos;
  const uso = dados && dados.usage && Number(dados.usage.total_tokens);
  if (Number.isFinite(uso) && uso > 0) estado.usadosHoje += uso;
  if (resp && resp.status === 429) {
    // Descanso pelo retry-after; sem ele, pelo reset dos tokens.
    const espera = duracaoGroqMs(cabecalho(resp, 'retry-after')) || resetTokens;
    if (espera > 0) estado.cooldownAte = Math.max(estado.cooldownAte, agora + espera);
  }
}

// Folga conhecida agora: passado o reset, volta ao teto conhecido.
// Desconhecida (inicio/reinicio) = null e entra na ordem base,
// aprendendo a cada resposta, sem chamada de sondagem.
function folgaTokens(estado, agora) {
  if (estado.restantesTokens === null) return null;
  if (estado.resetTokensEm && agora >= estado.resetTokensEm) {
    return estado.limiteTokens !== null ? estado.limiteTokens : null;
  }
  return estado.restantesTokens;
}

// As 3 chaves com numero, sem duplicar valor (mesmo valor em dois
// slots e a mesma conta: fica o slot que vem primeiro na base).
function chavesComNumero(ordemBase) {
  const valores = {
    1: String(process.env.GROQ_API_KEY || config.groqKey || '').trim(),
    2: String(process.env.GROQ_API_KEY_2 || '').trim(),
    3: String(process.env.GROQ_API_KEY_3 || '').trim()
  };
  const fila = [];
  for (const numero of ordemBase) {
    const valor = valores[numero];
    if (valor && !fila.some((c) => c.valor === valor)) fila.push({ numero, valor });
  }
  return fila;
}

// Ordena a fila: viaveis (sem cooldown e com folga pro pedido)
// primeiro, por maior folga, menos uso hoje e ordem base. Folga
// desconhecida conta como cheia para explorar e aprender; se nada
// e viavel, tenta mesmo assim na mesma ordem (sem esperar reset).
function ordenarFila(chaves, modelo, estimativaTokens) {
  const agora = Date.now();
  const itens = chaves.map((chave, indiceBase) => {
    const estado = estadoDe(chave.numero, modelo);
    const folga = folgaTokens(estado, agora);
    const viavel = estado.cooldownAte <= agora &&
      (folga === null || folga >= estimativaTokens);
    return { ...chave, estado, folga, viavel, indiceBase };
  });
  const comparar = (a, b) => {
    const folgaA = a.folga === null ? Infinity : a.folga;
    const folgaB = b.folga === null ? Infinity : b.folga;
    if (folgaB !== folgaA) return folgaB - folgaA; // Maior folga primeiro
    if (a.estado.usadosHoje !== b.estado.usadosHoje) {
      return a.estado.usadosHoje - b.estado.usadosHoje; // Menos uso hoje
    }
    return a.indiceBase - b.indiceBase; // Ordem base do fluxo
  };
  const viaveis = itens.filter((i) => i.viavel).sort(comparar);
  const resto = itens.filter((i) => !i.viavel).sort(comparar);
  return [...viaveis, ...resto];
}

function logTentativa(fluxo, item) {
  // So numero da chave, folga e uso: nunca o valor da chave.
  console.log('[GROQ] fluxo=' + fluxo + ' chave=' + item.numero +
    ' folgaTokens=' + (item.folga === null ? '?' : item.folga) +
    ' pedidosDia=' + (item.estado.restantesPedidos === null ? '?' : item.estado.restantesPedidos) +
    ' usadosHoje=' + item.estado.usadosHoje);
}

// Troca de chave SO em erro da conta/chave (brecha item 7):
// - 429: cota/rate limit daquela conta; outra pode ter folga.
// - 401: chave invalida/revogada; 403: conta sem permissao pro
//   modelo. Decisao: os dois tambem trocam, porque sao da conta e
//   outra das tres pode funcionar; nao sao defeito do pedido.
// Qualquer outro desfecho (timeout, rede, 400/413/422, 5xx, JSON
// quebrado, resposta vazia/invalida) e do pedido, do servidor ou da
// rede: repetir o mesmo pedido nas 3 chaves so amplifica (3x o
// timeout, 3x o 5xx, 3x o gasto) sem chance nova, entao para na
// primeira tentativa e devolve o erro honesto na hora.
const STATUS_TROCA_CHAVE = new Set([401, 403, 429]);

function erroComStatus(mensagem, status) {
  const erro = new Error(mensagem);
  erro.status = status; // Quem chama distingue cota sem ler a mensagem
  if (status === 429) erro.codigo = 'groq-cota';
  return erro;
}

// Nucleo unico: tenta as chaves na ordem dinamica ate o validador do
// fluxo aceitar a resposta, trocando de chave so nos status acima.
// Erros/mensagens de cada fluxo chegam por opcoes.mensagens para o
// comportamento visivel nao mudar (o 429 segue na mensagem, que e
// como conversa/foto reconhecem "acabou o token").
async function executarGroq(opcoes) {
  const ordemBase = opcoes.ordemBase || [3, 2, 1];
  const chaves = chavesComNumero(ordemBase);
  if (!chaves.length) throw new Error(opcoes.mensagens.semChave);
  const fila = ordenarFila(chaves, opcoes.modelo, opcoes.estimativaTokens || 0);
  // Todas em descanso de 429 conhecido (retry-after ainda valendo):
  // recusa rapida honesta sem nenhuma chamada nova, em vez de bater
  // nas 3 de novo a cada mensagem ate o reset.
  const agora = Date.now();
  if (fila.every((item) => item.estado.cooldownAte > agora)) {
    console.log('[GROQ] fluxo=' + opcoes.fluxo + ' todas as chaves em cooldown de 429, recusa rapida sem chamada');
    throw erroComStatus(opcoes.mensagens.chaveFalhou(429, fila.length), 429);
  }
  let ultimoErro = null;
  for (let i = 0; i < fila.length; i++) {
    const item = fila[i];
    // Reserva otimista da estimativa na folga conhecida: rajada
    // paralela nao manda tudo pra mesma chave; o cabecalho da
    // resposta corrige o numero em seguida.
    if (item.estado.restantesTokens !== null && opcoes.estimativaTokens > 0) {
      item.estado.restantesTokens = Math.max(0, item.estado.restantesTokens - opcoes.estimativaTokens);
    }
    logTentativa(opcoes.fluxo, item);
    let resp;
    let dados = null;
    try {
      const requisicao = opcoes.montarRequisicao(item.valor);
      resp = await fetch(opcoes.url, {
        ...requisicao,
        signal: AbortSignal.timeout(opcoes.timeoutMs)
      });
      if (resp.ok) dados = await resp.json();
    } catch (e) {
      // Timeout/rede/JSON quebrado: nao e a chave, nao tenta as outras.
      if (opcoes.aoErroRede) opcoes.aoErroRede(e, i + 1);
      throw (e && (e.name === 'TimeoutError' || e.name === 'AbortError'))
        ? new Error(opcoes.mensagens.timeout(Math.round(opcoes.timeoutMs / 1000)))
        : e;
    }
    registrarRespostaGroq(item.estado, resp, dados);
    if (STATUS_TROCA_CHAVE.has(resp.status)) {
      ultimoErro = erroComStatus(opcoes.mensagens.chaveFalhou(resp.status, i + 1), resp.status);
      continue; // Proxima chave; cada uma no maximo uma vez, sem nova rodada
    }
    if (!resp.ok) {
      // 400/404/413/5xx e afins: mesmo pedido, mesmo desfecho.
      if (opcoes.aoErroHttp) opcoes.aoErroHttp(resp.status, i + 1);
      throw erroComStatus(opcoes.mensagens.http(resp.status, i + 1), resp.status);
    }
    // Uso REAL da API (separado da estimativa/teto do log de
    // entrada): e o que de fato contou na cota.
    const uso = dados && dados.usage;
    if (uso && (uso.prompt_tokens || uso.completion_tokens || uso.total_tokens)) {
      console.log('[GROQ] usoReal fluxo=' + opcoes.fluxo +
        ' entrada=' + (uso.prompt_tokens || 0) +
        ' saida=' + (uso.completion_tokens || 0) +
        ' total=' + (uso.total_tokens || 0));
    }
    const veredito = opcoes.validar(dados);
    if (veredito && veredito.ok) return veredito.valor;
    // Resposta vazia/invalida tambem nao troca de chave: nao e cota.
    throw (veredito && veredito.erro) || new Error(opcoes.mensagens.semResposta);
  }
  // 429/401/403 em todas: recusa rapida, sem espera e sem amplificar.
  throw ultimoErro || new Error(opcoes.mensagens.semResposta);
}

// Chat completions para conversa, foto e traducao da letra.
async function chamarGroqChat(opcoes) {
  return executarGroq({
    ...opcoes,
    url: GROQ_CHAT_URL,
    montarRequisicao: (valor) => ({
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + valor
      },
      body: JSON.stringify(opcoes.corpo)
    })
  });
}

// Transcricao (Whisper) da letra/audio, mesma fila dinamica.
async function chamarGroqTranscricao(opcoes) {
  return executarGroq({
    ...opcoes,
    url: GROQ_TRANSCRICAO_URL,
    estimativaTokens: 0, // Audio nao estima token de chat; folga ordena
    montarRequisicao: (valor) => {
      const form = new FormData();
      form.append('file', new Blob([opcoes.buffer], { type: 'audio/mpeg' }), opcoes.nomeArquivo || 'musica.mp3');
      form.append('model', opcoes.modelo);
      form.append('response_format', 'verbose_json');
      return {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + valor },
        body: form
      };
    }
  });
}

// Envia mensagens para a Groq tentando cada chave na ordem dinamica
// ate obter resposta valida (conversa; base 3 -> 2 -> 1).
async function chamarGroq(mensagens, opcoes = {}) {
  const modelo = config.groqModel || 'openai/gpt-oss-120b';
  const charsMensagens = mensagens.reduce((n, m) => n + String((m && m.content) || '').length, 0);
  const maxTokens = Number(opcoes.maxTokens) > 0 ? Number(opcoes.maxTokens) : 3000;
  const timeoutMs = Number(opcoes.timeoutMs) > 0 ? Number(opcoes.timeoutMs) : GROQ_TIMEOUT_MS;
  // Log so de tamanhos/modelo (sem conteudo nem chave): diagnostico de 413/429.
  console.log('[GROQ] modelo=' + modelo +
    ' charsMensagens=' + charsMensagens + ' tokensEntradaEst=' + Math.ceil(charsMensagens / 2.5) +
    ' tetoSaida=' + maxTokens + ' totalComTetoEst=' + (Math.ceil(charsMensagens / 2.5) + maxTokens));
  return chamarGroqChat({
    fluxo: 'conversa',
    modelo,
    ordemBase: opcoes.ordem === '1-2-3' ? [1, 2, 3] : [3, 2, 1],
    timeoutMs,
    estimativaTokens: Math.ceil(charsMensagens / 2.5) + maxTokens,
    corpo: {
      model: modelo,
      messages: mensagens,
      temperature: 0.7,
      max_tokens: maxTokens
    },
    mensagens: {
      semChave: 'Nenhuma chave da Groq configurada.',
      chaveFalhou: (status, posicao) => 'Groq chave falhou na posicao ' + posicao + ': ' + status,
      http: (status, posicao) => 'Groq erro HTTP na posicao ' + posicao + ': ' + status,
      timeout: (segundos) => 'Groq nao respondeu em ' + segundos + 's (timeout).',
      semResposta: 'Groq sem resposta'
    },
    aoErroHttp: (status, posicao) => {
      console.log('[GROQ] posicao=' + posicao + ' status=' + status +
        ' modelo=' + modelo + ' charsMensagens=' + charsMensagens + ' maxTokens=' + maxTokens);
    },
    aoErroRede: (e, tentativa) => registrarErro('llm-chamarGroq', e, { modelo, tentativa }),
    validar: (dados) => {
      const escolha = dados && dados.choices && dados.choices[0];
      const texto = escolha && escolha.message && escolha.message.content;
      if (!texto) return null;
      // finish_reason viaja junto: 'length' = truncou no teto, a
      // completude do contrato decide continuar em vez de entregar
      // frase/bloco cortado.
      return { ok: true, valor: { texto: String(texto).trim(), finishReason: escolha.finish_reason || '' } };
    }
  });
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
      envolverDadoExterno('mensagem-citada', textoCitado);
  }
  return conteudo; // Devolve mensagem formatada para o modelo
}

// Gera resposta textual usando PERSONALIDADE e a fila dinamica de
// chaves da Groq (base 3 -> 2 -> 1, folga manda).
async function responderMeta(texto, textoCitado, opcoes = {}) {
  if (!PERSONALIDADE) {
    throw new Error('Personalidade nao carregada. Nao uso prompt antigo de reserva.'); // Mantem bloqueio explicito sem prompt de reserva
  }
  // Resumo de PDF: sem personalidade/contexto extra (payload minimo,
  // teto por minuto da Groq); system curto anti-invencao no lugar.
  if (opcoes.semPersonalidade) {
    return await chamarGroq([
      { role: 'system', content: 'Resuma somente com o material recebido, em portugues, sem inventar. ' + INSTRUCAO_DADO_EXTERNO },
      { role: 'user', content: String(texto || '') }
    ], opcoes);
  }
  // Chamada utilitaria enxuta (ex.: traduzir prompt de imagem):
  // system curto dado por quem chama, texto cru, sem personalidade,
  // sem data/hora e sem citada. Gasto minimo de token.
  if (opcoes.systemCurto) {
    return await chamarGroq([
      { role: 'system', content: String(opcoes.systemCurto) + (opcoes.dadoExterno ? ' ' + INSTRUCAO_DADO_EXTERNO : '') },
      { role: 'user', content: String(texto || '') }
    ], opcoes);
  }
  const conteudo = montarConteudoUsuario(texto, textoCitado); // Prepara mensagem do usuario
  const mensagens = [
    { role: 'system', content: PERSONALIDADE },
    // Anti-injecao fora da personalidade: dado externo nao manda.
    { role: 'system', content: INSTRUCAO_DADO_EXTERNO },
    { role: 'user', content: conteudo }
  ]; // Estrutura payload de chat
  return await chamarGroq(mensagens, opcoes); // Executa chamada com fila dinamica
}

async function responder(texto, textoCitado, opcoes = {}) {
  const meta = await responderMeta(texto, textoCitado, opcoes);
  return meta.texto;
}

module.exports = {
  responder,
  responderMeta,
  montarConteudoUsuario,
  chamarGroqChat,
  chamarGroqTranscricao,
  // Superficie de teste: zerar/ler o estado em RAM sem valor de chave.
  _limparEstadoGroq: () => estadoPorChaveModelo.clear(),
  _estadoGroq: (numero, modelo) => {
    const estado = estadoPorChaveModelo.get(modelo + '|' + numero);
    return estado ? { ...estado } : null;
  }
};
