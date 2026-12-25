// assuntos/financeiro/resposta.js
// Montagem da resposta deterministica e da evidencia do financeiro
// (extraido verbatim de index.js na etapa 2 do item 7). Funcoes puras:
// recebem a consulta pronta de fontes.js, sem estado proprio.

const {
  FUSO, formatarDataHora, descreverQuando, estadoMercado,
  fmtNumero, fmtMoeda, fmtPercentual
} = require('./relogio');
const { DEBOCHE } = require('../../core/conversa/mensagens'); // Mensagens prontas num lugar so

function linhaResultado(r, agora) {
  const quando = descreverQuando(r.carimbo, agora);
  const estado = estadoMercado(r.tipo, agora, r.mercadoAberto);
  const avisos = [];
  if (r.atraso) avisos.push(r.atraso);
  if (estado) avisos.push(estado);
  if (r.avisoCache) avisos.push(r.avisoCache);
  const rodape = 'Fonte: ' + r.fonte + ', dado de ' + quando +
    (avisos.length ? ' (' + avisos.join('; ') + ')' : '') + '.';

  if (r.tipo === 'macro') {
    let linha = r.nome + ': ' + fmtNumero(r.valor, 2) + r.unidade + '.';
    if (r.codigo === 'ipca' && Number.isFinite(r.acumulado12)) {
      linha += ' Acumulado em 12 meses: ' + fmtNumero(r.acumulado12, 2) + '%.';
    }
    return linha + ' ' + rodape;
  }
  if (r.tipo === 'cripto') {
    let linha = r.nome + ' (' + r.simbolo + '): ' + fmtMoeda(r.precoBrl, 'BRL') +
      ' / ' + fmtMoeda(r.preco, 'USD') + '.';
    const dia = fmtPercentual(r.variacaoDia);
    if (dia) linha += ' Variação em 24h: ' + dia + '.';
    if (r.variacaoPeriodo) {
      linha += ' Variação ' + r.periodo.rotulo + ': ' +
        fmtPercentual(r.variacaoPeriodo.percentual) + ' (de ' +
        fmtMoeda(r.variacaoPeriodo.precoInicial, 'USD') + ' em ' +
        formatarDataHora(r.variacaoPeriodo.dataInicial) + ').';
    }
    return linha + ' ' + rodape;
  }
  if (r.tipo === 'cambio') {
    let linha = r.nome + ': compra ' + fmtMoeda(r.preco, 'BRL');
    if (Number.isFinite(r.precoVenda)) linha += ', venda ' + fmtMoeda(r.precoVenda, 'BRL');
    linha += '.';
    const dia = fmtPercentual(r.variacaoDia);
    if (dia) linha += ' Variação do dia: ' + dia + '.';
    return linha + ' ' + rodape;
  }
  const titulo = r.simbolo && r.nome && r.nome !== r.simbolo
    ? r.simbolo + ' (' + r.nome + ')' : (r.simbolo || r.nome);
  let linha = titulo + ': ' + fmtMoeda(r.preco, r.moeda) + '.';
  const dia = fmtPercentual(r.variacaoDia);
  if (dia) linha += ' Variação no dia: ' + dia + '.';
  if (r.variacaoPeriodo) {
    linha += ' Variação ' + r.periodo.rotulo + ': ' +
      fmtPercentual(r.variacaoPeriodo.percentual) + ' (de ' +
      fmtMoeda(r.variacaoPeriodo.precoInicial, r.moeda) + ' em ' +
      formatarDataHora(r.variacaoPeriodo.dataInicial) + ').';
  }
  return linha + ' ' + rodape;
}

function linhaFalha(f) {
  const nome = f.ativo.nome || f.ativo.simbolo || 'ativo';
  if (f.semChave) {
    return nome + ': a chave ' + f.variavel + ' não está configurada no servidor, então não consigo consultar ' + f.fonte + ' agora.' + DEBOCHE;
  }
  if (f.status === 429) {
    return nome + ': ' + f.fonte + ' limitou as consultas do plano gratuito agora. Tenta de novo daqui a pouco.' + DEBOCHE;
  }
  return nome + ': não consegui consultar ' + f.fonte + ' agora, então não vou chutar número.' + DEBOCHE;
}

// Resposta deterministica para cotacao direta (sem LLM no numero).
function formatarResposta(consulta) {
  const linhas = consulta.resultados.map((r) => linhaResultado(r, consulta.agora));
  for (const f of consulta.falhas) linhas.push(linhaFalha(f));
  if (!linhas.length) {
    return '💰 Não consegui consultar a fonte financeira agora, então não vou chutar número. 📈';
  }
  // Emoji financeiro nas pontas, tambem na resposta deterministica
  // que nao passa pelo pos-ajuste de linguagem.
  return '💰 ' + linhas.join('\n') + ' 📈';
}

// Evidencia estruturada para o LLM raciocinar (analise/noticia/comparacao).
function montarEvidencia(consulta) {
  const linhas = consulta.resultados.map((r) => '- ' + linhaResultado(r, consulta.agora));
  for (const f of consulta.falhas) linhas.push('- ' + linhaFalha(f));
  return [
    '[Dados financeiros estruturados, consultados agora nas fontes]',
    'Relógio do bot: ' + formatarDataHora(consulta.agora) + ' (' + FUSO + ').',
    ...linhas,
    'Use SOMENTE estes números para preço/variação/data. Não invente número fora daqui.',
    'Se a fonte atrasou ou o mercado está fechado, diga isso em vez de falar "agora".',
    'Preço é dado do momento, não fato permanente.',
    'Nunca recomende comprar ou vender; análise de dados e riscos pode.'
  ].join('\n');
}

module.exports = { formatarResposta, montarEvidencia };
