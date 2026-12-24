// index.js
// Lógica: ponto de partida. Liga conexao, leitor e orquestrador.
// Comando no TedHost continua sendo node index.js, não muda.
// Trava final: se qualquer erro escapar dos outros arquivos, ele mostra no Console e não derruba o bot.
// Não tem definirInicio aqui, isso já está no leitor e no conexao.
// Não tem aviso de token aqui, isso já está no llm e no orquestrador.

const { conectar } = require('./whatsapp/conexao');
const { lerMensagem } = require('./whatsapp/leitor');
const { orquestrar, temOfertaPVPara, temEsclarecimentoFinanceiroPara, temPendenteDownloadPara, temPossivelComandoVozPara } = require('./core/orquestrador');
const { registrarErro } = require('./servicos/erros');
const logChamada = require('./core/logChamada'); // Log console: numero + tipo + fim/erro
const { enfileirar, jaProcessou } = require('./servicos/fila');

// Memoria curta: janela situacional das 10 ultimas mensagens (so RAM).
// Se falhar ao carregar, o bot segue sem ela em vez de cair.
let curta = null;
try {
  curta = require('./ferramentas/memoria/curta');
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

async function onMensagem(sock, msg) {
  try {
    const dados = lerMensagem(sock, msg, { paraJanela: true });
    if (!dados) return;

    // Le para se situar no assunto, mesmo sem ser chamado. Nao guarda
    // conversa alheia: a janela e temporaria e some ao reiniciar.
    try { if (curta) curta.alimentarJanela(dados); } catch (e) {
      console.error('[memoria] janela situacional falhou:', e.message);
    }
    // Encaminhada em grupo sem chamar ele: silencio total, so janela.
    // Nem aceite de oferta pendente nem comando de voz ressuscitam.
    if (dados.ehGrupo && dados.encaminhada && !dados.foiChamado && !dados.soReagir) return;
    // Aceite/recusa de oferta de PV entra mesmo sem chamar o bot ("sim").
    const respostaOfertaPV = temOfertaPVPara(dados) || temEsclarecimentoFinanceiroPara(dados) ||
      (typeof temPendenteDownloadPara === 'function' && temPendenteDownloadPara(dados)) ||
      (typeof temPossivelComandoVozPara === 'function' && temPossivelComandoVozPara(dados));
    if (dados.ehGrupo && !dados.foiChamado && !dados.soReagir && !respostaOfertaPV) return;

    // Não responde a mesma mensagem duas vezes, mesmo que o Baileys entregue duplicado.
    if (jaProcessou(dados.messageId)) return;

    // Só reagir: reação ou figurinha direcionada, só reage com 🫶 e volta, sem chamar o orquestrador e sem passar pela fila.
    // Excecao: "Jarves, sim" aceitando oferta de PV vai para o orquestrador.
    if (dados.soReagir && !respostaOfertaPV) {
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

    // Fila por conversa: sequencial dentro da mesma conversa, paralelo entre conversas diferentes.
    // Evita travar quando chegam 2 perguntas juntas.
    enfileirar(dados.chatId, async () => {
      try {
        await orquestrar(sock, dados, msg);
      } catch (e) {
        try { registrarErro('index-onMensagem-fila', e, { chatId: dados.chatId }); } catch (e2) { console.error('[ERRO] ' + logChamada.sanitizarMotivoErro(e)); }
        // Não manda nada no WhatsApp aqui, o orquestrador já manda a frase genérica quando o erro é dele
      }
    });
  } catch (e) {
    try { registrarErro('index-onMensagem', e, {}); } catch (e2) { console.error('[ERRO] ' + logChamada.sanitizarMotivoErro(e)); }
    // Não manda nada no WhatsApp aqui, o orquestrador já manda a frase genérica quando o erro é dele
  }
}

conectar(onMensagem, () => {
  console.log('Bot pronto para receber mensagem.');
});
