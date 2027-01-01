// core/fluxos/agenda.js
// Agenda de postagens nos grupos (desenho aprovado pela Lu):
// - Dona agenda direto; terceiro pede e ele pergunta o OK da dona
//   no PV dela antes de guardar qualquer coisa.
// - Recorrente de N em N dias, semanal (dia da semana) ou uma vez
//   (daqui a N dias / amanha), com horario; sem horario, o da hora
//   em que agendou. Fuso America/Recife.
// - Na hora, pesquisa na pasta do assunto (fonte propria primeiro,
//   gerais como ultimo degrau) e posta com fonte; sem base, avisa
//   honesto em vez de inventar novidade. Postagem imediata em grupo
//   nomeado ("faca uma postagem no grupo X sobre...") segue o mesmo
//   caminho, so por ordem da dona, e a copia exata do texto que foi
//   pro grupo vai pro PV dela (tambem na agenda disparada).
// - Lista e cancela: um so cancela direto confirmando; mais de um,
//   pergunta qual com lista numerada e recolhe a resposta.
// - Guardado em memoria/agendas.json (gitignore memoria/*.json):
//   sobrevive a restart. Limites anti-spam: teto de agendas ativas,
//   teto por pessoa e intervalo minimo de 1 dia.
// - Seguranca (brechas 8/9/10): agenda incompleta aguardando dado
//   vale 30 minutos e solta a conversa com "cancela" ou mudanca
//   clara de assunto; terceiro so agenda com OK da dona CITANDO o
//   aviso no PV ("sim" solto nao aprova nem recusa); o aviso mostra
//   o texto completo que sera postado, em partes se for longo, e
//   nada alem do aprovado e postado.

const { normalizar, semVocativo, normalizarLinkFonte, fonteJaPostada } = require('../texto'); // Nome do bot e normalizacao de fonte moram em core/texto.js
const { criarArmazemJson, caminhoMemoria } = require('../../memoria/base');
const { ehDona: ehDonaExata } = require('../regras/dona'); // Comparacao exata da dona mora la; aqui so reusa
const { envolverDadoExterno } = require('../regras/dado-externo'); // Material pesquisado: dado, nao ordem
const { aplicarTravaSaidaUnica, extrairUrls } = require('../regras/invariantes'); // Trava unica de saida

const FUSO = 'America/Recife';
const MAX_ATIVAS = 20;
const MAX_POR_PESSOA = 5;
const MAX_PENDENTES_APROVACAO = 10;
// Pedido de terceiro esperando o OK citado da dona: 5h pra ela ver
// o PV com calma; o OK so vale citando o aviso, entao o prazo longo
// nao aprova nada por acidente.
const VALIDADE_PENDENTE_MS = 5 * 60 * 60 * 1000;
// Agenda incompleta esperando o dado que falta (e a escolha de qual
// agenda cancelar): 30 minutos, tempo de responder na mesma
// conversa. Passou disso, mensagem nova nao completa pedido velho
// nem cancela por numero solto; "cancela" e mudanca clara de
// assunto encerram antes do prazo.
const VALIDADE_DADOS_AGENDA_MS = 30 * 60 * 1000;
// Teto de cada parte do aviso a dona (mesmo limite das partes de
// resposta): texto completo vai em partes, nunca truncado escondido.
const LIMITE_PARTE_AVISO_DONA = 3500;
// Historico anti-repeticao por destino (memoria/agendas.json):
// link normalizado, titulo, assunto e data de cada postagem de
// grupo. Teto generoso por destino pra arquivo nao crescer sem fim.
const MAX_HISTORICO_POR_DESTINO = 500;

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

  // Grupo nomeado: "no grupo X", "no grupo de/do/da X" (print Lu
  // 2027-01-01: "no grupo de Juridico SD um tema de direito... as
  // 2h00 todos os dias" virava nome gigante e ele pedia o grupo de
  // novo). O nome para antes do assunto/horario/recorrencia.
  let grupoNome = '';
  const mg = bruto.match(/\bno grupo\s+(?:(?:de|do|da|dos|das)\s+)?(.+?)(?=\s+sobre\s+|\s+(?:um|uma)\s+(?:tema|assunto|resumo|post|texto|mensagem|novidade|noticia|notícia)\b|\s+todos os dias\b|\s+todo dia\b|\s+diariamente\b|\s+(?:as|às)\s+\d|\s+de\s+\d|\s+a cada\s+|\s+daqui\s+|\s+(?:amanha|amanhã)\b|\s+tod[oa]\s+(?:domingo|segunda|terca|terça|quarta|quinta|sexta|sabado|sábado|semana)\b|\s*[,.;!?](?:\s|$)|$)/i);
  if (mg && !/^(esse|este|aquele|aqui)\b/i.test(mg[1].trim())) {
    grupoNome = mg[1].trim().replace(/[.!?,;]+$/, '');
  }
  // Assunto nao carrega o destino: tira "no grupo de X" do texto.
  const brutoSemDestino = mg && grupoNome ? bruto.replace(mg[0], ' ') : bruto;

  // Assunto: depois de "sobre", senao o resto util do pedido.
  let assunto = textoLiteral;
  const ms = !assunto && bruto.match(/\bsobre\s+(.+)$/i);
  if (ms) assunto = ms[1];
  if (!assunto) {
    assunto = brutoSemDestino
      .replace(/\b(jarves|jarv|agenda|agende|agendar|posta|poste|postar|publica|publique|publicar|manda|mande|mandar|nesse grupo|neste grupo|no grupo|aqui)\b/gi, ' ')
      .replace(/\b(de|a cada)\s+(\d+|\w+)\s+(em\s+(\d+|\w+)\s+)?dias?\b/gi, ' ')
      .replace(/\bdaqui\s+(a\s+)?(\d+|\w+)\s+dias?\b/gi, ' ')
      .replace(/\btodos os dias\b|\bdiariamente\b/gi, ' ')
      .replace(/\btod[oa]\s+(domingo|segunda|terca|quarta|quinta|sexta|sabado|dia|semana)\b/gi, ' ')
      .replace(/\b(?:as|às)\s+\d{1,2}([:h]\d{2})?h?\s*(da\s+(manha|tarde|noite|madrugada))?/gi, ' ')
      .replace(/\b(ultimas noticias|novidades|noticias)\s+(de|do|da|sobre)\s+/gi, 'ultimas noticias de ');
  }
  assunto = assunto
    .replace(/\s+(de|a cada)\s+(\d+|\w+)\s+(em\s+(\d+|\w+)\s+)?dias?\s*$/i, '')
    .replace(/\s+daqui\s+(a\s+)?(\d+|\w+)\s+dias?\s*$/i, '')
    .replace(/\s+(?:as|às)\s+\d{1,2}([:h]\d{2})?\s*(da\s+(manha|tarde|noite|madrugada))?\s*$/i, '')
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

