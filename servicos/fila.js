// servicos/fila.js
// Fila por conversa + rate limit (item 6 das brechas, reaberto pela dona).
//
// Rate limit em janela deslizante, so em RAM (some no restart, sem
// guardar historico de ninguem):
// - teto por pessoa e teto global para trabalho caro (o que entra no
//   orquestrador: LLM, busca, download, transcricao, imagem...);
// - balde separado e bem mais folgado para reacao leve (soReagir):
//   reagir nao consome o orcamento de trabalho caro nem e barrado por
//   ele, mas flood de reacao tambem tem teto e cai em silencio;
// - dona isenta: nao e barrada nem consome o teto global dos outros;
// - tentativa barrada nao consome vaga (flood nao empurra a propria
//   liberacao para frente; parou o flood, a janela abre no prazo);
// - aviso de excesso com cooldown por pessoa E por conversa, para o
//   proprio aviso nao virar spam no grupo.
//
// Fila com limite: pendentes (rodando + esperando) por conversa e no
// total. Fila cheia devolve null e quem chamou decide (index avisa
// curto com cooldown e estorna a vaga do rate limit). Dona nao e
// barrada pela fila cheia, mas o trabalho dela conta como pendente.
//
// Relogio injetavel (opcoes.agora) para teste sem esperar tempo real.

const TIMEOUT_MS = 300000;
const MAX_VISTOS = 10000;

// Limites escolhidos para nao bloquear uso normal: conversa comum e
// poucas chamadas por minuto (resposta leva segundos); flood e ordens
// de grandeza acima disso. 10/min por pessoa = 1 chamada a cada 6s
// sustentada; 50/min global segura o gasto total mesmo com muita
// gente chamando junta. Fila: 6 pendentes na conversa (1 rodando + 5
// esperando) e 30 no total limitam o backlog que vira trabalho caro.
const LIMITES_RATE = {
  janelaMs: 60 * 1000,
  pessoa: 10,
  global: 50,
  reacaoPessoa: 20,
  reacaoGlobal: 100,
  avisoCooldownMs: 60 * 1000,
  filaPorChat: 6,
  filaGlobal: 30
};

const MENSAGEM_RATE_LIMIT = 'Calma aí, muita coisa de uma vez. Espera um pouquinho e tenta de novo. 🙄';

// --- Dedupe de mensagem entregue duas vezes pelo Baileys ---
const jaVistos = new Set();

function jaProcessou(messageId) {
  if (!messageId) return false;
  if (jaVistos.has(messageId)) return true;
  // Teto de memoria: flood de ids distintos nao cresce sem fim.
  // Expulsa o mais antigo (Set guarda ordem de insercao); no pior
  // caso uma duplicata bem velha seria reprocessada, nunca OOM.
  if (jaVistos.size >= MAX_VISTOS) {
    jaVistos.delete(jaVistos.values().next().value);
  }
  jaVistos.add(messageId);
  // unref: o timer de limpeza nao segura o processo vivo sozinho.
  setTimeout(() => jaVistos.delete(messageId), TIMEOUT_MS).unref();
  return false;
}

// --- Identidade da pessoa para o teto por pessoa ---
// A mesma pessoa chega como telefone (@s.whatsapp.net), LID (@lid) e
// alternativos (participantAlt/remetenteAlt). Prefere o telefone de
// qualquer campo, para alternar LID/telefone nao dobrar o orcamento.
// Sem telefone, usa o LID; sem nada, a conversa (ainda limitado).
function chavePessoa(dados) {
  const d = dados || {};
  const candidatos = [d.participantAlt, d.remetenteAlt, d.participant, d.remetente, d.quem]
    .filter(Boolean)
    .map(String);
  for (const c of candidatos) {
    if (c.endsWith('@s.whatsapp.net')) {
      const numero = c.split('@')[0].split(':')[0].replace(/\D/g, '').replace(/^00/, '');
      if (numero) return 'tel:' + numero;
    }
  }
  for (const c of candidatos) {
    const id = c.split('@')[0].split(':')[0];
    if (id) return (c.endsWith('@lid') ? 'lid:' : 'id:') + id;
  }
  if (d.chatId && String(d.chatId).endsWith('@s.whatsapp.net')) {
    return 'tel:' + String(d.chatId).split('@')[0].split(':')[0].replace(/\D/g, '').replace(/^00/, '');
  }
  return 'chat:' + (d.chatId || 'sem-identidade');
}

