// index.js
// Lógica: ponto de partida. Liga conexao, leitor e orquestrador.
// Comando no TedHost continua sendo node index.js, não muda.
// Trava final: se qualquer erro escapar dos outros arquivos, ele mostra no Console e não derruba o bot.
// Não tem definirInicio aqui, isso já está no leitor e no conexao.
// Não tem aviso de token aqui, isso já está no llm e no orquestrador.

const { conectar } = require('./whatsapp/conexao');
const { lerMensagem } = require('./whatsapp/leitor');
const { orquestrar, iniciarAgenda, temPossivelComandoVozPara, temConfirmacaoLeituraPendente, registrarAudioRecente, registrarVideoRecente, registrarGrupoConhecido } = require('./core/orquestrador');
const { registrarErro } = require('./servicos/erros');
const logChamada = require('./core/log-chamada'); // Log console: numero + tipo + fim/erro
const { enfileirar, jaProcessou, chavePessoa, verificarRateLimit, verificarReacao, estornarRateLimit, deveAvisarRateLimit, MENSAGEM_RATE_LIMIT } = require('./servicos/fila');
const { ehDona: ehDonaPorIdentidade } = require('./core/regras/dona');

// Memoria curta: janela situacional das 10 ultimas mensagens (so RAM).
// Se falhar ao carregar, o bot segue sem ela em vez de cair.
let curta = null;
try {
  curta = require('./memoria/curta');
} catch (e) {
  console.error('[memoria] curta nao carregou:', e.message);
}

// Erro que escapou de tudo: mostra na tela e continua ligado, não derruba
process.on('uncaughtException', (e) => {
  try { registrarErro('index-uncaughtException', e, {}); } catch (e2) { console.error('[ERRO] ' + logChamada.sanitizarMotivoErro(e)); }
});
process.on('unhandledRejection', (e) => {
  try { registrarErro('index-unhandledRejection', e, {}); } catch (e2) { console.error('[ERRO] ' + logChamada.sanitizarMotivoErro(e)); }
});

// Rate limit (item 6): excesso barrado antes de virar trabalho caro.
// Aviso curto no maximo 1x por cooldown (pessoa e conversa); o resto
// do flood cai em silencio, sem o aviso virar spam. Dona nunca chega
// aqui: isenta no limitador e na fila.
async function avisarRateLimit(sock, dados, msg, pessoa, motivo) {
  console.log('[rate-limit] excesso barrado:', motivo);
  if (!deveAvisarRateLimit({ pessoa, chatId: dados.chatId })) return;
  try {
    await sock.sendMessage(dados.chatId, { text: MENSAGEM_RATE_LIMIT }, { quoted: msg });
  } catch (e) {
    try { registrarErro('index-rate-limit-aviso', e, { chatId: dados.chatId }); } catch (e2) { console.error('[ERRO] ' + logChamada.sanitizarMotivoErro(e)); }
  }
}