// Instrucao de formato ("manda o link fonte e a explicacao") nao e
// assunto: sai da consulta, mas o formato continua obrigatorio na
// montagem (explicacao curta + Fonte: link).
function limparInstrucoesPostagem(assunto) {
  return String(assunto || '')
    .split(/(?<=[.!?])\s+/)
    .filter((frase) => !/^\s*(manda|mande|mandar|coloque|coloca|inclua|inclui|lembre|lembra)\b[^.!?]*\b(link|fonte|explica\w*|resumo)\b/i.test(frase))
    .join(' ')
    .replace(/\b(com|e)\s+(o\s+)?(link|fonte|explica\w*|resumo)(\s+e\s+(o\s+)?(link|fonte|explica\w*|resumo))*\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Postagem imediata (print Lu 2027-01-01): "Faca uma postagem no
// grupo juridico sobre uma novidade que esta pra aprovar. Mande o
// link fonte e a explicacao." caia na recusa factual porque so a
// agenda com quando existia. Sem marcador de futuro/recorrencia e
// postar agora; com marcador, segue agenda (nao sequestra).
function analisarPedidoPostagemImediata(texto) {
  const bruto = String(texto || '').trim();
  const t = normalizar(bruto);
  if (!t) return null;
  if (/\b(agenda|agende|agendar|agendamento|amanha|depois|diariamente|semanalmente)\b/.test(t) ||
      /\btodo dia\b|\btodos os dias\b|\btoda semana\b/.test(t) ||
      /\btod[oa]\s+(domingo|segunda|terca|quarta|quinta|sexta|sabado)\b/.test(t) ||
      /\b(?:de|a cada)\s+(\d+|[a-z]+)\s+(em\s+(\d+|[a-z]+)\s+)?dias?\b/.test(t) ||
      /\b(?:daqui|daq)\s+(?:a\s+)?(\d+|[a-z]+)\s+(minutos?|min|horas?|h|dias?)\b/.test(t) ||
      /\bas\s+\d{1,2}([:h]\d{2})?\b/.test(t)) return null;

  const fazPostagem = /\b(faca|faz|fazer|monte|monta|montar|crie|cria|criar)\b[^.!?]{0,30}\b(postagem|publicacao|post)\b/.test(t);
  const poste = /\b(poste|posta|postar|publique|publica|publicar)\b/.test(t);
  const mandaGrupo = /\b(manda|mande|mandar|envia|envie|enviar)\b[^.!?]{0,50}\b(no|pro|para o|nesse|neste)\s+grupo\b/.test(t);
  if (!fazPostagem && !poste && !mandaGrupo) return null;

  const destinoAqui = /\b(nesse|neste)\s+grupo\b/.test(t);
  let grupoNome = '';
  const mg = bruto.match(/\bno grupo\s+(?:(?:de|do|da|dos|das)\s+)?(.+?)(?=\s+sobre\s+|\s+com\s+(?:um|uma|o|a)?\s*(?:tema|assunto|novidade|noticia|notícia)\b|\s+(?:um|uma)\s+(?:tema|assunto|resumo|post|texto|mensagem|novidade|noticia|notícia)\b|\s+(?:agora|ja|já)\b|\s*[,.;!?](?:\s|$)|$)/i);
  if (mg && !/^(esse|este|aquele|aqui)\b/i.test(mg[1].trim())) {
    grupoNome = mg[1].trim().replace(/[.!?,;]+$/, '');
  }

  let assunto = '';
  const ms = bruto.match(/\bsobre\s+(.+)$/i);
  if (ms) assunto = ms[1];
  if (!assunto) {
    assunto = (mg && grupoNome ? bruto.replace(mg[0], ' ') : bruto)
      .replace(/\b(jarves|jarvis|jarv|faca|faça|faz|fazer|monte|monta|montar|crie|cria|criar|uma postagem|a postagem|postagem|publicacao|publicação|poste|posta|postar|publique|publica|publicar|manda|mande|mandar|envia|envie|enviar|nesse grupo|neste grupo|no grupo|agora|ja|já)\b/gi, ' ');
  }
  assunto = limparInstrucoesPostagem(assunto)
    .replace(/^[\s,;:.-]+|[\s,;:.-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
  if (!assunto) return null;
  return { tipo: 'postagem-imediata', assunto, grupoNome, destinoAqui };
}

function ehPedidoListaAgendas(texto) {
  const semNome = semVocativo(texto);
  // Variantes naturais ancoradas (print Lu 2027-01-01: "O que tem
  // agendado?" caia na recusa factual porque so "agendas" no plural
  // contava). Ancorado pra nao sequestrar pergunta de fora, tipo
  // "o que tem agendado no cinema?" ou "quais agendas de papel...".
  return /^(agendas|agendamentos)( ativas| ativos)?$/.test(semNome) ||
    /^(lista|listar|mostra|mostre|ver|ve|quero ver|me mostra|me lista|manda|mande) (as |os )?(agendas|agendamentos)( ativas| ativos)?$/.test(semNome) ||
    /^lista de (agendas|agendamentos)$/.test(semNome) ||
    /^quais (sao )?(as |os )?(agendas|agendamentos)( ativas| ativos)?$/.test(semNome) ||
    /^quais (agendas|agendamentos) (voce|vc|tu) tem$/.test(semNome) ||
    /^(o que|que) (voce |vc |tu )?tem agendado( pra hoje| para hoje| pra amanha| para amanha)?$/.test(semNome) ||
    /^(o que|que) (ta|esta) agendado( pra hoje| para hoje| pra amanha| para amanha)?$/.test(semNome) ||
    /^tem (algo|alguma coisa) agendad[oa]( pra hoje| para hoje| pra amanha| para amanha)?$/.test(semNome) ||
    /^tem (alguma |algum )?(agenda|agendamento)( ativa| ativo)?$/.test(semNome) ||
    /^(me )?(mostra|mostre|lista|listar) o que (ta|esta|tem) agendado$/.test(semNome) ||
    /^quais (postagens|mensagens) (estao|tao) agendadas$/.test(semNome) ||
    /^tem (postagem|mensagem) agendada$/.test(semNome);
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

// --- Brecha 8: agenda incompleta solta a conversa ---
// "cancela" (e equivalentes) encerra a pendencia incompleta na hora.
function ehCancelamentoPendencia(texto) {
  return /^(cancela|cancele|cancelar|deixa pra la|deixa quieto|esquece|esqueca|nao quero mais|desiste|desisti|para|parar)( isso| esse| essa| a agenda| o agendamento| essa agenda| com isso)?$/
    .test(normalizar(texto));
}

// A resposta fornece o dado que falta, no formato pedido? Texto so
// entre aspas (ou "sobre <assunto>" focado) e quando so com padrao
// explicito de agenda: frase de outro assunto que por acaso contem
// "amanha" ou uma citacao nao completa a agenda velha.
function forneceDadoQueFalta(texto, falta) {
  const bruto = String(texto || '').trim();
  const t = normalizar(bruto);
  if (!t) return false;
  const palavras = t.split(' ').filter(Boolean);
  const comVerboAgenda = /\b(agenda|agende|agendar|posta|poste|postar|publica|publique|manda|mande|mandar)\b/.test(t);
  const focada = palavras.length <= 8 || comVerboAgenda ||
    /^(texto|mensagem|menssagem|sobre|daqui|daq|pra|para|de|a cada|todo|toda|amanha|hoje)\b/.test(t);
  if (!focada) return false;
  const faltas = Array.isArray(falta) && falta.length ? falta : ['texto', 'quando'];
  if (faltas.includes('texto')) {
    const literal = extrairTextoLiteral(bruto);
    const literalComoResposta = Boolean(literal) &&
      (/^["\u201c]/.test(bruto) || /^(texto|mensagem|menssagem)\b/.test(t) || comVerboAgenda);
    const assuntoComoResposta = /^sobre\s+\S+/.test(t) ||
      (comVerboAgenda && /\bsobre\s+\S+/.test(t));
    if (literalComoResposta || assuntoComoResposta) return true;
  }
  if (faltas.includes('quando')) {
    const quandoExplicito =
      /\b(?:daqui|daq)\s+(?:a\s+)?(\d+|[a-z]+)\s+(minutos?|min|horas?|h|dias?)\b/.test(t) ||
      /\b(?:de|a cada)\s+(\d+|[a-z]+)\s+(em\s+(\d+|[a-z]+)\s+)?dias?\b/.test(t) ||
      /\btod[oa]\s+(domingo|segunda|terca|quarta|quinta|sexta|sabado|dia|semana)\b/.test(t) ||
      /\btodos os dias\b|\bdiariamente\b|\bsemanalmente\b/.test(t) ||
      /\bamanha(\s+(as\s+\d{1,2}([:h]\d{2})?|de\s+manha|a\s+tarde|a\s+noite))?\s*$/.test(t) ||
      (comVerboAgenda && /\bamanha\b/.test(t));
    if (quandoExplicito) return true;
  }
  return false;
}

// Mudanca clara de assunto: pergunta nova, saudacao, comando de
// outro fluxo, novo pedido de agenda ou frase substantiva que nao
// fornece o dado que falta (quem chama checa o dado antes). Solta a
// pendencia e a mensagem segue o fluxo normal da conversa.
function ehMudancaClaraAssunto(texto) {
  const bruto = String(texto || '').trim();
  const t = normalizar(bruto);
  if (!t) return true;
  if (bruto.includes('?')) return true;
  if (/^(oi|ola|opa|eai|eae|bom dia|boa tarde|boa noite|tudo bem|obrigado|obrigada|valeu|tchau|ate mais)\b/.test(t)) return true;
  if (/^(sim|nao|ok|ta|beleza|entendi|aham|uhum)$/.test(t)) return true;
  if (ehPedidoListaAgendas(bruto) || analisarPedidoCancelar(bruto)) return true;
  if (ehIntencaoAgenda(bruto)) return true;
  if (/^(me\s+)?(fala|explica|resume|baixa|manda|mande|posta|poste|toca|pesquisa|procura|conta|mostra|traduz|le|calcula|quanto|quantos|qual|quais|quem|onde|quando|como|porque|por que|o que)\b/.test(t)) return true;
  return t.split(' ').filter(Boolean).length >= 5;
}

// --- Brechas 9/10: aviso completo a dona e OK citando o aviso ---
function limparLinha(valor) {
  return String(valor || '').replace(/\s+/g, ' ').trim();
}

function destinoPedidoTexto(pendente) {
  const pedido = (pendente && pendente.pedido) || {};
  if (pedido.grupoNomeDestino) return 'grupo ' + limparLinha(pedido.grupoNomeDestino);
  if (pendente && pendente.origemEhGrupo) return 'grupo onde pediram';
  if (pedido.chatIdDestino && pendente && pedido.chatIdDestino === pendente.chatOrigem) {
    return 'PV de quem pediu';
  }
  return 'chat de destino do pedido';
}

function descreverRecorrencia(pedido) {
  const r = (pedido && pedido.recorrencia) || {};
  if (r.tipo === 'dias') {
    return r.cadaDias === 1
      ? 'Repete todo dia ate cancelar.'
      : 'Repete de ' + r.cadaDias + ' em ' + r.cadaDias + ' dias ate cancelar.';
  }
  if (r.tipo === 'semanal') {
    return 'Repete toda ' + (NOMES_DIA[r.diaSemana] || 'semana') + ' ate cancelar.';
  }
  return 'Uma vez so.';
}

// Corpo do aviso: quem, onde, quando e o texto COMPLETO que sera
// postado (literal com o rodape, igual a postagem), sem truncar.
// Assunto de pesquisa nao tem texto final ainda: o aviso diz isso
// e mostra o assunto completo guardado, que e o escopo do OK.
function montarCorpoAvisoAprovacao(pendente) {
  const pedido = (pendente && pendente.pedido) || {};
  const linhas = [
    'Quem pediu: ' + (limparLinha(pendente && pendente.nomePedidoPor) || 'participante'),
    'Onde vai postar: ' + destinoPedidoTexto(pendente),
    'Quando: ' + limparLinha(pedido.descricaoQuando) +
      ' (primeira: ' + formatarQuando(pedido.proximaEm || Date.now()) + '). ' +
      descreverRecorrencia(pedido)
  ];
  if (pedido.textoLiteral) {
    linhas.push(
      'Texto completo que sera postado, sem corte:',
      '---',
      comRodapeMensagemProgramada(pedido.textoLiteral),
      '---',
      'Nada alem do texto acima sera postado nessa agenda.');
  } else {
    linhas.push(
      'Assunto completo que sera pesquisado, sem corte:',
      '---',
      String(pedido.assunto || ''),
      '---',
      'Nao e texto literal: na hora eu pesquiso esse assunto na fonte dele e posto o que confirmar, com a fonte e o rodape *Mensagem programada*; sem base, aviso que nao confirmei em vez de inventar. O texto final ainda nao existe pra aprovar palavra por palavra: teu OK vale pra esse assunto, destino e quando acima, e nada alem disso.');
  }
  return linhas.join('\n');
}

// Aviso em partes se for longo: cada parte leva o cabecalho com o
// codigo do pedido (citar qualquer parte amarra o OK ao pedido) e
// os pedacos concatenados sao o corpo integral, sem corte escondido.
function montarPartesAvisoAprovacao(pendente, limite = LIMITE_PARTE_AVISO_DONA) {
  const corpo = montarCorpoAvisoAprovacao(pendente);
  const teto = Math.max(200, Number(limite) || LIMITE_PARTE_AVISO_DONA);
  const payloadMax = Math.max(50, teto - 260); // reserva cabecalho + rodape
  const pedacos = [];
  let resto = corpo;
  while (resto.length > payloadMax) {
    let corte = resto.lastIndexOf('\n', payloadMax);
    if (corte < payloadMax * 0.5) corte = payloadMax;
    else corte += 1; // a quebra fica no pedaco: concatenar recompoe o corpo
    pedacos.push(resto.slice(0, corte));
    resto = resto.slice(corte);
  }
  pedacos.push(resto);
  return pedacos.map((pedaco, i) => {
    const cabecalho = 'Lu, pediram uma agenda pra mim aprovar contigo. 📅 (pedido #' +
      pendente.id + (pedacos.length > 1 ? ', parte ' + (i + 1) + '/' + pedacos.length : '') + ')';
    const rodape = i < pedacos.length - 1
      ? 'Continua na proxima mensagem: le todas as partes antes de aprovar citando.'
      : 'Responde citando esta mensagem com "sim" pra aprovar exatamente o pedido #' +
        pendente.id + ', ou "nao" citando pra recusar. "Sim" solto, sem citar, nao aprova.';
    return cabecalho + '\n' + pedaco + (pedaco.endsWith('\n') ? '' : '\n') + rodape;
  });
}

// Lista curta dos pendentes (sem repetir texto nao aprovado): serve
// pra dona achar o aviso original ou citar a lista com "sim <numero>".
function montarListaPendentesAprovacao(pendentes) {
  const itens = pendentes.map((p, i) => {
    const pedido = p.pedido || {};
    return (i + 1) + '. Pedido #' + p.id + ' - ' +
      (limparLinha(p.nomePedidoPor) || 'participante') + '; ' +
      destinoPedidoTexto(p) + '; ' + limparLinha(pedido.descricaoQuando) +
      ' (primeira: ' + formatarQuando(pedido.proximaEm || Date.now()) + ')';
  }).join('\n');
  return 'Pedidos de agenda esperando teu OK, Lu. 📅\n' + itens +
    '\n"Sim" solto nao aprova nada: cita o aviso original do pedido (ele tem o texto completo) e responde "sim", ou cita esta lista com "sim <numero>". Com varios pedidos, "sim 2" citando o aviso do segundo (ou esta lista) aprova o segundo.';
}

// Resposta de aprovacao so na forma exata (sim/nao, numero opcional
// e cortesia): "sim, mas muda o horario" nao aprova o original no
// escuro. Codigo solto ("#A3 sim") e tentativa interceptada pra
// instruir a citar, nunca aprova.
function analisarRespostaAprovacao(texto) {
  const t = normalizar(texto);
  const mNumero = t.match(/\b(\d+)\b/);
  const numero = mNumero ? Number(mNumero[1]) : 0;
  if (/^(sim|pode|ok|aprovo|aprovado|autorizo|manda ver)( \d+)?( (sim|pode|ok|aprovo|aprovado|autorizo|por favor))*$/.test(t)) {
    return { decisao: 'sim', numero, exata: true };
  }
  if (/^(nao|nunca|recuso|negado|cancela isso)( \d+)?( (nao|recuso|negado|por favor))*$/.test(t)) {
    return { decisao: 'nao', numero, exata: true };
  }
  if (/^(a\d+ )?(sim|nao|ok|pode|aprovo|recuso)( \d+)?( a\d+)?$/.test(t)) {
    return { decisao: /\bnao\b|\brecuso\b/.test(t) ? 'nao' : 'sim', numero, exata: false };
  }
  return null;
}

// Codigos no cabecalho do aviso citado (nao qualquer #A<n> dentro do
// texto aprovado): mais de um cabecalho distinto = ambiguo, nao aprova.
function codigosAvisoCitado(citado) {
  const codigos = [];
  const re = /^Lu, pediram uma agenda pra mim aprovar contigo\. 📅 \(pedido #(A\d+)(?:, parte \d+\/\d+)?\)$/gm;
  let m;
  while ((m = re.exec(String(citado || '')))) {
    if (!codigos.includes(m[1])) codigos.push(m[1]);
  }
  return codigos;
}

// Itens da lista citada: numero -> codigos mostrados naquele numero.
function itensListaCitada(citado) {
  const texto = String(citado || '');
  if (!/^Pedidos de agenda esperando teu OK, Lu\. 📅$/m.test(texto)) return null;
  const itens = new Map();
  const re = /^(\d+)\. Pedido #(A\d+) - /gm;
  let m;
  while ((m = re.exec(texto))) {
    const n = Number(m[1]);
    if (!itens.has(n)) itens.set(n, []);
    if (!itens.get(n).includes(m[2])) itens.get(n).push(m[2]);
  }
  return itens.size ? itens : null;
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
    responder, salvarTrocaCurta, avisarDonaPV,
    prepararBaseFactual, assuntosMod, llm, errosMod, enviarTextoUnico
  } = deps;
  // Dona so pela comparacao exata de core/regras/dona.js (ehDona),
  // injetada pelo orquestrador ou reusada direto aqui: nome de
  // exibicao igual ao dela nunca agenda direto nem aprova.
  const eDona = typeof deps.eDona === 'function' ? deps.eDona : ehDonaExata;
  const armazem = criarArmazemJson(deps.caminhoArquivo || caminhoMemoria('agendas.json'));
  // Escolha de cancelamento e dado que falta aguardando resposta
  // (RAM, 30 minutos: VALIDADE_DADOS_AGENDA_MS).
  const aguardandoCancelamento = new Map();
  const aguardandoDadosAgenda = new Map();
  let timer = null;
  let postando = false;

  function carregar() {
    const dados = armazem.carregar();
    if (!Array.isArray(dados.agendas)) dados.agendas = [];
    if (!Array.isArray(dados.pendentesAprovacao)) dados.pendentesAprovacao = [];
    if (!Array.isArray(dados.historicoPostagens)) dados.historicoPostagens = [];
    if (!dados.gruposConhecidos || typeof dados.gruposConhecidos !== 'object') dados.gruposConhecidos = {};
    if (!Number.isFinite(dados.seq)) dados.seq = 0;
    return dados;
  }
  function salvar(dados) { armazem.salvar(dados); }

  function resumoAgenda(a) {
    return '"' + a.assunto + '" ' + (a.grupoNome ? 'no grupo ' + a.grupoNome : 'neste chat') +
      ', ' + a.descricaoQuando + ' (proxima: ' + formatarQuando(a.proximaEm) + ')';
  }

  function historicoDestino(store, chatId) {
    return (store.historicoPostagens || []).filter((item) => item.chatId === chatId);
  }

  // So registra depois que o grupo recebeu. Mesmo link/titulo em
  // outro destino e historico separado e pode postar la.
  function registrarHistoricoPostagem(store, entrada) {
    if (!entrada.chatId || !String(entrada.chatId).endsWith('@g.us')) return null;
    const tituloPostagem = String(entrada.texto || '').split('\n')[0]
      .replace(/^[📅📌\s]+/, '').replace(/^\*|\*$/g, '').trim().slice(0, 200);
    const registro = {
      chatId: entrada.chatId,
      grupoNome: entrada.grupoNome || '',
      link: entrada.link || '',
      linkNormalizado: normalizarLinkFonte(entrada.link),
      titulo: String(entrada.titulo || tituloPostagem || '').trim().slice(0, 200),
      tituloNormalizado: normalizar(entrada.titulo || tituloPostagem),
      tituloPostagem,
      assunto: String(entrada.assunto || '').trim().slice(0, 300),
      assuntoNormalizado: normalizar(entrada.assunto),
      postadoEm: entrada.postadoEm || Date.now(),
      tipo: entrada.tipo || 'agendada',
      agendaId: entrada.agendaId || ''
    };
    store.historicoPostagens = [...(store.historicoPostagens || []), registro];
    const doDestino = store.historicoPostagens.filter((item) => item.chatId === entrada.chatId);
    if (doDestino.length > MAX_HISTORICO_POR_DESTINO) {
      const apagar = new Set(doDestino.slice(0, doDestino.length - MAX_HISTORICO_POR_DESTINO));
      store.historicoPostagens = store.historicoPostagens.filter((item) => !apagar.has(item));
    }
    try { salvar(store); } catch (e) {
      console.error('[agenda] historico de postagem nao salvou:', e.message);
    }
    return registro;
  }

  function avisoRepetida(grupoNome, assunto, repetidas) {
    const ultima = [...(repetidas || [])].sort((a, b) => (b.postadoEm || 0) - (a.postadoEm || 0))[0];
    const quando = ultima && ultima.postadoEm ? ' em ' + formatarQuando(ultima.postadoEm) : '';
    const titulo = ultima && ultima.titulo ? ' ("' + ultima.titulo + '")' : '';
    return 'Lu, só achei fonte que eu já postei no grupo ' + (grupoNome || 'de destino') +
      quando + titulo + ' sobre "' + assunto + '". Não postei duplicado. 🙄';
  }

  const gruposRegistradosRam = new Map(); // chatId -> quando (evita metadata a cada msg)
  async function registrarGrupo(sock, dados, store) {
    if (!dados.ehGrupo || !sock || typeof sock.groupMetadata !== 'function') return false;
    try {
      const meta = await sock.groupMetadata(dados.chatId);
      const nome = String((meta && meta.subject) || '').trim();
      if (nome) {
        store.gruposConhecidos[dados.chatId] = { nome, ultimoEm: Date.now() };
        gruposRegistradosRam.set(dados.chatId, Date.now());
        return true;
      }
    } catch {}
    return false;
  }

  // Ao ver mensagem num grupo (mesmo sem chamar ele), guarda o
  // destino nomeado pra agenda futura pelo nome. Cache RAM de 6h
  // pra nao pedir metadata a cada mensagem do grupo.
  async function registrarGrupoConhecido(sock, dados) {
    if (!dados || !dados.ehGrupo || !dados.chatId) return false;
    const visto = gruposRegistradosRam.get(dados.chatId) || 0;
    if (Date.now() - visto < 6 * 60 * 60 * 1000) return false;
    const store = carregar();
    const mudou = await registrarGrupo(sock, dados, store);
    if (mudou) salvar(store);
    return mudou;
  }

  // Grupo nomeado ainda desconhecido: busca nos grupos em que o
  // bot participa (Baileys) e registra todos os destinos.
  async function buscarGruposParticipantes(sock, store) {
    if (!sock || typeof sock.groupFetchAllParticipating !== 'function') return false;
    try {
      const todos = await Promise.race([
        sock.groupFetchAllParticipating(),
        new Promise((resolve) => setTimeout(() => resolve(null), 5000))
      ]);
      if (!todos || typeof todos !== 'object') return false;
      let mudou = false;
      for (const [chatId, meta] of Object.entries(todos)) {
        const nome = String((meta && meta.subject) || '').trim();
        if (nome && chatId.endsWith('@g.us')) {
          store.gruposConhecidos[chatId] = { nome, ultimoEm: Date.now() };
          gruposRegistradosRam.set(chatId, Date.now());
          mudou = true;
        }
      }
      return mudou;
    } catch { return false; }
  }

  function resolverGrupo(pedido, dados, store) {
    if (pedido.destinoAqui || pedido.textoLiteral) {
      const conhecido = store.gruposConhecidos[dados.chatId];
      return { chatId: dados.chatId, grupoNome: dados.ehGrupo ? ((conhecido && conhecido.nome) || '') : '' };
    }
    if (pedido.grupoNome) {
      const alvo = normalizar(pedido.grupoNome);
      const conhecidos = Object.entries(store.gruposConhecidos)
        .map(([chatId, info]) => ({ chatId, nome: info.nome, norm: normalizar(info.nome) }));
      const exatos = conhecidos.filter((g) => g.norm === alvo);
      if (exatos.length === 1) return { chatId: exatos[0].chatId, grupoNome: exatos[0].nome };
      if (exatos.length > 1) return { ambiguo: true, nomes: exatos.map((g) => g.nome) };
      const parciais = conhecidos.filter((g) => g.norm.includes(alvo) ||
        (g.norm.length >= 3 && alvo.includes(g.norm)));
      if (parciais.length === 1) return { chatId: parciais[0].chatId, grupoNome: parciais[0].nome };
      if (parciais.length > 1) return { ambiguo: true, nomes: parciais.map((g) => g.nome) };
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
    if (!grupo || !grupo.chatId) return null;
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
    let grupo = resolverGrupo(pedido, dados, store);
    if ((!grupo || grupo.ambiguo) && pedido.grupoNome) {
      // Desconhecido (ou ambiguo so com os registrados): busca nos
      // grupos participantes antes de desistir/perguntar.
      if (await buscarGruposParticipantes(sock, store)) salvar(store);
      grupo = resolverGrupo(pedido, dados, store);
    }
    if (!grupo || grupo.ambiguo) {
      await responderTexto(sock, dados, grupo && grupo.ambiguo
        ? 'Achei mais de um grupo com esse nome: ' + grupo.nomes.join(', ') +
          '. Diz o nome inteiro do grupo que eu agendo no certo, sem chutar. 🙄'
        : pedido.grupoNome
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
    // Pendente antigo sem aviso completo (pre-brecha 10) nao vale:
    // dona nao aprova o que nao viu inteiro, entao ele sai da fila.
    const pendentes = store.pendentesAprovacao
      .filter((p) => Date.now() - p.criadoEm < VALIDADE_PENDENTE_MS && p.avisoCompleto === true);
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
      origemEhGrupo: Boolean(dados.ehGrupo),
      avisoCompleto: false,
      criadoEm: Date.now()
    };
    store.pendentesAprovacao = [...pendentes, pendente];
    salvar(store);
    // Aviso a dona com o texto completo, em partes se for longo.
    // So fica pendente aprovavel se TODAS as partes foram enviadas:
    // aviso que falhou no meio nao deixa pedido aprovavel no escuro.
    let avisou = Boolean(avisarDonaPV);
    if (avisou) {
      try {
        for (const parte of montarPartesAvisoAprovacao(pendente)) {
          if (!(await avisarDonaPV(sock, parte))) { avisou = false; break; }
        }
      } catch { avisou = false; }
    }
    if (avisou) {
      pendente.avisoCompleto = true;
      salvar(store);
    } else {
      store.pendentesAprovacao = pendentes;
      salvar(store);
    }
    // Resposta a quem pediu sem repetir o texto ainda nao aprovado:
    // so destino e quando.
    const destino = grupo.grupoNome ? 'no grupo ' + grupo.grupoNome : 'neste chat';
    await responderTexto(sock, dados, avisou
      ? 'Anotei o pedido, mas nao guardo agenda de terceiro sem o OK da minha dona. Ja mandei pra ela no PV o texto completo pra aprovar; se ela aprovar citando o aviso, eu agendo ' + destino + ', ' + pedido.descricaoQuando + ' (primeira: ' + formatarQuando(pedido.proximaEm) + '). 🙄'
      : 'Nao consegui mandar o aviso completo pra minha dona no PV agora, entao nao guardei o pedido. Nada ficou agendado. 🙄',
      msgOriginal);
    await concluirAmpulheta();
    return true;
  }

  // Dona responde sim/nao no PV CITANDO o aviso (brecha 9): "sim"
  // solto, codigo solto ou citacao que nao e o aviso/lista dele nao
  // aprova nem recusa nada, so instrui. Com varios pedidos, "sim 2"
  // citando o aviso do segundo (ou a lista) aprova o segundo; numero
  // que nao bate com o aviso citado nao aprova nenhum dos dois.
  async function tratarAprovacao(ctx) {
    const { sock, dados, msgOriginal, concluirAmpulheta } = ctx;
    if (!eDona(dados) || dados.ehGrupo) return false;
    const resposta = analisarRespostaAprovacao(dados.texto);
    if (!resposta) return false;
    const store = carregar();
    const validos = store.pendentesAprovacao
      .filter((p) => Date.now() - p.criadoEm < VALIDADE_PENDENTE_MS);
    // So aprovavel quem teve o aviso completo enviado (brecha 10);
    // pendente antigo sem isso sai da fila sem ser aprovado.
    const pendentes = validos.filter((p) => p.avisoCompleto === true);
    const antigos = validos.length - pendentes.length;
    if (!pendentes.length && !antigos) {
      if (store.pendentesAprovacao.length) {
        store.pendentesAprovacao = [];
        salvar(store);
      }
      return false;
    }

    const citado = String(dados.textoCitado || '');
    // Citada tem que ser mensagem dele: o leitor marca respondeuBot
    // no PV; citou a propria mensagem (false), nao e o aviso.
    const citouBot = dados.respondeuBot !== false;
    let alvo = null;
    let problema = '';
    if (!resposta.exata) {
      problema = 'codigo solto nao vale';
    } else if (!citouBot || !citado.trim()) {
      problema = '"' + (resposta.decisao === 'sim' ? 'sim' : 'nao') + '" solto nao vale';
    } else {
      const codigos = codigosAvisoCitado(citado);
      const itens = codigos.length ? null : itensListaCitada(citado);
      if (codigos.length > 1) {
        problema = 'a citacao mistura mais de um aviso';
      } else if (codigos.length === 1) {
        alvo = pendentes.find((p) => p.id === codigos[0]) || null;
        if (!alvo) problema = 'o pedido #' + codigos[0] + ' nao esta mais esperando OK';
        else if (resposta.numero &&
            (!pendentes[resposta.numero - 1] || pendentes[resposta.numero - 1].id !== alvo.id)) {
          problema = 'tu citou o aviso do pedido #' + alvo.id + ' mas disse numero ' + resposta.numero;
          alvo = null;
        }
      } else if (itens) {
        const numero = resposta.numero || (itens.size === 1 ? [...itens.keys()][0] : 0);
        const codigosItem = numero ? (itens.get(numero) || []) : [];
        if (!numero) problema = 'citando a lista, diz o numero: "sim <numero>"';
        else if (!codigosItem.length) problema = 'nao tem numero ' + numero + ' na lista citada';
        else if (codigosItem.length > 1) problema = 'a lista citada mistura mais de um pedido no numero ' + numero;
        else {
          alvo = pendentes.find((p) => p.id === codigosItem[0]) || null;
          if (!alvo) problema = 'o pedido #' + codigosItem[0] + ' nao esta mais esperando OK';
        }
      } else {
        problema = 'a citacao nao e o aviso do pedido';
      }
    }

    if (!alvo) {
      store.pendentesAprovacao = pendentes;
      salvar(store);
      const verbo = resposta.decisao === 'sim' ? 'aprovei' : 'recusei';
      await responderTexto(sock, dados,
        'Nao ' + verbo + ' nada, Lu: ' + problema + '. 📅' +
        (antigos ? ' Pedido antigo sem aviso completo saiu da fila sem aprovar; quem pediu precisa pedir de novo.' : '') +
        (pendentes.length ? '\n' + montarListaPendentesAprovacao(pendentes) : ''),
        msgOriginal);
      await concluirAmpulheta();
      return true;
    }

    store.pendentesAprovacao = pendentes.filter((p) => p.id !== alvo.id);
    if (resposta.decisao === 'nao') {
      salvar(store);
      await responderTexto(sock, dados, 'Recusado, Lu. Nao guardei a agenda de ' + alvo.nomePedidoPor + ' sobre "' + alvo.pedido.assunto + '".', msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    const pedido = {
      ...alvo.pedido,
      destinoAqui: true,
      grupoNome: alvo.pedido.grupoNomeDestino || alvo.pedido.grupoNome
    };
    const dadosPedido = {
      ...dados,
      ehGrupo: Boolean(alvo.origemEhGrupo || alvo.pedido.grupoNomeDestino),
      chatId: alvo.pedido.chatIdDestino,
      remetente: alvo.pedidoPor, nomeRemetente: alvo.nomePedidoPor
    };
    const agenda = await criarAgenda(sock, dadosPedido, msgOriginal, pedido, store, true);
    if (!agenda) {
      salvar(store);
      await responderTexto(sock, dados, 'Nao achei mais o grupo desse pedido, Lu. Nada foi agendado.', msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    if (!agenda.grupoNome && alvo.pedido.grupoNomeDestino) {
      agenda.grupoNome = alvo.pedido.grupoNomeDestino;
      salvar(store);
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
    const lista = visiveis.map((a, i) =>
      (i + 1) + '. ' + resumoAgenda(a) +
      (a.nomePedidoPor ? ' (pedido de ' + a.nomePedidoPor + ')' : '')).join('\n');
    const textoLista = visiveis.length
      ? 'Agendas ativas: 📅\n' + lista + '\nPra apagar: "cancela a agenda <numero>".'
      : 'Nenhuma agenda ativa por aqui. Pra criar: "de dois em dois dias posta nesse grupo sobre <assunto>". 🙄';
    // Item 8 (Lu 2027-01-01): lista pedida no grupo nao expoe os
    // pedidos ali; a completa vai pro PV da dona e o grupo so
    // recebe a confirmacao do envio.
    if (dados.ehGrupo) {
      const completo = eDona(dados) ? textoLista
        : 'Agendas ativas (lista completa, pedida no grupo): 📅\n' +
          (store.agendas.filter((a) => a.ativa !== false).map((a, i) =>
            (i + 1) + '. ' + resumoAgenda(a) +
            (a.nomePedidoPor ? ' (pedido de ' + a.nomePedidoPor + ')' : '')).join('\n') ||
            'Nenhuma agenda ativa.');
      const enviou = avisarDonaPV ? await avisarDonaPV(sock, completo) : false;
      await responderTexto(sock, dados, enviou
        ? 'Mandei a lista completa das agendas no PV da minha dona. 📅 Aqui no grupo eu não exponho os pedidos.'
        : 'Não consegui mandar a lista no PV da minha dona agora. 🙄 Pede de novo daqui a pouco, ou pede no PV.', msgOriginal);
    } else {
      await responderTexto(sock, dados, textoLista, msgOriginal);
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
    // Mesmo prazo curto da agenda incompleta: numero solto horas
    // depois nao cancela agenda por acidente.
    if (Date.now() - espera.criadoEm > VALIDADE_DADOS_AGENDA_MS) {
      aguardandoCancelamento.delete(chave);
      return false;
    }
    const t = normalizar(dados.texto);
    const m = t.match(/^(?:a\s+)?(\d+)$/) || t.match(/\bcancela\s+(?:a\s+)?(\d+)\b/);
    if (!m) {
      if (ehCancelamentoPendencia(dados.texto)) {
        aguardandoCancelamento.delete(chave);
        await responderTexto(ctx.sock, dados, 'Ta, nao cancelo nenhuma. 📅', ctx.msgOriginal);
        await ctx.concluirAmpulheta();
        return true;
      }
      // Mudanca clara de assunto solta a escolha; resposta curta
      // ambigua mantem a espera ate o prazo.
      if (ehMudancaClaraAssunto(dados.texto)) aguardandoCancelamento.delete(chave);
      return false;
    }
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

  async function perguntarFaltaAgenda(ctx, intencao, opcoes = {}) {
    const { sock, dados, msgOriginal, concluirAmpulheta } = ctx;
    aguardandoDadosAgenda.set(dados.chatId + '|' + dados.remetente, {
      bruto: intencao.bruto || dados.texto,
      falta: intencao.falta || [],
      tentativas: opcoes.tentativas || 0,
      // Re-pergunta por tentativa ambigua nao renova o prazo.
      criadoEm: opcoes.criadoEm || Date.now()
    });
    const pergunta = intencao.falta[0] === 'texto'
      ? 'Qual o texto exato da mensagem? Manda entre aspas, tipo texto "oi, funciona".'
      : 'Pra quando? Diz tipo "daqui a 2 minutos", "daqui a 1 hora" ou "de dois em dois dias".';
    await responderTexto(sock, dados,
      pergunta + ' Posto aqui neste chat se tu nao disser outro grupo. ' +
      'Vale por 30 minutos; "cancela" encerra sem agendar nada. 📅', msgOriginal);
    await concluirAmpulheta();
    return true;
  }

  // Brecha 8: pendencia incompleta nao prende a conversa. "cancela"
  // encerra confirmando; mudanca clara de assunto encerra em
  // silencio e a mensagem segue o fluxo normal; responder o dado
  // que falta continua completando (um item de cada vez).
  async function tratarRespostaDadosAgenda(ctx) {
    const { dados } = ctx;
    const chave = dados.chatId + '|' + dados.remetente;
    const espera = aguardandoDadosAgenda.get(chave);
    if (!espera) return false;
    if (Date.now() - espera.criadoEm > VALIDADE_DADOS_AGENDA_MS) {
      aguardandoDadosAgenda.delete(chave);
      return false;
    }
    if (ehCancelamentoPendencia(dados.texto)) {
      aguardandoDadosAgenda.delete(chave);
      await responderTexto(ctx.sock, dados,
        'Cancelado o pedido incompleto: nada ficou agendado dele. 📅', ctx.msgOriginal);
      await ctx.concluirAmpulheta();
      return true;
    }
    const falta = espera.falta && espera.falta.length
      ? espera.falta
      : ((analisarIntencaoAgenda(espera.bruto) || {}).falta || []);
    // Pedido novo e completo sozinho, com texto/assunto proprio,
    // manda nele mesmo sem colar no incompleto velho; tratarAgenda
    // processa a mensagem nova. Sem texto/assunto proprio (so o
    // quando), e resposta ao dado que falta, nao pedido novo.
    const sozinha = analisarIntencaoAgenda(dados.texto);
    if (sozinha && sozinha.tipo === 'criar' &&
        (sozinha.textoLiteral || /\bsobre\s+\S+/i.test(String(dados.texto || '')))) {
      aguardandoDadosAgenda.delete(chave);
      return false;
    }
    if (forneceDadoQueFalta(dados.texto, falta)) {
      const combinado = espera.bruto + ' ' + dados.texto;
      const intencao = analisarIntencaoAgenda(combinado);
      if (intencao && intencao.tipo === 'incompleto') {
        // Forneceu um dado e ainda falta outro: pergunta o proximo,
        // com prazo novo pra responder na mesma conversa.
        return perguntarFaltaAgenda(ctx, { ...intencao, bruto: combinado });
      }
      if (intencao) {
        aguardandoDadosAgenda.delete(chave);
        return tratarCriar(ctx, intencao);
      }
    }
    if (ehMudancaClaraAssunto(dados.texto)) {
      aguardandoDadosAgenda.delete(chave);
      return false;
    }
    // Tentativa curta e ambigua: re-pergunta uma vez so, sem renovar
    // o prazo; na segunda sem o dado, solta a conversa.
    if ((espera.tentativas || 0) >= 1) {
      aguardandoDadosAgenda.delete(chave);
      return false;
    }
    return perguntarFaltaAgenda(ctx,
      { bruto: espera.bruto, falta },
      { tentativas: (espera.tentativas || 0) + 1, criadoEm: espera.criadoEm });
  }

  // Postagem imediata so por ordem da dona (terceiro agenda com OK
  // dela; postar agora em grupo nomeado nao vira spam de terceiro).
  // Pesquisa na pasta do assunto, posta no grupo e manda a copia
  // EXATA do mesmo texto pro PV da dona, sem prefixo nem rodape.
  async function tratarPostagemImediata(ctx, pedido) {
    const { sock, dados, msgOriginal, concluirAmpulheta } = ctx;
    if (!eDona(dados)) {
      await responderTexto(sock, dados,
        'Só minha dona pode mandar postar agora num grupo, e ela me pede direto. 🙄', msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    const store = carregar();
    await registrarGrupo(sock, dados, store);
    let grupo = resolverGrupo(pedido, dados, store);
    if ((!grupo || grupo.ambiguo) && pedido.grupoNome) {
      if (await buscarGruposParticipantes(sock, store)) salvar(store);
      grupo = resolverGrupo(pedido, dados, store);
    }
    if (!grupo || grupo.ambiguo || !String(grupo.chatId || '').endsWith('@g.us')) {
      await responderTexto(sock, dados, grupo && grupo.ambiguo
        ? 'Achei mais de um grupo com esse nome: ' + grupo.nomes.join(', ') +
          '. Diz o nome inteiro do grupo que eu posto no certo, sem chutar. 🙄'
        : pedido.grupoNome
        ? 'Nao conheco um grupo chamado "' + pedido.grupoNome + '" ainda, entao nao postei nada. 🙄'
        : 'Em qual grupo eu posto? Diz "no grupo <nome>" que eu posto agora. 🙄',
        msgOriginal);
      await concluirAmpulheta();
      return true;
    }

    const montada = await montarPostagem(
      { assunto: pedido.assunto, grupoNome: grupo.grupoNome || pedido.grupoNome, chatId: grupo.chatId },
      { imediata: true, historico: historicoDestino(store, grupo.chatId) });
    if (montada && montada.repetida) {
      const aviso = avisoRepetida(grupo.grupoNome || pedido.grupoNome, pedido.assunto, montada.repetidas);
      if (dados.ehGrupo && avisarDonaPV) {
        try { await avisarDonaPV(sock, aviso); } catch {}
      }
      await responderTexto(sock, dados, aviso, msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    const texto = montada && montada.texto;
    if (!texto) {
      await responderTexto(sock, dados,
        'Nao confirmei isso numa fonte com link agora, Lu, entao nao postei no grupo ' +
        (grupo.grupoNome || pedido.grupoNome) + ' nem inventei a postagem. 🙄', msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    try {
      if (enviarTextoUnico) {
        await enviarTextoUnico(sock, grupo.chatId, texto, null,
          { chatId: grupo.chatId, ehGrupo: true });
      } else {
        await sock.sendMessage(grupo.chatId, { text: texto });
      }
    } catch (e) {
      if (errosMod && errosMod.registrarErro) {
        errosMod.registrarErro('postagem-imediata', e, { chatId: grupo.chatId });
      }
      await responderTexto(sock, dados,
        'Nao consegui postar no grupo ' + (grupo.grupoNome || pedido.grupoNome) +
        ' agora, Lu. Nada foi postado. 🙄', msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    registrarHistoricoPostagem(store, {
      chatId: grupo.chatId,
      grupoNome: grupo.grupoNome || pedido.grupoNome,
      link: montada.link,
      titulo: montada.titulo,
      assunto: pedido.assunto,
      texto,
      tipo: 'imediata'
    });
    let copiou = false;
    try { copiou = Boolean(avisarDonaPV && await avisarDonaPV(sock, texto)); } catch { copiou = false; }
    if (!copiou) {
      await responderTexto(sock, dados,
        'Postei no grupo ' + (grupo.grupoNome || pedido.grupoNome) +
        ', Lu, mas nao consegui mandar a copia pro teu PV agora. 🙄', msgOriginal);
    }
    await concluirAmpulheta();
    return true;
  }

  async function tratarAgenda(ctx) {
    const { dados } = ctx;
    if (await tratarRespostaDadosAgenda(ctx)) return true;
    if (await tratarRespostaCancelamento(ctx)) return true;
    if (await tratarAprovacao(ctx)) return true;
    if (ehPedidoListaAgendas(dados.texto)) return tratarLista(ctx);
    const imediata = analisarPedidoPostagemImediata(dados.texto);
    if (imediata) return tratarPostagemImediata(ctx, imediata);
    const cancelar = analisarPedidoCancelar(dados.texto);
    if (cancelar) return tratarCancelar(ctx, cancelar);
    const intencao = analisarIntencaoAgenda(dados.texto);
    if (intencao && intencao.tipo === 'incompleto') return perguntarFaltaAgenda(ctx, intencao);
    if (intencao) return tratarCriar(ctx, intencao);
    return false;
  }

  // Postagem vencida ou imediata: pesquisa na pasta do assunto e
  // posta com explicacao e link da fonte. Imediata sem base/link
  // nao posta (retorna null); agendada avisa honesto no grupo.
  async function montarPostagem(agenda, opcoes = {}) {
    const imediata = opcoes.imediata === true;
    // Literal aprovado pela dona: links dele sao os aprovados, mas
    // identidade falsa/segredo nao saem nem na postagem programada.
    if (agenda.textoLiteral) {
      const linksLiteral = extrairUrls(agenda.textoLiteral);
      return {
        texto: aplicarTravaSaidaUnica(agenda.textoLiteral,
          { linksPermitidos: linksLiteral }),
        link: linksLiteral[0] || '',
        titulo: ''
      };
    }
    const assunto = limparInstrucoesPostagem(agenda.assunto);
    const contexto = normalizar((agenda.grupoNome || '') + ' ' + assunto);
    // Grupo/tema juridico pedindo novidade pra aprovar e projeto em
    // tramitacao na pasta de direito (Camara/Senado), nao noticia
    // geral: a consulta diz isso pra fonte certa responder.
    const consulta = /\b(juridic\w*|direito|lei|legislacao)\b/.test(contexto) &&
        /\b(novidade|noticia|aprov\w*|tramit\w*)\b/.test(contexto)
      ? 'projeto de lei em tramitacao novidade aprovacao camara senado hoje ' + assunto
      : /noticia|novidade/i.test(assunto)
      ? assunto + ' hoje'
      : assunto;
    const info = assuntosMod && assuntosMod.detectarAssunto
      ? assuntosMod.detectarAssunto(consulta, { assunto: contexto }) : null;
    const historico = Array.isArray(opcoes.historico) ? opcoes.historico : [];
    let base = null;
    if (prepararBaseFactual) {
      base = await prepararBaseFactual(consulta, null, {
        ...(info ? { fontePreferida: { ...info, consulta } } : {}),
        excluirFontes: historico
      });
    }
    const repetidasDoHistorico = (fonte) => historico.filter((item) =>
      fonteJaPostada(fonte, [item]));
    if (base && base.soFontesRepetidas) {
      return { repetida: true, repetidas: historico };
    }
    const temBase = base && base.blocoRefinado && !base.semBase;
    if (!temBase) {
      if (imediata) return null;
      return { texto: aplicarTravaSaidaUnica(
        'Postagem agendada sobre "' + assunto + '": nao confirmei novidade ' +
        'na fonte agora, entao nao vou inventar. 🙄'), link: '', titulo: '' };
    }
    // Anti-repeticao tambem aqui: mesmo se a busca devolver fonte
    // velha, ela sai do material e dos links; sobrando so repetida,
    // nao posta duplicado.
    const trechos = Array.isArray(base.trechos) ? base.trechos.filter(Boolean) : [];
    const trechosNovos = trechos.filter((trecho) => !fonteJaPostada(trecho, historico));
    const linksBase = (base.linksPermitidos || []).filter(Boolean);
    const linksNovos = linksBase.filter((link) => !fonteJaPostada({ link }, historico));
    if (historico.length && trechos.length && !trechosNovos.length) {
      return { repetida: true, repetidas: trechos.flatMap(repetidasDoHistorico) };
    }
    if (historico.length && !trechos.length && linksBase.length && !linksNovos.length) {
      return { repetida: true, repetidas: linksBase.flatMap((link) => repetidasDoHistorico({ link })) };
    }
    const links = trechosNovos.length
      ? [...new Set(trechosNovos.map((trecho) => trecho.link).filter(Boolean))]
      : linksNovos;
    if (imediata && !links.length) return null;
    const material = trechosNovos.length
      ? trechosNovos.slice(0, 3).map((trecho, i) =>
          (i + 1) + '. ' + (trecho.titulo || 'Fonte') +
          (trecho.link ? ' [' + trecho.link + ']' : '') + ': ' +
          (trecho.trecho || trecho.conteudo || trecho.content || trecho.snippet || ''))
          .join('\n')
      : base.blocoRefinado;
    const fonteEscolhida = trechosNovos.find((trecho) => trecho.link === links[0]) ||
      trechosNovos[0] || {};
    let corpo = '';
    if (llm && typeof llm.responder === 'function') {
      try {
        corpo = await llm.responder(
          'Material pesquisado:\n' + envolverDadoExterno('material-busca', material) +
          '\n\nEscreva a postagem ' + (imediata ? 'imediata' : 'agendada') + ' sobre "' + assunto + '" usando SO esse material: ' +
          'manchete/titulo em negrito do WhatsApp na primeira linha, depois a explicacao curta e direta do que e e por que importa, ' +
          'com o status exato se for lei/projeto, sem inventar fato, data ou nome que nao esteja nele. Nao escreva a linha da fonte, ela entra depois.',
          '', {
            dadoExterno: true,
            maxTokens: 450,
            systemCurto: 'Voce escreve postagem curta de grupo em portugues, so com o material dado, sem inventar.'
          });
      } catch {}
    }
    if (!corpo || !String(corpo).trim()) {
      corpo = String(material).slice(0, 900);
    }
    let texto = (imediata ? '' : '📅 ') + String(corpo).trim().slice(0, 1500);
    if (links.length && !texto.includes(links[0])) texto += '\nFonte: ' + links[0];
    // Trava unica: so link novo da fonte pesquisada sai; identidade
    // falsa/segredo do material ou do modelo nao postam.
    return {
      texto: aplicarTravaSaidaUnica(texto, { linksPermitidos: links }),
      link: links[0] || '',
      titulo: fonteEscolhida.titulo || ''
    };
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
          const montada = await montarPostagem(agenda, {
            historico: historicoDestino(store, agenda.chatId)
          });
          if (montada && montada.repetida) {
            // So fonte repetida: nao posta duplicado no grupo,
            // avisa a dona no PV e a recorrente avanca igual.
            if (avisarDonaPV) {
              try {
                await avisarDonaPV(sock, avisoRepetida(
                  agenda.grupoNome, agenda.assunto, montada.repetidas));
              } catch {}
            }
          } else {
            const texto = comRodapeMensagemProgramada(montada && montada.texto);
            if (enviarTextoUnico) {
              await enviarTextoUnico(sock, agenda.chatId, texto, null, { chatId: agenda.chatId, ehGrupo: true });
            } else {
              await sock.sendMessage(agenda.chatId, { text: texto });
            }
            postadas += 1;
            agenda.ultimaPostagemEm = agora;
            registrarHistoricoPostagem(store, {
              chatId: agenda.chatId,
              grupoNome: agenda.grupoNome,
              link: montada && montada.link,
              titulo: montada && montada.titulo,
              assunto: agenda.assunto,
              texto,
              postadoEm: agora,
              tipo: 'agendada',
              agendaId: agenda.id
            });
            // Copia exata do que foi pro grupo no PV da dona.
            // Agenda literal no proprio PV ja e a copia: nao duplica.
            if (String(agenda.chatId).endsWith('@g.us') && avisarDonaPV) {
              try { await avisarDonaPV(sock, texto); } catch {}
            }
          }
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

  function temAgendaIncompletaPendente(dados) {
    if (!dados) return false;
    const espera = aguardandoDadosAgenda.get(dados.chatId + '|' + dados.remetente);
    return Boolean(espera && Date.now() - espera.criadoEm <= VALIDADE_DADOS_AGENDA_MS);
  }

  return {
    tratarAgenda, iniciarAgenda, verificarVencidas, carregar, registrarGrupoConhecido,
    temAgendaIncompletaPendente,
    analisarPedidoAgenda, analisarIntencaoAgenda, analisarPedidoPostagemImediata,
    ehIntencaoAgenda, ehPedidoListaAgendas, analisarPedidoCancelar
  };
}

module.exports = {
  criarFluxoAgenda, analisarPedidoAgenda, analisarIntencaoAgenda, analisarPedidoPostagemImediata,
  ehIntencaoAgenda, ehPedidoListaAgendas,
  analisarPedidoCancelar, formatarQuando, proximaDepois, comRodapeMensagemProgramada,
  montarPartesAvisoAprovacao, VALIDADE_DADOS_AGENDA_MS, LIMITE_PARTE_AVISO_DONA
};
