// core/fluxos/agenda.js
// Agenda de postagens nos grupos (desenho aprovado pela Lu):
// - Dona agenda direto; terceiro pede e ele pergunta o OK da dona
//   no PV dela antes de guardar qualquer coisa.
// - Recorrente de N em N dias, semanal (dia da semana) ou uma vez
//   (daqui a N dias / amanha), com horario; sem horario, o da hora
//   em que agendou. Fuso America/Recife.
// - Na hora, pesquisa na pasta do assunto (fonte propria primeiro,
//   gerais como ultimo degrau) e posta com fonte; sem base, avisa
//   honesto em vez de inventar novidade.
// - Lista e cancela: um so cancela direto confirmando; mais de um,
//   pergunta qual com lista numerada e recolhe a resposta.
// - Guardado em memoria/agendas.json (gitignore memoria/*.json):
//   sobrevive a restart. Limites anti-spam: teto de agendas ativas,
//   teto por pessoa e intervalo minimo de 1 dia.

const { normalizar } = require('../texto');
const { criarArmazemJson, caminhoMemoria } = require('../../memoria/base');

const FUSO = 'America/Recife';
const MAX_ATIVAS = 20;
const MAX_POR_PESSOA = 5;
const MAX_PENDENTES_APROVACAO = 10;
const VALIDADE_PENDENTE_MS = 5 * 60 * 60 * 1000;

// Rodape de toda postagem disparada pela agenda (pedido da Lu):
// *Mensagem programada* em negrito do WhatsApp, uma vez so.
const RODAPE_MENSAGEM_PROGRAMADA = '*Mensagem programada*';
function comRodapeMensagemProgramada(texto) {
  const corpo = String(texto || '').trimEnd();
  if (!corpo) return RODAPE_MENSAGEM_PROGRAMADA;
  if (/(^|\n)\s*[*_]?Mensagem programada[*_]?\s*$/.test(corpo)) {
    return corpo.replace(/[*_]?Mensagem programada[*_]?\s*$/, RODAPE_MENSAGEM_PROGRAMADA);
  }
  return corpo + '\n\n' + RODAPE_MENSAGEM_PROGRAMADA;
}

const NUMEROS = {
  um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5,
  seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12,
  treze: 13, quatorze: 14, catorze: 14, quinze: 15, vinte: 20, trinta: 30
};
const DIAS_SEMANA = {
  domingo: 0, segunda: 1, terca: 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6
};
const NOMES_DIA = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];

function numeroDe(trecho) {
  const t = normalizar(trecho);
  if (/^\d+$/.test(t)) return Number(t);
  return NUMEROS[t] || 0;
}

// Partes da data no fuso da Lu, pra horario nao depender do servidor.
function partesRecife(quando) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    weekday: 'short'
  });
  const partes = {};
  for (const p of fmt.formatToParts(new Date(quando))) partes[p.type] = p.value;
  const dias = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    ano: Number(partes.year), mes: Number(partes.month), dia: Number(partes.day),
    hora: Number(partes.hour) % 24, minuto: Number(partes.minute),
    segundo: Number(partes.second), diaSemana: dias[partes.weekday]
  };
}

// Epoch de uma data/hora de parede em Recife (offset lido do Intl,
// sem chutar -03 fixo pra sempre).
function epochRecife(ano, mes, dia, hora, minuto) {
  const chuteUtc = Date.UTC(ano, mes - 1, dia, hora, minuto, 0);
  const p = partesRecife(chuteUtc);
  const paredeComoUtc = Date.UTC(p.ano, p.mes - 1, p.dia, p.hora, p.minuto, p.segundo);
  return chuteUtc - (paredeComoUtc - chuteUtc);
}

function somarDiasParede(quando, dias, hora, minuto) {
  const p = partesRecife(quando);
  const base = new Date(Date.UTC(p.ano, p.mes - 1, p.dia + dias));
  return epochRecife(base.getUTCFullYear(), base.getUTCMonth() + 1,
    base.getUTCDate(), hora, minuto);
}

function formatarQuando(quando) {
  const p = partesRecife(quando);
  const dd = String(p.dia).padStart(2, '0');
  const mm = String(p.mes).padStart(2, '0');
  const hh = String(p.hora).padStart(2, '0');
  const min = String(p.minuto).padStart(2, '0');
  return NOMES_DIA[p.diaSemana] + ' ' + dd + '/' + mm + ' as ' + hh + ':' + min;
}

function extrairHorario(t, agora) {
  const p = partesRecife(agora);
  let m = t.match(/\bas\s+(\d{1,2})(?:[:h](\d{2}))?\s*(da\s+(manha|tarde|noite|madrugada))?/);
  if (!m) m = t.match(/\b(\d{1,2}):(\d{2})\b/);
  if (!m) return { hora: p.hora, minuto: p.minuto, dito: false };
  let hora = Number(m[1]);
  const minuto = m[2] ? Number(m[2]) : 0;
  const periodo = m[4] || '';
  if ((periodo === 'tarde' || periodo === 'noite') && hora < 12) hora += 12;
  if (periodo === 'manha' && hora === 12) hora = 0;
  if (hora > 23 || minuto > 59) return { hora: p.hora, minuto: p.minuto, dito: false };
  return { hora, minuto, dito: true };
}