async function onMensagem(sock, msg) {
  try {
    const dados = lerMensagem(sock, msg, { paraJanela: true });
    if (!dados) return;

    // Le para se situar no assunto, mesmo sem ser chamado. Nao guarda
    // conversa alheia: a janela e temporaria e some ao reiniciar.
    // Audio de musica entra na janela mesmo sem chamar ele (grupo):
    // pedido seguinte chamando ("letra dessa musica") usa esse audio.
    try { registrarAudioRecente(dados, msg); } catch (e) {}
    // Video idem: grupo sem chamar ele fica em silencio, mas guardado
    // pra "Jarves, resume esse video" logo depois, sem precisar citar.
    try { registrarVideoRecente(dados, msg); } catch (e) {}
    // Grupo visto (mesmo sem chamar): guarda nome->destino pra
    // agenda pelo nome depois. Silencio no grupo continua igual.
    try { if (dados.ehGrupo) registrarGrupoConhecido(sock, dados).catch(() => {}); } catch (e) {}
    try { if (curta) curta.alimentarJanela(dados); } catch (e) {
      console.error('[memoria] janela situacional falhou:', e.message);
    }
    // Porta unica do grupo, antes de qualquer fluxo/busca/saida:
    // sem vocativo jarv*, @ real ou citada dele com pedido, silencio
    // total e so janela das 10. Encaminhada ou nao, midia com legenda
    // curta ("Aqui."), contexto quente e pendente/oferta abertos nao
    // ressuscitam conversa que nao era com ele. Unica checagem interna
    // e a voz curta: transcreve so pra saber se comeca chamando ele;
    // se nao chamar, silencio do mesmo jeito.
    // "Ok" sem citar apos o "OK?" da leitura: pendente valida
    // recolhe antes da reacao generica. No grupo so chamando ele
    // (vocativo/@/citada dele = motivoReacao 'reacao' ou foiChamado);
    // "ok" solto no grupo e terceira pessoa seguem como eram.
    if (typeof temConfirmacaoLeituraPendente === 'function' &&
        temConfirmacaoLeituraPendente(dados) &&
        (!dados.ehGrupo || dados.foiChamado || dados.motivoReacao === 'reacao')) {
      dados.soReagir = false;
      dados.foiChamado = true;
    }
    const possivelVoz = typeof temPossivelComandoVozPara === 'function' && temPossivelComandoVozPara(dados);
    if (dados.ehGrupo && !dados.foiChamado && !dados.soReagir && !possivelVoz) return;

    // Não responde a mesma mensagem duas vezes, mesmo que o Baileys entregue duplicado.
    if (jaProcessou(dados.messageId)) return;

    // Rate limit so DEPOIS da porta do grupo: grupo sem chamar ele
    // continua silencio total e nao consome orcamento de ninguem.
    // ehDona recalculado aqui porque os retornos soReagir do leitor
    // nao trazem o campo (e a confirmacao de leitura pode reusar um).
    const ehDona = dados.ehDona === true || ehDonaPorIdentidade({
      remetente: dados.remetente,
      remetenteAlt: dados.remetenteAlt,
      participante: dados.participant,
      participantAlt: dados.participantAlt
    });
    const pessoa = chavePessoa(dados);

    // Só reagir: terceira pessoa clara 🙂 ou so o nome/@ 🫶. Volta sem
    // chamar o orquestrador e sem passar pela fila. Reacao leve tem
    // balde proprio bem folgado: nao consome o teto de trabalho caro
    // nem e barrada por ele; flood de reacao cai em silencio.
    if (dados.soReagir) {
      if (!verificarReacao({ pessoa, ehDona }).permitido) return;
      const inicioReacao = Date.now();
      const tipoReacao = dados.motivoReacao === 'citado-terceira-pessoa'
        ? 'citado sem chamar' : 'reacao';
      console.log(logChamada.formatarChamada(dados, tipoReacao));
      let statusReacao = 'ok';
      let motivoReacao = '';
      try {
        const key = {
          remoteJid: dados.chatId,
          id: dados.messageId,
          fromMe: false
        };
        if (dados.ehGrupo && dados.participant) {
          key.participant = dados.participant;
        }
        await sock.sendMessage(dados.chatId, {
          react: { text: dados.reagirCom || '🫶', key }
        });
      } catch (e) {
        statusReacao = 'erro';
        motivoReacao = e;
        try {
          await logChamada.comContextoChamada(
            { tipo: tipoReacao, numero: logChamada.numeroDoRemetente(dados) || 'sem numero' },
            async () => registrarErro('index-soReagir', e, { chatId: dados.chatId })
          );
        } catch (e2) { console.error('[ERRO] index-soReagir | ' + logChamada.sanitizarMotivoErro(e)); }
      } finally {
        console.log(logChamada.formatarFim(tipoReacao, statusReacao, Date.now() - inicioReacao, motivoReacao));
      }
      return;
    }

    // Trabalho caro (orquestrador): teto por pessoa e global em
    // janela deslizante, antes de enfileirar. Flood nao vira fila
    // ilimitada de LLM/busca/download; dona isenta.
    const limite = verificarRateLimit({ pessoa, ehDona });
    if (!limite.permitido) {
      await avisarRateLimit(sock, dados, msg, pessoa, limite.motivo);
      return;
    }

    // Fila por conversa: sequencial dentro da mesma conversa, paralelo entre conversas diferentes.
    // Evita travar quando chegam 2 perguntas juntas. Fila com limite
    // de pendentes: cheia, o trabalho nao entra (null), a vaga do
    // rate limit e estornada e vale o mesmo aviso com cooldown.
    const enfileirado = enfileirar(dados.chatId, async () => {
      try {
        await orquestrar(sock, dados, msg);
      } catch (e) {
        try { registrarErro('index-onMensagem-fila', e, { chatId: dados.chatId }); } catch (e2) { console.error('[ERRO] ' + logChamada.sanitizarMotivoErro(e)); }
        // Não manda nada no WhatsApp aqui, o orquestrador já manda a frase genérica quando o erro é dele
      }
    }, { isento: ehDona });
    if (!enfileirado) {
      estornarRateLimit(limite.registro);
      await avisarRateLimit(sock, dados, msg, pessoa, 'fila-cheia');
      return;
    }
  } catch (e) {
    try { registrarErro('index-onMensagem', e, {}); } catch (e2) { console.error('[ERRO] ' + logChamada.sanitizarMotivoErro(e)); }
    // Não manda nada no WhatsApp aqui, o orquestrador já manda a frase genérica quando o erro é dele
  }
}

let sockAtual = null;
conectar(onMensagem, (sock) => {
  sockAtual = sock;
  // Agenda de postagens: relogio que posta o vencido e sobrevive a
  // restart (guardado em memoria/agendas.json).
  try { iniciarAgenda(() => sockAtual); } catch (e) {
    console.error('[agenda] nao iniciou:', e.message);
  }
  console.log('Bot pronto para receber mensagem.');
});
