// memoria/curta.js
// Memoria curta: so o agora, para o bot entender a conversa na hora.
// Duas coisas separadas:
// 1) Janela situacional: 10 ultimas mensagens do chat, so em RAM, para ele
//    se situar no assunto. Nao salva em arquivo e nao vira fato.
// 2) Trocas guardadas: so conversas em que o bot participou (mensagem que
//    chamou + resposta dele), janela de 24h. Conversa alheia nao guarda.
// Nao procura "jarv" aqui. Quem procura e o leitor.js.

const { criarEsqueletoMemoria } = require('./base');

const MAX_JANELA = 10; // Ultimas mensagens lidas para se situar
const MAX_MENSAGENS_GUARDADAS = 20; // 10 trocas (pergunta + resposta)
const JANELA_MS = 24 * 60 * 60 * 1000; // Retencao das trocas guardadas
const JANELA_TTL_MS = 5 * 60 * 60 * 1000; // Janela situacional: nao ressuscita assunto velho
const MAX_GRUPOS = 200;
const MAX_IDADE_GRUPO_MS = 7 * 24 * 60 * 60 * 1000;

function normalizarTimestamp(ts, padrao) {
  let n = Number(ts);
  if (!n || isNaN(n)) return padrao !== undefined ? padrao : Date.now();
  if (n < 1000000000000) n = n * 1000; // Segundos -> milissegundos
  return n;
}

