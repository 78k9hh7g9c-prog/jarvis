// assuntos/financeiro/relogio.js
// Relogio e formatacao do financeiro (America/Sao_Paulo), extraido
// verbatim de index.js na etapa 2 do item 7.

const FUSO = 'America/Sao_Paulo';

function partesData(data, fuso = FUSO) {
  const fmt = new Intl.DateTimeFormat('pt-BR', {
    timeZone: fuso, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short'
  });
  const p = {};
  for (const parte of fmt.formatToParts(data)) p[parte.type] = parte.value;
  return p;
}

function chaveDia(data, fuso = FUSO) {
  const p = partesData(data, fuso);
  return p.year + '-' + p.month + '-' + p.day;
}

function formatarDataHora(data) {
  const p = partesData(data);
  return p.day + '/' + p.month + '/' + p.year + ' às ' + p.hour + 'h' + p.minute;
}

function formatarHora(data) {
  const p = partesData(data);
  return p.hour + 'h' + p.minute;
}

// Compara o carimbo da fonte com o relogio do bot: hoje/ontem/data, idade
// do dado e aviso quando nao e "agora".
function descreverQuando(carimbo, agora) {
  if (!carimbo || Number.isNaN(carimbo.getTime())) return 'sem data/hora da fonte';
  const hoje = chaveDia(agora);
  const dia = chaveDia(carimbo);
  const ontem = chaveDia(new Date(agora.getTime() - 24 * 60 * 60 * 1000));
  const idadeMin = Math.round((agora.getTime() - carimbo.getTime()) / 60000);
  let base;
  if (dia === hoje) base = 'hoje às ' + formatarHora(carimbo);
  else if (dia === ontem) base = 'ontem às ' + formatarHora(carimbo);
  else base = formatarDataHora(carimbo);
  if (idadeMin > 90 && dia === hoje) {
    const horas = Math.floor(idadeMin / 60);
    base += ' (dado de ' + horas + 'h' + String(idadeMin % 60).padStart(2, '0') + ' atrás, não é tempo real)';
  } else if (idadeMin > 35 && dia === hoje) {
    base += ' (dado de ' + idadeMin + ' min atrás)';
  }
  return base;
}

function ehFimDeSemana(data, fuso = FUSO) {
  const dia = new Intl.DateTimeFormat('en-US', { timeZone: fuso, weekday: 'short' }).format(data);
  return dia === 'Sat' || dia === 'Sun';
}

// Horario regular aproximado, sem feriado: B3 10h-17h, EUA 9h30-16h ET.
// Serve so para dizer aberto/fechado; a data/hora da fonte manda.
function estadoMercado(tipo, agora, isMarketOpen) {
  if (typeof isMarketOpen === 'boolean') {
    return isMarketOpen ? 'mercado aberto' : 'mercado fechado';
  }
  if (tipo === 'cripto') return 'cripto negocia 24h';
  if (tipo === 'b3') {
    if (ehFimDeSemana(agora)) return 'bolsa fechada (fim de semana)';
    const p = partesData(agora);
    const minutos = Number(p.hour) * 60 + Number(p.minute);
    return minutos >= 600 && minutos < 1020
      ? 'pregão da B3 em horário regular (cotação gratuita com atraso)'
      : 'B3 fora do horário regular de pregão';
  }
  if (tipo === 'eua') {
    if (ehFimDeSemana(agora, 'America/New_York')) return 'bolsa dos EUA fechada (fim de semana)';
    const p = partesData(agora, 'America/New_York');
    const minutos = Number(p.hour) * 60 + Number(p.minute);
    return minutos >= 570 && minutos < 960
      ? 'bolsa dos EUA em horário regular'
      : 'bolsa dos EUA fora do horário regular';
  }
  return '';
}

function fmtNumero(valor, casas = 2) {
  const n = Number(valor);
  if (!Number.isFinite(n)) return null;
  return n.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
}

function fmtMoeda(valor, moeda) {
  const n = Number(valor);
  if (!Number.isFinite(n)) return null;
  const casas = Math.abs(n) < 1 ? 4 : 2;
  const texto = fmtNumero(n, casas);
  return moeda === 'USD' ? 'US$ ' + texto : 'R$ ' + texto;
}

function fmtPercentual(valor) {
  const n = Number(valor);
  if (!Number.isFinite(n)) return null;
  const sinal = n > 0 ? '+' : '';
  return sinal + fmtNumero(n, 2) + '%';
}

function variacaoPercentual(atual, anterior) {
  const a = Number(atual); const b = Number(anterior);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return null;
  return ((a - b) / Math.abs(b)) * 100;
}

// Serie ordenada por data: escolhe o ponto mais perto de N dias atras.
function variacaoNoPeriodo(pontos, dias, precoAtual) {
  const ordenados = (pontos || [])
    .filter((p) => p && Number.isFinite(Number(p.preco)) && p.data instanceof Date)
    .sort((a, b) => a.data - b.data);
  if (!ordenados.length) return null;
  const ultimo = ordenados[ordenados.length - 1];
  const alvo = ultimo.data.getTime() - dias * 24 * 60 * 60 * 1000;
  let escolhido = ordenados[0];
  for (const p of ordenados) {
    if (Math.abs(p.data.getTime() - alvo) < Math.abs(escolhido.data.getTime() - alvo)) escolhido = p;
  }
  const atual = Number.isFinite(Number(precoAtual)) ? Number(precoAtual) : Number(ultimo.preco);
  const pct = variacaoPercentual(atual, escolhido.preco);
  if (pct === null) return null;
  return { percentual: pct, precoInicial: Number(escolhido.preco), dataInicial: escolhido.data };
}

module.exports = {
  FUSO, partesData, formatarDataHora, descreverQuando, estadoMercado,
  fmtNumero, fmtMoeda, fmtPercentual, variacaoNoPeriodo
};