// --- Rate limit: janela deslizante em RAM ---
function criarLimitador(opcoes = {}) {
  const limites = { ...LIMITES_RATE, ...opcoes };
  const agora = typeof opcoes.agora === 'function' ? opcoes.agora : Date.now;

  const baldes = {
    trabalho: { porPessoa: new Map(), global: [] },
    reacao: { porPessoa: new Map(), global: [] }
  };
  const ultimoAvisoPessoa = new Map();
  const ultimoAvisoChat = new Map();

  function podar(lista, instante) {
    const corte = instante - limites.janelaMs;
    while (lista.length && lista[0] <= corte) lista.shift();
  }

  function varrerSeGrande(mapa, instante) {
    if (mapa.size <= 4096) return;
    for (const [chave, lista] of mapa) {
      podar(lista, instante);
      if (!lista.length) mapa.delete(chave);
    }
  }

  function tentar(tipo, entrada = {}) {
    if (entrada.ehDona === true) return { permitido: true, isenta: true, registro: null };
    const instante = agora();
    const balde = baldes[tipo];
    const tetoPessoa = tipo === 'reacao' ? limites.reacaoPessoa : limites.pessoa;
    const tetoGlobal = tipo === 'reacao' ? limites.reacaoGlobal : limites.global;
    const pessoa = entrada.pessoa || 'sem-identidade';

    varrerSeGrande(balde.porPessoa, instante);
    let listaPessoa = balde.porPessoa.get(pessoa);
    if (!listaPessoa) {
      listaPessoa = [];
      balde.porPessoa.set(pessoa, listaPessoa);
    }
    podar(listaPessoa, instante);
    podar(balde.global, instante);

    if (listaPessoa.length >= tetoPessoa) {
      return {
        permitido: false,
        motivo: 'pessoa',
        tentarEmMs: Math.max(0, listaPessoa[0] + limites.janelaMs - instante)
      };
    }
    if (balde.global.length >= tetoGlobal) {
      return {
        permitido: false,
        motivo: 'global',
        tentarEmMs: Math.max(0, balde.global[0] + limites.janelaMs - instante)
      };
    }
    listaPessoa.push(instante);
    balde.global.push(instante);
    return { permitido: true, registro: { tipo, pessoa, instante } };
  }

  // Devolve a vaga quando o trabalho aceito nao entrou (fila cheia):
  // a pessoa nao paga duas vezes pelo mesmo excesso.
  function estornar(registro) {
    if (!registro) return;
    const balde = baldes[registro.tipo];
    if (!balde) return;
    const listaPessoa = balde.porPessoa.get(registro.pessoa);
    if (listaPessoa) {
      const i = listaPessoa.lastIndexOf(registro.instante);
      if (i >= 0) listaPessoa.splice(i, 1);
      if (!listaPessoa.length) balde.porPessoa.delete(registro.pessoa);
    }
    const j = balde.global.lastIndexOf(registro.instante);
    if (j >= 0) balde.global.splice(j, 1);
  }

  // Aviso curto no maximo 1x por cooldown, por pessoa e por conversa:
  // flood de muita gente junta nao vira enxurrada de avisos no grupo.
  function deveAvisar(entrada = {}) {
    if (entrada.ehDona === true) return false;
    const instante = agora();
    const pessoa = entrada.pessoa || 'sem-identidade';
    const chatId = entrada.chatId || 'sem-chat';
    for (const mapa of [ultimoAvisoPessoa, ultimoAvisoChat]) {
      if (mapa.size > 4096) {
        for (const [chave, quando] of mapa) {
          if (instante - quando >= limites.avisoCooldownMs) mapa.delete(chave);
        }
      }
    }
    const ultimoPessoa = ultimoAvisoPessoa.get(pessoa);
    const ultimoChat = ultimoAvisoChat.get(chatId);
    if (ultimoPessoa !== undefined && instante - ultimoPessoa < limites.avisoCooldownMs) return false;
    if (ultimoChat !== undefined && instante - ultimoChat < limites.avisoCooldownMs) return false;
    ultimoAvisoPessoa.set(pessoa, instante);
    ultimoAvisoChat.set(chatId, instante);
    return true;
  }

  return {
    tentar: (entrada) => tentar('trabalho', entrada),
    tentarReacao: (entrada) => tentar('reacao', entrada),
    estornar,
    deveAvisar,
    limites
  };
}

