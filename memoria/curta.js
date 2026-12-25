// memoria/curta.js
// Memoria curta: so o agora, para o bot entender a conversa na hora.
// Duas coisas separadas:
// 1) Janela situacional: 10 ultimas mensagens do chat, so em RAM, para ele
//    se situar no assunto. Nao salva em arquivo e nao vira fato.
// 2) Trocas guardadas: so conversas em que o bot participou (mensagem que
//    chamou + resposta dele), janela de 24h. Conversa alheia nao guarda.
// Nao procura "jarv" aqui. Quem procura e o leitor.js.

const { criarArmazemJson, caminhoMemoria } = require('./base');

const MAX_JANELA = 10; // Ultimas mensagens lidas para se situar
const MAX_MENSAGENS_GUARDADAS = 20; // 10 trocas (pergunta + resposta)
const JANELA_MS = 24 * 60 * 60 * 1000; // Retencao das trocas guardadas
const MAX_GRUPOS = 200;
const MAX_IDADE_GRUPO_MS = 7 * 24 * 60 * 60 * 1000;

function normalizarTimestamp(ts, padrao) {
  let n = Number(ts);
  if (!n || isNaN(n)) return padrao !== undefined ? padrao : Date.now();
  if (n < 1000000000000) n = n * 1000; // Segundos -> milissegundos
  return n;
}

function criarCurta(caminho) {
  const armazem = criarArmazemJson(caminho || caminhoMemoria('curta.json'));
  const janelaPorChat = new Map(); // chatId -> ultimas mensagens (so RAM)

  function garantirGrupo(dados, grupoId) {
    if (!dados[grupoId]) {
      dados[grupoId] = { mensagens: [], ultimaAtividade: Date.now() };
    }
    if (!Array.isArray(dados[grupoId].mensagens)) dados[grupoId].mensagens = [];
    return dados[grupoId];
  }

  function limparVelhas(grupo, agora) {
    const limite = agora - JANELA_MS;
    const antes = grupo.mensagens.length;
    grupo.mensagens = grupo.mensagens.filter((m) => normalizarTimestamp(m.timestamp, 0) > limite);
    return grupo.mensagens.length !== antes;
  }

  function salvar(dados) {
    armazem.salvar(dados, { maxGrupos: MAX_GRUPOS, maxIdadeMs: MAX_IDADE_GRUPO_MS });
  }

  // --- Janela situacional (RAM) ---

  // Alimenta a janela com TODA mensagem lida, tenha chamado o bot ou nao.
  // So leitura para se situar: nada disso vai para o disco.
  function alimentarJanela(dados) {
    if (!dados || !dados.chatId) return { ok: false, motivo: 'sem_chatId' };
    const texto = String(dados.texto || '').trim().slice(0, 1000);
    if (!texto) return { ok: false, motivo: 'sem_texto' };
    let janela = janelaPorChat.get(dados.chatId);
    if (!janela) {
      janela = [];
      janelaPorChat.set(dados.chatId, janela);
    }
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

  function buscarJanela(grupoId) {
    const janela = janelaPorChat.get(grupoId) || [];
    return janela.map((m) => ({ ...m }));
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
        timestamp: normalizarTimestamp(dados.timestamp, agora)
      });
    }
    if (resposta) {
      // Marca com/sem base: resposta sem base nao vira verdade de
      // contexto na proxima pergunta (sem autorreforco de alucinacao).
      grupo.mensagens.push({ quem: 'bot', texto: resposta, messageId: '', timestamp: agora,
        comBase: dados.comBase === true, semBase: dados.semBase === true });
      // A resposta do bot tambem entra na janela situacional
      let janela = janelaPorChat.get(grupoId);
      if (!janela) {
        janela = [];
        janelaPorChat.set(grupoId, janela);
      }
      janela.push({ quem: 'bot', nome: 'Jarves', remetente: '', texto: resposta.slice(0, 1000), foiChamado: false, messageId: '', timestamp: agora, comBase: dados.comBase === true, semBase: dados.semBase === true });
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

  // Limpar e decisao da dona: o orquestrador passa o booleano pronto
  // (core/dona.js:ehDona). A memoria nao reconhece ninguem sozinha.
  function limparGrupo(grupoId, ehDona) {
    if (ehDona !== true) return { ok: false, motivo: 'so_dona_pode_limpar' };
    if (!grupoId) return { ok: false, motivo: 'sem_grupoId' };
    const dados = armazem.carregar();
    delete dados[grupoId];
    janelaPorChat.delete(grupoId);
    salvar(dados);
    return { ok: true };
  }

  function limparTudo(ehDona) {
    if (ehDona !== true) return { ok: false, motivo: 'so_dona_pode_limpar' };
    janelaPorChat.clear();
    salvar({});
    return { ok: true };
  }

  return {
    alimentarJanela,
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
  MAX_JANELA
};