function criarCurta(caminho) {
  const janelaPorChat = new Map(); // chatId -> ultimas mensagens (so RAM)
  const { armazem, garantirGrupo, salvar, limparGrupo, limparTudo } = criarEsqueletoMemoria({
    arquivo: 'curta.json',
    caminho,
    gavetaInicial: () => ({ mensagens: [] }),
    listas: ['mensagens'],
    poda: { maxGrupos: MAX_GRUPOS, maxIdadeMs: MAX_IDADE_GRUPO_MS },
    aoLimparGrupo: (grupoId) => janelaPorChat.delete(grupoId),
    aoLimparTudo: () => janelaPorChat.clear()
  });

  function limparVelhas(grupo, agora) {
    const limite = agora - JANELA_MS;
    const antes = grupo.mensagens.length;
    grupo.mensagens = grupo.mensagens.filter((m) => normalizarTimestamp(m.timestamp, 0) > limite);
    return grupo.mensagens.length !== antes;
  }

  // --- Janela situacional (RAM) ---

  // Alimenta a janela com TODA mensagem lida, tenha chamado o bot ou nao.
  // So leitura para se situar: nada disso vai para o disco.
  function podarJanela(janela, agora) {
    const limite = agora - JANELA_TTL_MS;
    const antes = janela.length;
    for (let i = janela.length - 1; i >= 0; i--) {
      if (normalizarTimestamp(janela[i].timestamp, 0) <= limite) janela.splice(i, 1);
    }
    return janela.length !== antes;
  }

  function alimentarJanela(dados) {
    if (!dados || !dados.chatId) return { ok: false, motivo: 'sem_chatId' };
    const texto = String(dados.texto || '').trim().slice(0, 1000);
    if (!texto) return { ok: false, motivo: 'sem_texto' };
    let janela = janelaPorChat.get(dados.chatId);
    if (!janela) {
      janela = [];
      janelaPorChat.set(dados.chatId, janela);
    }
    podarJanela(janela, normalizarTimestamp(dados.timestamp, Date.now()));
    if (dados.messageId && janela.some((m) => m.messageId === dados.messageId)) {
      return { ok: true, duplicada: true, total: janela.length };
    }
    janela.push({
      quem: 'pessoa',
      nome: dados.nomeRemetente || 'participante', // Nome de exibicao, nunca JID/LID
      remetente: dados.remetente || '', // Interno (RAM) para casar pessoa depois
      texto,
      // Corrente de citacoes: sem a citada, a brincadeira/resposta fica
      // solta na janela e o bot le fora de contexto. So RAM, teto curto;
      // trocas guardadas em disco nao mudam de formato.
      textoCitado: String(dados.textoCitado || '').trim().slice(0, 500),
      nomeAutorCitado: dados.nomeAutorCitado || '',
      respondeuBot: dados.respondeuBot === true,
      foiChamado: dados.foiChamado === true,
      messageId: dados.messageId || '',
      timestamp: normalizarTimestamp(dados.timestamp, Date.now())
    });
    if (janela.length > MAX_JANELA) janela.splice(0, janela.length - MAX_JANELA);
    return { ok: true, total: janela.length };
  }

  function buscarJanela(grupoId, agora = Date.now()) {
    const janela = janelaPorChat.get(grupoId) || [];
    podarJanela(janela, normalizarTimestamp(agora, Date.now()));
    if (!janela.length) janelaPorChat.delete(grupoId);
    return janela.map((m) => ({ ...m }));
  }

  function metadadosQuadro(dados) {
    const q = (dados && dados.quadro) || {};
    return {
      entidade: String(q.entidadeAtual || '').slice(0, 120),
      atributo: String(q.atributoPedido || '').slice(0, 60),
      ato: String(q.ato || '').slice(0, 40),
      relacaoContexto: String(q.relacaoContexto || '').slice(0, 40),
      modulo: String(q.modulo || '').slice(0, 60),
      contextoAutorizado: q.contextoAutorizado === true
    };
  }

  // --- Trocas guardadas (disco, so com participacao do bot) ---

  // Salva a troca em que o bot participou: mensagem que chamou + resposta.
  function adicionarTroca(grupoId, dados, textoResposta) {
    if (!grupoId) return { ok: false, motivo: 'sem_grupoId' };
    if (!dados || typeof dados !== 'object') return { ok: false, motivo: 'sem_dados_do_leitor' };
    if (dados.ehGrupo && !dados.foiChamado) {
      return { ok: false, motivo: 'bot_nao_participou' }; // Conversa alheia nao guarda
    }
    const pergunta = String(dados.texto || '').trim().slice(0, 2000);
    const resposta = String(textoResposta || '').trim().slice(0, 2000);
    if (!pergunta && !resposta) return { ok: false, motivo: 'sem_texto' };

    const dadosArquivo = armazem.carregar();
    const grupo = garantirGrupo(dadosArquivo, grupoId);
    const agora = Date.now();
    limparVelhas(grupo, agora);

    const jaTem = dados.messageId && grupo.mensagens.some((m) => m.messageId === dados.messageId && m.quem === 'pessoa');
    if (!jaTem && pergunta) {
      grupo.mensagens.push({
        quem: 'pessoa',
        nome: dados.nomeRemetente || 'participante',
        texto: pergunta,
        messageId: dados.messageId || '',
        timestamp: normalizarTimestamp(dados.timestamp, agora),
        ...metadadosQuadro(dados)
      });
    }
    if (resposta) {
      // Marca com/sem base: resposta sem base nao vira verdade de
      // contexto na proxima pergunta (sem autorreforco de alucinacao).
      grupo.mensagens.push({ quem: 'bot', texto: resposta, messageId: '', timestamp: agora,
        comBase: dados.comBase === true, semBase: dados.semBase === true,
        ...metadadosQuadro(dados) });
      // A resposta do bot tambem entra na janela situacional
      let janela = janelaPorChat.get(grupoId);
      if (!janela) {
        janela = [];
        janelaPorChat.set(grupoId, janela);
      }
      podarJanela(janela, agora);
      janela.push({ quem: 'bot', nome: 'Jarves', remetente: '', texto: resposta.slice(0, 1000), foiChamado: false, messageId: '', timestamp: agora, comBase: dados.comBase === true, semBase: dados.semBase === true, ...metadadosQuadro(dados) });
      if (janela.length > MAX_JANELA) janela.splice(0, janela.length - MAX_JANELA);
    }
    if (grupo.mensagens.length > MAX_MENSAGENS_GUARDADAS) {
      grupo.mensagens = grupo.mensagens.slice(-MAX_MENSAGENS_GUARDADAS);
    }
    grupo.ultimaAtividade = agora;
    salvar(dadosArquivo);
    return { ok: true, total: grupo.mensagens.length };
  }

  // Compatibilidade com a chamada antiga do orquestrador.
  function adicionar(grupoId, dados, textoResposta) {
    return adicionarTroca(grupoId, dados, textoResposta);
  }

  function buscar(grupoId) {
    if (!grupoId) return [];
    const dados = armazem.carregar();
    const grupo = dados[grupoId];
    if (!grupo) return [];
    if (!Array.isArray(grupo.mensagens)) grupo.mensagens = [];
    if (limparVelhas(grupo, Date.now())) salvar(dados);
    return grupo.mensagens.map((m) => ({ ...m }));
  }

  // Corrige o texto da ultima resposta guardada do bot.
  function corrigirUltima(grupoId, textoCorrigido, quemCorrigiu) {
    if (!grupoId) return { ok: false, motivo: 'sem_grupoId' };
    const dados = armazem.carregar();
    const grupo = dados[grupoId];
    if (!grupo || !Array.isArray(grupo.mensagens) || !grupo.mensagens.length) {
      return { ok: false, motivo: 'sem_mensagens' };
    }
    limparVelhas(grupo, Date.now());
    for (let i = grupo.mensagens.length - 1; i >= 0; i--) {
      if (grupo.mensagens[i].quem === 'bot') {
        grupo.mensagens[i].texto = String(textoCorrigido || '').slice(0, 2000);
        grupo.mensagens[i].corrigidoPor = quemCorrigiu || '';
        grupo.mensagens[i].corrigidoEm = Date.now();
        grupo.ultimaAtividade = Date.now();
        salvar(dados);
        return { ok: true };
      }
    }
    return { ok: false, motivo: 'nenhuma_resposta_do_bot_para_corrigir' };
  }

  // Correcao citando: troca anterior continua no historico para
  // auditoria, mas marcada corrigida/invalida e fora do uso como fato.
  function invalidarUltimaTroca(grupoId, opcoes = {}) {
    if (!grupoId) return { ok: false, motivo: 'sem_grupoId' };
    const dadosArquivo = armazem.carregar();
    const grupo = dadosArquivo[grupoId];
    let marcou = false;
    if (grupo && Array.isArray(grupo.mensagens)) {
      limparVelhas(grupo, Date.now());
      for (let i = grupo.mensagens.length - 1; i >= 0; i--) {
        if (grupo.mensagens[i].quem === 'bot') {
          grupo.mensagens[i].corrigida = true;
          grupo.mensagens[i].invalidaComoFato = true;
          grupo.mensagens[i].semBase = true;
          grupo.mensagens[i].comBase = false;
          grupo.mensagens[i].motivoInvalidacao = String(opcoes.motivo || 'correcao').slice(0, 60);
          grupo.mensagens[i].invalidadaEm = Date.now();
          marcou = true;
          break;
        }
      }
      if (marcou) { grupo.ultimaAtividade = Date.now(); salvar(dadosArquivo); }
    }
    const janela = janelaPorChat.get(grupoId) || [];
    for (let i = janela.length - 1; i >= 0; i--) {
      if (janela[i].quem === 'bot') {
        janela[i].corrigida = true;
        janela[i].invalidaComoFato = true;
        janela[i].semBase = true;
        janela[i].comBase = false;
        marcou = true;
        break;
      }
    }
    return { ok: marcou, motivo: marcou ? 'invalidada' : 'sem_troca' };
  }

  return {
    alimentarJanela,
    invalidarUltimaTroca,
    buscarJanela,
    adicionarTroca,
    adicionar,
    buscar,
    corrigirUltima,
    limparGrupo,
    limparTudo,
    carregar: armazem.carregar
  };
}

const padrao = criarCurta();

module.exports = {
  ...padrao,
  criarCurta,
  normalizarTimestamp,
  MAX_JANELA,
  JANELA_TTL_MS
};