// --- Fila por conversa com limite de pendentes ---
function criarFila(opcoes = {}) {
  const limitePorChat = opcoes.limitePorChat || LIMITES_RATE.filaPorChat;
  const limiteGlobal = opcoes.limiteGlobal || LIMITES_RATE.filaGlobal;
  const filas = new Map();
  const pendentesPorChat = new Map();
  let pendentesTotal = 0;

  // Devolve a promise do trabalho, ou null se a fila estiver cheia
  // (trabalho NAO entra: flood nao vira backlog ilimitado de trabalho
  // caro esperando). isento (dona) entra mesmo com a fila cheia.
  function enfileirar(chatId, fn, opcoesTrabalho = {}) {
    const id = chatId || 'geral';
    const pendentesChat = pendentesPorChat.get(id) || 0;
    if (opcoesTrabalho.isento !== true &&
        (pendentesChat >= limitePorChat || pendentesTotal >= limiteGlobal)) {
      return null;
    }
    pendentesPorChat.set(id, pendentesChat + 1);
    pendentesTotal += 1;

    const anterior = filas.get(id) || Promise.resolve();
    const proxima = anterior.then(async () => {
      // A fila aguarda a tarefa real terminar. Antes, um Promise.race com
      // timeout liberava a proxima mensagem da mesma conversa enquanto a
      // anterior ainda rodava, gerando resposta duplicada/fora de ordem.
      // Agora o prazo so gera aviso no log; quem limita a espera sao os
      // timeouts de cada servico (Groq, downloads, busca).
      const aviso = setTimeout(() => {
        console.error('[fila] tarefa demorando mais que', TIMEOUT_MS, 'ms em', id, '- aguardando terminar');
      }, TIMEOUT_MS);
      aviso.unref();
      try {
        return await fn();
      } catch (e) {
        console.error('[fila] erro', id, e);
        return null;
      } finally {
        clearTimeout(aviso);
      }
    });
    filas.set(id, proxima);
    proxima.finally(() => {
      if (filas.get(id) === proxima) filas.delete(id);
      const restantes = (pendentesPorChat.get(id) || 1) - 1;
      if (restantes > 0) pendentesPorChat.set(id, restantes);
      else pendentesPorChat.delete(id);
      pendentesTotal = Math.max(0, pendentesTotal - 1);
    });
    return proxima;
  }

  function pendentes(chatId) {
    if (chatId === undefined) return pendentesTotal;
    return pendentesPorChat.get(chatId || 'geral') || 0;
  }

  return { enfileirar, pendentes, limites: { limitePorChat, limiteGlobal } };
}

// Instancias padrao usadas pelo index.js.
const limitadorPadrao = criarLimitador();
const filaPadrao = criarFila();

module.exports = {
  enfileirar: filaPadrao.enfileirar,
  pendentesFila: filaPadrao.pendentes,
  jaProcessou,
  chavePessoa,
  verificarRateLimit: limitadorPadrao.tentar,
  verificarReacao: limitadorPadrao.tentarReacao,
  estornarRateLimit: limitadorPadrao.estornar,
  deveAvisarRateLimit: limitadorPadrao.deveAvisar,
  criarLimitador,
  criarFila,
  LIMITES_RATE,
  MENSAGEM_RATE_LIMIT
};