function ehIntencaoAgenda(texto) {
  const t = normalizar(texto);
  return /\b(agenda|agende|agendar|agendamento)\b/.test(t) &&
    /\b(mensagem|menssagem|postagem|texto|posta|poste|postar|publica|publicar|manda|mandar)\b/.test(t);
}
function extrairTextoLiteral(bruto) {
  const m = String(bruto || '').match(/(?:texto|mensagem|menssagem)\s*[:\-]?\s*["\u201c]([^"\u201d]{1,1000})["\u201d]/i) ||
    String(bruto || '').match(/["\u201c]([^"\u201d]{1,1000})["\u201d]/);
  return m ? m[1].trim() : '';
}

// Le o pedido de agenda. Retorna { tipo:'criar', ... } ou null.
function analisarPedidoAgenda(texto, agora = Date.now()) {
  const bruto = String(texto || '').trim();
  const t = normalizar(bruto);
  if (!t) return null;

  const querPostar = /\b(posta|poste|postar|publica|publique|publicar|manda|mande|mandar)\b/.test(t);
  const querAgendar = /\b(agenda|agende|agendar|agendamento)\b/.test(t);
  if (!querPostar && !querAgendar) return null;
  const textoLiteral = extrairTextoLiteral(bruto);
  const destinoAqui = /\b(posta|mande|manda|publica)\s+(aqui|nesse chat|neste chat|nesse grupo|neste grupo)\b/.test(t) || /\baqui\b/.test(t) && Boolean(textoLiteral);

  const horario = extrairHorario(t, agora);
  let recorrencia = null;
  let proximaEm = 0;
  let descricaoQuando = '';

  let m = t.match(/\b(?:de|a cada)\s+(\d+|[a-z]+)\s+em\s+(\d+|[a-z]+)\s+dias?\b/) ||
    t.match(/\ba cada\s+(\d+|[a-z]+)\s+dias?\b/);
  if (m) {
    const n = numeroDe(m[2] || m[1]);
    if (n >= 1 && n <= 30) {
      recorrencia = { tipo: 'dias', cadaDias: n };
      proximaEm = somarDiasParede(agora, n, horario.hora, horario.minuto);
      descricaoQuando = n === 1 ? 'todo dia' : 'de ' + n + ' em ' + n + ' dias';
    }
  }
  if (!recorrencia) {
    m = t.match(/\btod[oa]\s+(domingo|segunda|terca|quarta|quinta|sexta|sabado)\b/);
    if (m) {
      const alvo = DIAS_SEMANA[m[1]];
      const p = partesRecife(agora);
      let delta = (alvo - p.diaSemana + 7) % 7;
      proximaEm = somarDiasParede(agora, delta, horario.hora, horario.minuto);
      if (proximaEm <= agora) { delta += 7; proximaEm = somarDiasParede(agora, delta, horario.hora, horario.minuto); }
      recorrencia = { tipo: 'semanal', diaSemana: alvo };
      descricaoQuando = 'toda ' + m[1];
    } else if (/\btodo dia\b|\btodos os dias\b|\bdiariamente\b/.test(t)) {
      recorrencia = { tipo: 'dias', cadaDias: 1 };
      proximaEm = somarDiasParede(agora, 1, horario.hora, horario.minuto);
      if (!horario.dito) proximaEm = somarDiasParede(agora, 1, horario.hora, horario.minuto);
      descricaoQuando = 'todo dia';
    } else if (/\btoda semana\b|\bsemanalmente\b/.test(t)) {
      recorrencia = { tipo: 'dias', cadaDias: 7 };
      proximaEm = somarDiasParede(agora, 7, horario.hora, horario.minuto);
      descricaoQuando = 'toda semana';
    }
  }
  if (!recorrencia) {
    m = t.match(/\b(?:daqui|daq)\s+(?:a\s+)?(\d+|[a-z]+)\s+(minutos?|min|horas?|h)\b/);
    if (m) {
      const n = numeroDe(m[1]);
      const ehHora = /^h/.test(m[2]);
      if (n >= 1 && n <= (ehHora ? 72 : 1440)) {
        recorrencia = { tipo: 'unica' };
        proximaEm = agora + n * (ehHora ? 3600000 : 60000);
        descricaoQuando = 'daqui a ' + n + (ehHora ? (n === 1 ? ' hora' : ' horas') : (n === 1 ? ' minuto' : ' minutos'));
      }
    }
  }
  if (!recorrencia) {
    m = t.match(/\b(?:daqui|daq)\s+(?:a\s+)?(\d+|[a-z]+)\s+dias?\b/);
    if (m) {
      const n = numeroDe(m[1]);
      if (n >= 1 && n <= 90) {
        recorrencia = { tipo: 'unica' };
        proximaEm = somarDiasParede(agora, n, horario.hora, horario.minuto);
        descricaoQuando = 'daqui a ' + n + (n === 1 ? ' dia' : ' dias');
      }
    } else if (/\bamanha\b/.test(t)) {
      recorrencia = { tipo: 'unica' };
      proximaEm = somarDiasParede(agora, 1, horario.hora, horario.minuto);
      descricaoQuando = 'amanha';
    }
  }
  if (!recorrencia || !proximaEm) return null;

  // Grupo nomeado: "no grupo X" (X ate o fim ou ate sobre/de/as).
  let grupoNome = '';
  const mg = bruto.match(/\bno grupo\s+(.+?)(?=\s+sobre\s+|\s+de\s+\d|\s+a cada\s+|\s+daqui\s+|\s+as\s+\d|$)/i);
  if (mg && !/^(esse|este|aquele|aqui)\b/i.test(mg[1].trim())) {
    grupoNome = mg[1].trim().replace(/[.!?]+$/, '');
  }

  // Assunto: depois de "sobre", senao o resto util do pedido.
  let assunto = textoLiteral;
  const ms = !assunto && bruto.match(/\bsobre\s+(.+)$/i);
  if (ms) assunto = ms[1];
  if (!assunto) {
    assunto = bruto
      .replace(/\b(jarves|jarv|agenda|agende|agendar|posta|poste|postar|publica|publique|publicar|manda|mande|mandar|nesse grupo|neste grupo|no grupo|aqui)\b/gi, ' ')
      .replace(/\b(de|a cada)\s+(\d+|\w+)\s+(em\s+(\d+|\w+)\s+)?dias?\b/gi, ' ')
      .replace(/\bdaqui\s+(a\s+)?(\d+|\w+)\s+dias?\b/gi, ' ')
      .replace(/\btod[oa]\s+(domingo|segunda|terca|quarta|quinta|sexta|sabado|dia|semana)\b/gi, ' ')
      .replace(/\bas\s+\d{1,2}([:h]\d{2})?h?\s*(da\s+(manha|tarde|noite|madrugada))?/gi, ' ')
      .replace(/\b(ultimas noticias|novidades|noticias)\s+(de|do|da|sobre)\s+/gi, 'ultimas noticias de ');
  }
  assunto = assunto
    .replace(/\s+(de|a cada)\s+(\d+|\w+)\s+(em\s+(\d+|\w+)\s+)?dias?\s*$/i, '')
    .replace(/\s+daqui\s+(a\s+)?(\d+|\w+)\s+dias?\s*$/i, '')
    .replace(/\s+as\s+\d{1,2}([:h]\d{2})?\s*(da\s+(manha|tarde|noite|madrugada))?\s*$/i, '')
    .replace(/^[\s,;:.-]+|[\s,;:.-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
  if (!assunto) return null;

  return {
    tipo: 'criar', assunto, textoLiteral, destinoAqui, grupoNome, recorrencia, proximaEm,
    hora: horario.hora, minuto: horario.minuto, descricaoQuando
  };
}

function analisarIntencaoAgenda(texto, agora = Date.now()) {
  const completo = analisarPedidoAgenda(texto, agora);
  if (completo) return completo;
  if (!ehIntencaoAgenda(texto)) return null;
  const textoLiteral = extrairTextoLiteral(texto);
  const t = normalizar(texto);
  const temQuando = /\b(?:daqui|daq)\s+(?:a\s+)?(\d+|[a-z]+)\s+(minutos?|min|horas?|h|dias?)\b/.test(t) ||
    /\bamanha\b|\btod[oa]\s+(domingo|segunda|terca|quarta|quinta|sexta|sabado|dia|semana)\b|\b(?:de|a cada)\s+(\d+|[a-z]+)\s+(em\s+(\d+|[a-z]+)\s+)?dias?\b/.test(t);
  const falta = [];
  if (!textoLiteral && !/\bsobre\s+\S+/.test(t)) falta.push('texto');
  if (!temQuando) falta.push('quando');
  return { tipo: 'incompleto', textoLiteral, falta, bruto: String(texto || '') };
}

function ehPedidoListaAgendas(texto) {
  const t = normalizar(texto);
  const semNome = t.replace(/^(jarves|jarv|jarvis)\s+/, '');
  return /\b(agendas|agendamentos)\b/.test(semNome) &&
    (/\b(lista|listar|quais|mostra|mostre|ver|tenho|tem|existe)\b/.test(semNome) ||
     /^(agendas|agendamentos)$/.test(semNome));
}

function analisarPedidoCancelar(texto) {
  const t = normalizar(texto);
  if (!/\b(cancela|cancele|cancelar|apaga|apague|remove|remover)\b/.test(t)) return null;
  if (!/\b(agenda|agendamento|postagem agendada)\b/.test(t) &&
      !/\bcancela\s+(a|o|essa|esse|isso)?\s*$/.test(t)) return null;
  const mNum = t.match(/\b(?:agenda|agendamento)\s+(?:numero\s+)?(\d+)\b/) ||
    t.match(/\bcancela\s+(?:a\s+)?(\d+)\b/);
  const mAssunto = String(texto || '').match(/\b(?:agenda|agendamento)\s+(?:do|da|de|sobre)\s+(.+)$/i);
  return {
    numero: mNum ? Number(mNum[1]) : 0,
    assunto: mAssunto ? mAssunto[1].trim().replace(/[.!?]+$/, '') : ''
  };
}

function proximaDepois(agenda, depoisDe) {
  const r = agenda.recorrencia || {};
  if (r.tipo === 'dias') {
    let proxima = agenda.proximaEm;
    do { proxima = somarDiasParede(proxima, r.cadaDias, agenda.hora, agenda.minuto); }
    while (proxima <= depoisDe);
    return proxima;
  }
  if (r.tipo === 'semanal') {
    let proxima = agenda.proximaEm;
    do { proxima = somarDiasParede(proxima, 7, agenda.hora, agenda.minuto); }
    while (proxima <= depoisDe);
    return proxima;
  }
  return 0; // unica: acabou
}

function criarFluxoAgenda(deps = {}) {
  const {
    responder, salvarTrocaCurta, avisarDonaPV, eDona,
    prepararBaseFactual, assuntosMod, llm, errosMod, enviarTextoUnico
  } = deps;
  const armazem = criarArmazemJson(deps.caminhoArquivo || caminhoMemoria('agendas.json'));
  // Escolha de cancelamento aguardando resposta (RAM, 5h).
  const aguardandoCancelamento = new Map();
  const aguardandoDadosAgenda = new Map();
  let timer = null;
  let postando = false;

  function carregar() {
    const dados = armazem.carregar();
    if (!Array.isArray(dados.agendas)) dados.agendas = [];
    if (!Array.isArray(dados.pendentesAprovacao)) dados.pendentesAprovacao = [];
    if (!dados.gruposConhecidos || typeof dados.gruposConhecidos !== 'object') dados.gruposConhecidos = {};
    if (!Number.isFinite(dados.seq)) dados.seq = 0;
    return dados;
  }
  function salvar(dados) { armazem.salvar(dados); }

  function resumoAgenda(a) {
    return '"' + a.assunto + '" ' + (a.grupoNome ? 'no grupo ' + a.grupoNome : 'neste chat') +
      ', ' + a.descricaoQuando + ' (proxima: ' + formatarQuando(a.proximaEm) + ')';
  }

  async function registrarGrupo(sock, dados, store) {
    if (!dados.ehGrupo || !sock || typeof sock.groupMetadata !== 'function') return;
    try {
      const meta = await sock.groupMetadata(dados.chatId);
      const nome = String((meta && meta.subject) || '').trim();
      if (nome) {
        store.gruposConhecidos[dados.chatId] = { nome, ultimoEm: Date.now() };
      }
    } catch {}
  }

  function resolverGrupo(pedido, dados, store) {
    if (pedido.destinoAqui || pedido.textoLiteral) {
      const conhecido = store.gruposConhecidos[dados.chatId];
      return { chatId: dados.chatId, grupoNome: dados.ehGrupo ? ((conhecido && conhecido.nome) || '') : '' };
    }
    if (pedido.grupoNome) {
      const alvo = normalizar(pedido.grupoNome);
      for (const [chatId, info] of Object.entries(store.gruposConhecidos)) {
        if (normalizar(info.nome) === alvo || normalizar(info.nome).includes(alvo)) {
          return { chatId, grupoNome: info.nome };
        }
      }
      return null;
    }
    if (dados.ehGrupo) {
      const conhecido = store.gruposConhecidos[dados.chatId];
      return { chatId: dados.chatId, grupoNome: (conhecido && conhecido.nome) || '' };
    }
    return null;
  }

  function agendasVisiveis(store, dados) {
    const ativas = store.agendas.filter((a) => a.ativa !== false);
    if (eDona(dados)) return ativas;
    return ativas.filter((a) => a.pedidoPor === dados.remetente);
  }

  async function responderTexto(sock, dados, texto, msgOriginal) {
    await responder(sock, dados, texto, msgOriginal);
    if (salvarTrocaCurta) salvarTrocaCurta(dados, texto.slice(0, 300));
  }

  async function criarAgenda(sock, dados, msgOriginal, pedido, store, aprovadoPorDona) {
    const grupo = resolverGrupo(pedido, dados, store);
    if (!grupo) return null;
    store.seq += 1;
    const agenda = {
      id: 'A' + store.seq,
      assunto: pedido.assunto,
      textoLiteral: pedido.textoLiteral || '',
      chatId: grupo.chatId,
      grupoNome: grupo.grupoNome,
      recorrencia: pedido.recorrencia,
      descricaoQuando: pedido.descricaoQuando,
      hora: pedido.hora, minuto: pedido.minuto,
      proximaEm: pedido.proximaEm,
      pedidoPor: dados.remetente || '',
      nomePedidoPor: dados.nomeRemetente || '',
      aprovadoPorDona: Boolean(aprovadoPorDona),
      ativa: true,
      criadoEm: Date.now(),
      ultimaPostagemEm: 0
    };
    store.agendas.push(agenda);
    salvar(store);
    // Confirma so se guardou de verdade (rele do disco).
    if (!carregar().agendas.some((a) => a.id === agenda.id)) return null;
    return agenda;
  }

  async function tratarCriar(ctx, pedido) {
    const { sock, dados, msgOriginal, concluirAmpulheta } = ctx;
    const store = carregar();
    await registrarGrupo(sock, dados, store);
    const grupo = resolverGrupo(pedido, dados, store);
    if (!grupo) {
      await responderTexto(sock, dados, pedido.grupoNome
        ? 'Nao conheco um grupo chamado "' + pedido.grupoNome + '" ainda. Manda o pedido la dentro do grupo que eu guardo o destino certo. 🙄'
        : 'Pra agendar postagem eu preciso saber o grupo: manda o pedido la dentro do grupo, ou diz "no grupo <nome>". 🙄',
        msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    const ativas = store.agendas.filter((a) => a.ativa !== false);
    if (ativas.length >= MAX_ATIVAS) {
      await responderTexto(sock, dados, 'Ja tem ' + MAX_ATIVAS + ' agendas ativas, que e meu teto pra nao virar spam. Cancela alguma antes. 🙄', msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    const daPessoa = ativas.filter((a) => a.pedidoPor === dados.remetente).length;
    if (!eDona(dados) && daPessoa >= MAX_POR_PESSOA) {
      await responderTexto(sock, dados, 'Tu ja tem ' + MAX_POR_PESSOA + ' agendas ativas, que e meu teto por pessoa. Cancela alguma antes. 🙄', msgOriginal);
      await concluirAmpulheta();
      return true;
    }

    if (eDona(dados)) {
      const agenda = await criarAgenda(sock, dados, msgOriginal, pedido, store, true);
      if (!agenda) {
        await responderTexto(sock, dados, 'Nao consegui guardar esse agendamento, Lu. Nada ficou agendado. 🙄', msgOriginal);
        await concluirAmpulheta();
        return true;
      }
      await responderTexto(sock, dados,
        'Agendado, Lu. 📅 Vou postar ' + resumoAgenda(agenda) +
        (agenda.textoLiteral ? '.' : ', pesquisando na fonte do assunto e com a fonte junto.') +
        ' "Jarves, agendas" lista e "cancela a agenda" apaga.',
        msgOriginal);
      await concluirAmpulheta();
      return true;
    }

    // Terceiro: nada guardado como agenda ainda; pendente de OK.
    const pendentes = store.pendentesAprovacao
      .filter((p) => Date.now() - p.criadoEm < VALIDADE_PENDENTE_MS);
    if (pendentes.length >= MAX_PENDENTES_APROVACAO) {
      await responderTexto(sock, dados, 'Ja tem pedido de agenda demais esperando o OK da minha dona. Espera ela decidir os outros. 🙄', msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    store.seq += 1;
    const pendente = {
      id: 'A' + store.seq,
      pedido: { ...pedido, chatIdDestino: grupo.chatId, grupoNomeDestino: grupo.grupoNome },
      pedidoPor: dados.remetente || '',
      nomePedidoPor: dados.nomeRemetente || 'participante',
      chatOrigem: dados.chatId,
      criadoEm: Date.now()
    };
    store.pendentesAprovacao = [...pendentes, pendente];
    salvar(store);
    const resumo = '"' + pedido.assunto + '" no grupo ' + (grupo.grupoNome || 'deste chat') +
      ', ' + pedido.descricaoQuando + ' (primeira: ' + formatarQuando(pedido.proximaEm) + ')';
    let avisou = false;
    if (avisarDonaPV) {
      avisou = await avisarDonaPV(sock,
        'Lu, pediram uma agenda pra mim aprovar contigo. 📅\n' +
        pendente.nomePedidoPor + ' quer que eu poste ' + resumo + '.\n' +
        'Responde citando esta mensagem com "sim" pra eu guardar ou "nao" pra recusar. (pedido #' + pendente.id + ')');
    }
    await responderTexto(sock, dados, avisou
      ? 'Anotei o pedido, mas nao guardo agenda de terceiro sem o OK da minha dona. Ja pedi pra ela no PV; se ela aprovar, eu agendo ' + resumo + '. 🙄'
      : 'Anotei o pedido, mas nao consegui falar com minha dona no PV agora pra pedir o OK. Nada ficou agendado ainda. 🙄',
      msgOriginal);
    await concluirAmpulheta();
    return true;
  }

  // Dona responde sim/nao no PV (citando o aviso, ou solto se so
  // houver um pendente; varios sem citar, lista numerada).
  async function tratarAprovacao(ctx) {
    const { sock, dados, msgOriginal, concluirAmpulheta } = ctx;
    if (!eDona(dados) || dados.ehGrupo) return false;
    const t = normalizar(dados.texto);
    const sim = /^(sim|pode|ok|aprovo|aprovado|autorizo|manda ver)\b/.test(t);
    const nao = /^(nao|nunca|recuso|negado|cancela isso)\b/.test(t);
    if (!sim && !nao) return false;
    const store = carregar();
    const pendentes = store.pendentesAprovacao
      .filter((p) => Date.now() - p.criadoEm < VALIDADE_PENDENTE_MS);
    if (!pendentes.length) return false;

    let alvo = null;
    const citado = String(dados.textoCitado || '');
    const mCodigo = citado.match(/#(A\d+)/) || String(dados.texto || '').match(/#(A\d+)/);
    if (mCodigo) alvo = pendentes.find((p) => p.id === mCodigo[1]) || null;
    const mNumero = t.match(/^(?:sim|nao|pode|ok)\s+(\d+)\b/);
    if (!alvo && mNumero) alvo = pendentes[Number(mNumero[1]) - 1] || null;
    if (!alvo && pendentes.length === 1) alvo = pendentes[0];
    if (!alvo) {
      const lista = pendentes.map((p, i) =>
        (i + 1) + '. ' + p.nomePedidoPor + ': "' + p.pedido.assunto + '" ' +
        p.pedido.descricaoQuando + ' (#' + p.id + ')').join('\n');
      await responderTexto(sock, dados,
        'Tem mais de um pedido esperando teu OK, Lu. Responde "sim <numero>" ou "nao <numero>", ou cita o aviso:\n' + lista,
        msgOriginal);
      await concluirAmpulheta();
      return true;
    }

    store.pendentesAprovacao = pendentes.filter((p) => p.id !== alvo.id);
    if (nao) {
      salvar(store);
      await responderTexto(sock, dados, 'Recusado, Lu. Nao guardei a agenda de ' + alvo.nomePedidoPor + ' sobre "' + alvo.pedido.assunto + '".', msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    const pedido = {
      ...alvo.pedido,
      grupoNome: alvo.pedido.grupoNomeDestino || alvo.pedido.grupoNome
    };
    const dadosPedido = {
      ...dados, ehGrupo: true, chatId: alvo.pedido.chatIdDestino,
      remetente: alvo.pedidoPor, nomeRemetente: alvo.nomePedidoPor
    };
    const agenda = await criarAgenda(sock, dadosPedido, msgOriginal, pedido, store, true);
    if (!agenda) {
      salvar(store);
      await responderTexto(sock, dados, 'Nao achei mais o grupo desse pedido, Lu. Nada foi agendado.', msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    await responderTexto(sock, dados,
      'Aprovado e agendado, Lu. 📅 Vou postar ' + resumoAgenda(agenda) + ' (pedido de ' + alvo.nomePedidoPor + ').',
      msgOriginal);
    await concluirAmpulheta();
    return true;
  }

  async function tratarLista(ctx) {
    const { sock, dados, msgOriginal, concluirAmpulheta } = ctx;
    const store = carregar();
    await registrarGrupo(sock, dados, store);
    salvar(store);
    const visiveis = agendasVisiveis(store, dados);
    if (!visiveis.length) {
      await responderTexto(sock, dados, 'Nenhuma agenda ativa por aqui. Pra criar: "de dois em dois dias posta nesse grupo sobre <assunto>". 🙄', msgOriginal);
    } else {
      const lista = visiveis.map((a, i) =>
        (i + 1) + '. ' + resumoAgenda(a) +
        (eDona(dados) && a.nomePedidoPor ? ' (pedido de ' + a.nomePedidoPor + ')' : '')).join('\n');
      await responderTexto(sock, dados, 'Agendas ativas: 📅\n' + lista + '\nPra apagar: "cancela a agenda <numero>".', msgOriginal);
    }
    await concluirAmpulheta();
    return true;
  }

  async function cancelarAgenda(ctx, store, agenda) {
    const { sock, dados, msgOriginal, concluirAmpulheta } = ctx;
    store.agendas = store.agendas.filter((a) => a.id !== agenda.id);
    salvar(store);
    aguardandoCancelamento.delete(dados.chatId + '|' + dados.remetente);
    await responderTexto(sock, dados,
      'Cancelada. 📅 Nao posto mais ' + resumoAgenda(agenda) + '.', msgOriginal);
    await concluirAmpulheta();
    return true;
  }

  async function tratarCancelar(ctx, pedido) {
    const { sock, dados, msgOriginal, concluirAmpulheta } = ctx;
    const store = carregar();
    let visiveis = agendasVisiveis(store, dados);
    if (pedido.assunto) {
      const alvo = normalizar(pedido.assunto);
      visiveis = visiveis.filter((a) => normalizar(a.assunto).includes(alvo));
    }
    if (!visiveis.length) {
      await responderTexto(sock, dados, 'Nao achei agenda ativa pra cancelar' +
        (pedido.assunto ? ' sobre "' + pedido.assunto + '"' : '') + '. 🙄', msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    if (pedido.numero) {
      const agenda = visiveis[pedido.numero - 1];
      if (!agenda) {
        await responderTexto(sock, dados, 'Nao tem agenda numero ' + pedido.numero + ' na lista. Manda "Jarves, agendas" pra ver. 🙄', msgOriginal);
        await concluirAmpulheta();
        return true;
      }
      return cancelarAgenda(ctx, store, agenda);
    }
    if (visiveis.length === 1) return cancelarAgenda(ctx, store, visiveis[0]);
    // Mais de uma: pergunta qual, lista numerada, recolhe a resposta.
    aguardandoCancelamento.set(dados.chatId + '|' + dados.remetente, {
      ids: visiveis.map((a) => a.id), criadoEm: Date.now()
    });
    const lista = visiveis.map((a, i) => (i + 1) + '. ' + resumoAgenda(a)).join('\n');
    await responderTexto(sock, dados,
      'Tem mais de uma agenda ativa. Qual eu cancelo? Responde o numero:\n' + lista, msgOriginal);
    await concluirAmpulheta();
    return true;
  }

  async function tratarRespostaCancelamento(ctx) {
    const { dados } = ctx;
    const chave = dados.chatId + '|' + dados.remetente;
    const espera = aguardandoCancelamento.get(chave);
    if (!espera) return false;
    if (Date.now() - espera.criadoEm > VALIDADE_PENDENTE_MS) {
      aguardandoCancelamento.delete(chave);
      return false;
    }
    const t = normalizar(dados.texto);
    const m = t.match(/^(?:a\s+)?(\d+)$/) || t.match(/\bcancela\s+(?:a\s+)?(\d+)\b/);
    if (!m) return false;
    const store = carregar();
    const visiveis = agendasVisiveis(store, dados);
    const ordenadas = espera.ids
      .map((id) => visiveis.find((a) => a.id === id)).filter(Boolean);
    const agenda = ordenadas[Number(m[1]) - 1];
    if (!agenda) {
      await responderTexto(ctx.sock, dados, 'Nao tem esse numero na lista que eu mandei. Responde um numero dela, ou "Jarves, agendas". 🙄', ctx.msgOriginal);
      await ctx.concluirAmpulheta();
      return true;
    }
    return cancelarAgenda(ctx, store, agenda);
  }

  async function perguntarFaltaAgenda(ctx, intencao) {
    const { sock, dados, msgOriginal, concluirAmpulheta } = ctx;
    aguardandoDadosAgenda.set(dados.chatId + '|' + dados.remetente, {
      bruto: intencao.bruto || dados.texto, criadoEm: Date.now()
    });
    const pergunta = intencao.falta[0] === 'texto'
      ? 'Qual o texto exato da mensagem? Manda entre aspas, tipo texto "oi, funciona".'
      : 'Pra quando? Diz tipo "daqui a 2 minutos", "daqui a 1 hora" ou "de dois em dois dias".';
    await responderTexto(sock, dados, pergunta + ' Posto aqui neste chat se tu nao disser outro grupo. 📅', msgOriginal);
    await concluirAmpulheta();
    return true;
  }

  async function tratarRespostaDadosAgenda(ctx) {
    const { dados } = ctx;
    const chave = dados.chatId + '|' + dados.remetente;
    const espera = aguardandoDadosAgenda.get(chave);
    if (!espera) return false;
    if (Date.now() - espera.criadoEm > VALIDADE_PENDENTE_MS) {
      aguardandoDadosAgenda.delete(chave);
      return false;
    }
    const combinado = espera.bruto + ' ' + dados.texto;
    const intencao = analisarIntencaoAgenda(combinado);
    if (!intencao) return false;
    if (intencao.tipo === 'incompleto') {
      return perguntarFaltaAgenda(ctx, { ...intencao, bruto: combinado });
    }
    aguardandoDadosAgenda.delete(chave);
    return tratarCriar(ctx, intencao);
  }

  async function tratarAgenda(ctx) {
    const { dados } = ctx;
    if (await tratarRespostaDadosAgenda(ctx)) return true;
    if (await tratarRespostaCancelamento(ctx)) return true;
    if (await tratarAprovacao(ctx)) return true;
    if (ehPedidoListaAgendas(dados.texto)) return tratarLista(ctx);
    const cancelar = analisarPedidoCancelar(dados.texto);
    if (cancelar) return tratarCancelar(ctx, cancelar);
    const intencao = analisarIntencaoAgenda(dados.texto);
    if (intencao && intencao.tipo === 'incompleto') return perguntarFaltaAgenda(ctx, intencao);
    if (intencao) return tratarCriar(ctx, intencao);
    return false;
  }

  // Postagem vencida: pesquisa na pasta do assunto e posta com fonte.
  async function montarPostagem(agenda) {
    if (agenda.textoLiteral) return agenda.textoLiteral;
    const consulta = /noticia|novidade/i.test(agenda.assunto)
      ? agenda.assunto + ' hoje'
      : agenda.assunto;
    const info = assuntosMod && assuntosMod.detectarAssunto
      ? assuntosMod.detectarAssunto(consulta, {}) : null;
    let base = null;
    if (prepararBaseFactual) {
      base = await prepararBaseFactual(consulta, null,
        info ? { fontePreferida: { ...info, consulta } } : {});
    }
    const temBase = base && base.blocoRefinado && !base.semBase;
    if (!temBase) {
      return 'Postagem agendada sobre "' + agenda.assunto + '": nao confirmei novidade ' +
        'na fonte agora, entao nao vou inventar. 🙄';
    }
    const links = (base.linksPermitidos || []).filter(Boolean);
    let corpo = '';
    if (llm && typeof llm.responder === 'function') {
      try {
        corpo = await llm.responder(
          'Material pesquisado:\n' + base.blocoRefinado +
          '\n\nEscreva a postagem agendada sobre "' + agenda.assunto + '" usando SO esse material: ' +
          'curta, direta, sem inventar fato, data ou nome que nao esteja nele. Sem markdown de titulo.',
          '', {
            maxTokens: 450,
            systemCurto: 'Voce escreve postagem curta de grupo em portugues, so com o material dado, sem inventar.'
          });
      } catch {}
    }
    if (!corpo || !String(corpo).trim()) {
      corpo = String(base.blocoRefinado).slice(0, 900);
    }
    let texto = '📅 ' + String(corpo).trim().slice(0, 1500);
    if (links.length && !texto.includes(links[0])) texto += '\nFonte: ' + links[0];
    return texto;
  }

  async function verificarVencidas(sock, agora = Date.now()) {
    if (!sock || postando) return 0;
    postando = true;
    let postadas = 0;
    try {
      const store = carregar();
      let mudou = false;
      for (const agenda of store.agendas) {
        if (agenda.ativa === false || agenda.proximaEm > agora) continue;
        try {
          const texto = comRodapeMensagemProgramada(await montarPostagem(agenda));
          if (enviarTextoUnico) {
            await enviarTextoUnico(sock, agenda.chatId, texto, null, { chatId: agenda.chatId, ehGrupo: true });
          } else {
            await sock.sendMessage(agenda.chatId, { text: texto });
          }
          postadas += 1;
          agenda.ultimaPostagemEm = agora;
        } catch (e) {
          if (errosMod && errosMod.registrarErro) {
            errosMod.registrarErro('agenda-postagem', e, { chatId: agenda.chatId });
          }
          console.error('[agenda] postagem falhou:', e.message);
        }
        // Recorrente agenda a proxima; unica sai da lista. Mesmo se
        // a postagem falhou, nao fica tentando em loop (anti-spam).
        const proxima = proximaDepois(agenda, agora);
        if (proxima) agenda.proximaEm = proxima;
        else agenda.ativa = false;
        mudou = true;
      }
      const antes = store.agendas.length;
      store.agendas = store.agendas.filter((a) => a.ativa !== false);
      if (store.agendas.length !== antes) mudou = true;
      if (mudou) salvar(store);
    } finally {
      postando = false;
    }
    return postadas;
  }

  function iniciarAgenda(obterSock) {
    if (timer) return timer;
    const tick = () => {
      const sock = typeof obterSock === 'function' ? obterSock() : obterSock;
      if (sock) verificarVencidas(sock).catch(() => {});
    };
    timer = setInterval(tick, 30 * 1000);
    if (timer.unref) timer.unref();
    tick();
    return timer;
  }

  return {
    tratarAgenda, iniciarAgenda, verificarVencidas, carregar,
    analisarPedidoAgenda, analisarIntencaoAgenda, ehIntencaoAgenda, ehPedidoListaAgendas, analisarPedidoCancelar
  };
}

module.exports = {
  criarFluxoAgenda, analisarPedidoAgenda, analisarIntencaoAgenda, ehIntencaoAgenda, ehPedidoListaAgendas,
  analisarPedidoCancelar, formatarQuando, proximaDepois, comRodapeMensagemProgramada
};
