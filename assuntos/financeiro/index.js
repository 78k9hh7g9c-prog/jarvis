// assuntos/financeiro/index.js
// Dados financeiros estruturados: B3/Ibovespa (brapi), EUA (Twelve Data),
// cripto (CoinGecko), economia/cambio oficial (Banco Central) e cambio do
// dia a dia (AwesomeAPI). Preco nunca vem de memoria do LLM: vem da fonte,
// com data/hora comparada ao relogio do bot.
//
// Roteamento HIBRIDO, como aprovado:
// 1) palavra-chave/ticker so levanta CANDIDATO a assunto financeiro;
// 2) a intencao e decidida pelo contexto da frase + janela recente
//    (preco/variacao/periodo/noticia x conversa comum, ambiguidade);
// 3) o LLM raciocina/interpreta com o dado estruturado como evidencia,
//    sem inventar numero fora dele.
// Keyword sozinha, sem intencao, NAO chama API (economiza quota).

const { normalizar } = require('../../core/texto');

const FUSO = 'America/Sao_Paulo';
const FRASE_ESCOPO = 'Recomendação de compra ou venda foge do meu escopo 😆';
const DEBOCHE = ' 🙄';

// ---------------------------------------------------------------------------
// Catalogo de candidatos (so levanta candidato; quem decide e o contexto)
// ---------------------------------------------------------------------------

const CRIPTOS = {
  bitcoin: { id: 'bitcoin', simbolo: 'BTC', nome: 'Bitcoin' },
  btc: { id: 'bitcoin', simbolo: 'BTC', nome: 'Bitcoin' },
  ethereum: { id: 'ethereum', simbolo: 'ETH', nome: 'Ethereum' },
  ether: { id: 'ethereum', simbolo: 'ETH', nome: 'Ethereum' },
  eth: { id: 'ethereum', simbolo: 'ETH', nome: 'Ethereum' },
  solana: { id: 'solana', simbolo: 'SOL', nome: 'Solana' },
  sol: { id: 'solana', simbolo: 'SOL', nome: 'Solana' },
  cardano: { id: 'cardano', simbolo: 'ADA', nome: 'Cardano' },
  ada: { id: 'cardano', simbolo: 'ADA', nome: 'Cardano' },
  ripple: { id: 'ripple', simbolo: 'XRP', nome: 'XRP' },
  xrp: { id: 'ripple', simbolo: 'XRP', nome: 'XRP' },
  dogecoin: { id: 'dogecoin', simbolo: 'DOGE', nome: 'Dogecoin' },
  doge: { id: 'dogecoin', simbolo: 'DOGE', nome: 'Dogecoin' },
  binancecoin: { id: 'binancecoin', simbolo: 'BNB', nome: 'BNB' },
  bnb: { id: 'binancecoin', simbolo: 'BNB', nome: 'BNB' },
  polkadot: { id: 'polkadot', simbolo: 'DOT', nome: 'Polkadot' },
  dot: { id: 'polkadot', simbolo: 'DOT', nome: 'Polkadot' },
  litecoin: { id: 'litecoin', simbolo: 'LTC', nome: 'Litecoin' },
  ltc: { id: 'litecoin', simbolo: 'LTC', nome: 'Litecoin' },
  chainlink: { id: 'chainlink', simbolo: 'LINK', nome: 'Chainlink' },
  link: { id: 'chainlink', simbolo: 'LINK', nome: 'Chainlink' },
  polygon: { id: 'matic-network', simbolo: 'MATIC', nome: 'Polygon' },
  matic: { id: 'matic-network', simbolo: 'MATIC', nome: 'Polygon' },
  avalanche: { id: 'avalanche-2', simbolo: 'AVAX', nome: 'Avalanche' },
  avax: { id: 'avalanche-2', simbolo: 'AVAX', nome: 'Avalanche' },
  tether: { id: 'tether', simbolo: 'USDT', nome: 'Tether' },
  usdt: { id: 'tether', simbolo: 'USDT', nome: 'Tether' },
  'usd coin': { id: 'usd-coin', simbolo: 'USDC', nome: 'USD Coin' },
  usdc: { id: 'usd-coin', simbolo: 'USDC', nome: 'USD Coin' }
};

const ACOES_BR_NOMES = {
  petrobras: 'PETR4', petr4: 'PETR4', petr3: 'PETR3',
  vale3: 'VALE3', itau: 'ITUB4', itub4: 'ITUB4', itub3: 'ITUB3',
  bradesco: 'BBDC4', bbdc4: 'BBDC4', 'banco do brasil': 'BBAS3', bbas3: 'BBAS3',
  magalu: 'MGLU3', 'magazine luiza': 'MGLU3', mglu3: 'MGLU3',
  weg: 'WEGE3', wege3: 'WEGE3', ambev: 'ABEV3', abev3: 'ABEV3',
  b3sa3: 'B3SA3', rent3: 'RENT3', localiza: 'RENT3',
  suzano: 'SUZB3', suzb3: 'SUZB3', embraer: 'EMBR3', embr3: 'EMBR3',
  'itausa': 'ITSA4', itsa4: 'ITSA4', 'gerdau': 'GGBR4', ggbr4: 'GGBR4',
  'usiminas': 'USIM5', usim5: 'USIM5', 'csn': 'CSNA3', csna3: 'CSNA3',
  'eletrobras': 'ELET3', elet3: 'ELET3', 'equatorial': 'EQTL3', eqtl3: 'EQTL3',
  'rede dor': 'RDOR3', rdor3: 'RDOR3', 'hapvida': 'HAPV3', hapv3: 'HAPV3',
  'nubank': 'ROXO34', roxo34: 'ROXO34', 'inter': 'INBR32', inbr32: 'INBR32'
};

const ACOES_EUA = {
  apple: 'AAPL', aapl: 'AAPL', microsoft: 'MSFT', msft: 'MSFT',
  nvidia: 'NVDA', nvda: 'NVDA', amazon: 'AMZN', amzn: 'AMZN',
  alphabet: 'GOOGL', google: 'GOOGL', googl: 'GOOGL', goog: 'GOOG',
  meta: 'META', facebook: 'META', tesla: 'TSLA', tsla: 'TSLA',
  netflix: 'NFLX', nflx: 'NFLX', amd: 'AMD', intel: 'INTC', intc: 'INTC',
  'berkshire': 'BRK.B', 'jpmorgan': 'JPM', jpm: 'JPM',
  visa: 'V', mastercard: 'MA', 'coca cola': 'KO', 'coca-cola': 'KO',
  pepsi: 'PEP', walmart: 'WMT', wmt: 'WMT', disney: 'DIS', dis: 'DIS',
  nike: 'NKE', nke: 'NKE', starbucks: 'SBUX', sbux: 'SBUX',
  paypal: 'PYPL', pypl: 'PYPL', adobe: 'ADBE', adbe: 'ADBE',
  salesforce: 'CRM', crm: 'CRM', oracle: 'ORCL', orcl: 'ORCL',
  broadcom: 'AVGO', avgo: 'AVGO', costco: 'COST', cost: 'COST',
  's&p 500': 'SPY', 'sp500': 'SPY', spy: 'SPY',
  nasdaq: 'QQQ', qqq: 'QQQ', 'dow jones': 'DIA', dia: 'DIA'
};

const MACRO = {
  selic: { codigo: 'selic', nome: 'Selic (meta do Copom)' },
  ipca: { codigo: 'ipca', nome: 'IPCA' },
  inflacao: { codigo: 'ipca', nome: 'IPCA' },
  cdi: { codigo: 'cdi', nome: 'CDI' },
  ibovespa: { codigo: 'ibovespa', nome: 'Ibovespa' },
  ibov: { codigo: 'ibovespa', nome: 'Ibovespa' }
};

const CAMBIO = {
  dolar: { par: 'USD-BRL', moeda: 'USD', nome: 'dólar' },
  euro: { par: 'EUR-BRL', moeda: 'EUR', nome: 'euro' },
  libra: { par: 'GBP-BRL', moeda: 'GBP', nome: 'libra' }
};

// Sinais de intencao (o contexto que decide, nao a keyword sozinha).
const SINAIS_PRECO = [
  'quanto ta', 'quanto esta', 'quanto custa', 'quanto vale', 'preco', 'cotacao',
  'valor atual', 'valor hoje', 'fechou', 'fechamento', 'abriu', 'maxima', 'minima',
  'ta quanto', 'esta quanto', 'a quanto', 'cotado', 'negociado'
];
const SINAIS_VARIACAO = [
  'subiu', 'caiu', 'despencou', 'disparou', 'valorizou', 'desvalorizou',
  'variacao', 'variou', 'alta', 'queda', 'cresceu', 'recuperou', 'derreteu',
  'rendeu', 'rendimento', 'acumulado', 'acumulada', 'caro', 'barato', 'carissimo',
  'valorizacao', 'desvalorizacao', 'perdeu valor', 'ganhou valor', 'frente ao',
  'frente a', 'em relacao ao', 'em relacao a', 'cambio', 'moeda'
];
const SINAIS_PERIODO = [
  'hoje', 'ontem', 'semana', 'mes', 'ano', '24h', '24 horas', 'ultimos dias',
  'ultima semana', 'ultimo mes', 'ultimo ano', 'no ano', 'em 12 meses'
];
const SINAIS_MERCADO = [
  'acao', 'acoes', 'bolsa', 'b3', 'mercado', 'ativo', 'ticker', 'papel',
  'investimento', 'investir', 'carteira', 'cripto', 'criptomoeda', 'moeda digital',
  'nasdaq', 'nyse', 'wall street', 'pregao', 'indice', 'dividendos'
];
const SINAIS_NOTICIA = [
  'por que', 'porque', 'motivo', 'o que aconteceu', 'noticia', 'noticias',
  'explica', 'explicar', 'analisa', 'analise', 'cenario', 'risco', 'riscos',
  'comparar', 'compara', 'comparacao', 'versus', ' vs ', 'melhor desempenho'
];

function contemAlgum(t, lista) {
  const cercado = ' ' + t + ' ';
  return lista.some((s) => cercado.includes(' ' + s) || t.includes(s));
}

function periodoDoTexto(t) {
  if (/\b(ano|12 meses|ultimo ano|no ano)\b/.test(t)) return { dias: 365, rotulo: 'em 12 meses' };
  if (/\b(mes|30 dias|ultimo mes)\b/.test(t)) return { dias: 30, rotulo: 'em 30 dias' };
  if (/\b(semana|7 dias|ultima semana)\b/.test(t)) return { dias: 7, rotulo: 'em 7 dias' };
  if (/\b(ontem)\b/.test(t)) return { dias: 1, rotulo: 'desde ontem' };
  return null;
}

// Pedido de opiniao/recomendacao de comprar ou vender: fora do escopo.
// Nao bloqueia preco ("quanto custa comprar 1 bitcoin") nem noticia de
// aquisicao de empresa ("a Apple comprou uma startup").
function ehPedidoCompraVenda(texto, temAtivoFinanceiro) {
  const t = normalizar(texto);
  if (!t) return false;
  // Preco de compra e pergunta de cotacao, nao recomendacao.
  if (/\b(quanto custa|quanto ta|quanto esta|qual o preco|preco de)\b/.test(t)) return false;
  // Noticia/fato passado de compra de empresa nao e pedido de opiniao.
  if (/\b(comprou|adquiriu|aquisicao|fusao|anunciou a compra)\b/.test(t) &&
      !/\b(devo|vale a pena|recomenda|opiniao|acha que devo)\b/.test(t)) return false;

  const padroes = [
    /\b(devo|deveria|posso|compensa|vale a pena|e hora de|hora de|momento de)\b[^.?!]{0,40}\b(comprar|vender|entrar|sair|investir)\b/,
    /\b(compro|vendo|entro|saio)\b[^.?!]{0,30}\b(agora|hoje|ou nao|ou espero)\b/,
    /\b(me diz|me fala|diz ai|fala ai|recomenda|recomendacao|opiniao|sua opiniao|o que voce acha|o que tu acha|acha que devo|acha que vale)\b[^.?!]{0,50}\b(comprar|vender|compra|venda|entrar|sair|investir)\b/,
    /\b(entra ou sai|comprar ou vender|compra ou vende|vender ou segurar|segurar ou vender)\b/,
    /\b(me diz|me fala|diz ai|fala ai)\b[^.?!]{0,30}\b(compro|vendo|entro|saio|comprar|vender)\b/,
    /\b(e (uma )?boa|e bom|seria bom)\b[^.?!]{0,30}\b(comprar|vender|investir|entrar)\b/
  ];
  if (!padroes.some((p) => p.test(t))) return false;
  // So e escopo de investimento se ha ativo/contexto financeiro; "devo
  // comprar um carro" continua conversa normal.
  return Boolean(temAtivoFinanceiro) ||
    /\b(acao|acoes|cripto|criptomoeda|bitcoin|bolsa|investimento|investir|ativo|papel|fii|etf)\b/.test(t);
}

// Levanta candidatos a ativo no texto (sem decidir intencao).
function candidatosNoTexto(texto) {
  const bruto = String(texto || '');
  const t = normalizar(bruto);
  const cercado = ' ' + t + ' ';
  const ativos = [];
  const vistos = new Set();
  const adicionar = (ativo) => {
    const chave = ativo.tipo + ':' + (ativo.simbolo || ativo.id || ativo.codigo || ativo.par);
    if (!vistos.has(chave) && ativos.length < 3) { vistos.add(chave); ativos.push(ativo); }
  };

  // Ticker B3 explicito (PETR4, VALE3, MGLU3...), maiusculo ou com contexto.
  for (const m of bruto.matchAll(/\b([A-Za-z]{4}\d{1,2})\b/g)) {
    const simbolo = m[1].toUpperCase();
    const maiusculo = m[1] === simbolo;
    if (maiusculo || contemAlgum(t, SINAIS_MERCADO) || contemAlgum(t, SINAIS_PRECO)) {
      adicionar({ tipo: 'b3', simbolo, nome: simbolo });
    }
  }
  for (const [nome, simbolo] of Object.entries(ACOES_BR_NOMES)) {
    if (cercado.includes(' ' + nome + ' ') || cercado.includes(' ' + nome + 's ')) {
      adicionar({ tipo: 'b3', simbolo, nome: nome === simbolo.toLowerCase() ? simbolo : nome });
    }
  }
  // "Vale" empresa x verbo: so vira ativo com sinal de mercado/movimento.
  if (/\bvale\b/.test(t) && !/\bvale a pena\b/.test(t) &&
      (/\b(acao|acoes|bolsa|b3|papel|vale3)\b/.test(t) ||
       /\b(subiu|caiu|despencou|disparou|fechou|cotacao|preco)\b/.test(t))) {
    adicionar({ tipo: 'b3', simbolo: 'VALE3', nome: 'Vale' });
  }
  if (/\bibovespa\b|\bibov\b/.test(t)) {
    adicionar({ tipo: 'b3', simbolo: '^BVSP', nome: 'Ibovespa', indice: true });
  }
  for (const [nome, simbolo] of Object.entries(ACOES_EUA)) {
    if (cercado.includes(' ' + nome + ' ')) {
      // "dia" e "meta"/"google" sao palavras comuns: exigem contexto.
      if (['dia', 'meta', 'google', 'visa', 'apple'].includes(nome) &&
          !contemAlgum(t, SINAIS_MERCADO) && !contemAlgum(t, SINAIS_PRECO) &&
          !contemAlgum(t, SINAIS_VARIACAO)) continue;
      adicionar({ tipo: 'eua', simbolo, nome: nome === simbolo.toLowerCase() ? simbolo : nome });
    }
  }
  // Ticker EUA maiusculo conhecido pelo formato, com contexto de mercado.
  for (const m of bruto.matchAll(/\b([A-Z]{2,5})\b/g)) {
    const simbolo = m[1];
    if (ACOES_EUA[simbolo.toLowerCase()] === simbolo) {
      adicionar({ tipo: 'eua', simbolo, nome: simbolo });
    }
  }
  for (const [nome, cripto] of Object.entries(CRIPTOS)) {
    if (cercado.includes(' ' + nome + ' ')) {
      // "sol"/"link"/"dot" sao palavras comuns ("manda o link"): so viram
      // cripto com contexto cripto explicito, nunca por sinal de preco
      // solto em outra frase da janela (foi o que gerou Chainlink).
      if (['sol', 'link', 'dot', 'ada', 'eth'].includes(nome) &&
          !/\b(cripto|criptomoeda|moeda digital|chainlink|solana|polkadot|cardano|ethereum)\b/.test(t)) continue;
      adicionar({ tipo: 'cripto', id: cripto.id, simbolo: cripto.simbolo, nome: cripto.nome });
    }
  }
  for (const [nome, macro] of Object.entries(MACRO)) {
    if (macro.codigo === 'ibovespa') continue; // ja entrou como indice b3
    if (cercado.includes(' ' + nome + ' ')) {
      adicionar({ tipo: 'macro', codigo: macro.codigo, nome: macro.nome });
    }
  }
  for (const [nome, cambio] of Object.entries(CAMBIO)) {
    if (cercado.includes(' ' + nome + ' ')) {
      adicionar({ tipo: 'cambio', par: cambio.par, moeda: cambio.moeda, nome: cambio.nome });
    }
  }
  // "real frente ao dolar", "real e dolar": par de cambio, nao adjetivo.
  if (/\breal\b/.test(t) && /\b(dolar|euro|libra|moeda|cambio)\b/.test(t)) {
    adicionar({ tipo: 'cambio', par: 'USD-BRL', moeda: 'USD', nome: 'dólar' });
  }
  if (/\bptax\b/.test(t)) {
    adicionar({ tipo: 'cambio', par: 'USD-BRL', moeda: 'USD', nome: 'dólar PTAX', ptax: true });
  }
  return ativos;
}

// Token com cara de ticker mas invalido ("PETR4v", "VALE33x"): letras +
// digito + letra(s) a mais. Nao e ativo conhecido: quem chama PERGUNTA
// (decisao da Bun), nunca corrige sozinho nem herda outro ativo da janela.
function detectarTickerComTypo(texto) {
  const bruto = String(texto || '');
  for (const m of bruto.matchAll(/\b([A-Za-z]{3,5}\d{1,2}[A-Za-z]+)\b/g)) {
    const token = m[1].toUpperCase();
    const base = token.replace(/[A-Z]+$/, '');
    const sugestao = /^[A-Z]{4}\d{1,2}$/.test(base) ? base : '';
    return { token, sugestao };
  }
  return null;
}

// Classificacao hibrida: candidato + intencao pelo contexto da frase e da
// janela recente. Retorna financeiro=false para conversa comum, mesmo com
// keyword presente.
function classificarFinanceiro(texto, opcoes = {}) {
  const bruto = String(texto || '');
  const t = normalizar(bruto);
  const contexto = normalizar(opcoes.contextoRecente || '');
  const vazio = {
    financeiro: false, escopoCompraVenda: false, ativos: [], periodo: null,
    querContexto: false, querAnalise: false, intencao: 'nenhuma', motivo: ''
  };
  if (!t) return vazio;

  const typo = detectarTickerComTypo(bruto);
  let ativos = candidatosNoTexto(bruto);
  const temPreco = contemAlgum(t, SINAIS_PRECO);
  const temVariacao = contemAlgum(t, SINAIS_VARIACAO);
  const temMercado = contemAlgum(t, SINAIS_MERCADO);
  const temNoticia = contemAlgum(t, SINAIS_NOTICIA);
  const periodo = periodoDoTexto(t);
  const perguntaCurta = t.split(' ').filter(Boolean).length <= 7;

  // Ticker com typo + intencao de preco: pergunta, sem chamar API e sem
  // herdar ativo nenhum da janela (regra dura: token tipo ticker na
  // mensagem nunca mistura com ativo do contexto).
  if (typo && (temPreco || temVariacao || temMercado || /\b(quanto|qual|como esta|como ta)\b/.test(t))) {
    return {
      ...vazio,
      financeiro: true,
      intencao: 'esclarecer-ticker',
      esclarecimento: {
        token: typo.token,
        sugestao: typo.sugestao,
        pergunta: typo.sugestao
          ? 'Quis dizer ' + typo.sugestao + '?' + DEBOCHE
          : 'Não reconheci o código ' + typo.token + '. Qual é o código certo?' + DEBOCHE
      },
      motivo: 'ticker com typo: perguntar antes de consultar'
    };
  }

  // Seguimento curto ("e hoje?", "e na semana?") herda o ativo da janela.
  // Com token tipo ticker na mensagem, nunca herda.
  let herdouContexto = false;
  if (!ativos.length && !typo && contexto && perguntaCurta &&
      (temPreco || temVariacao || periodo || temNoticia || /\b(e|agora|hoje|ontem)\b/.test(t))) {
    const doContexto = candidatosNoTexto(opcoes.contextoRecente || '');
    if (doContexto.length) { ativos = doContexto.slice(0, 1); herdouContexto = true; }
  }

  const escopo = ehPedidoCompraVenda(bruto, ativos.length > 0 || /\b(acao|cripto|bolsa)\b/.test(contexto));
  if (escopo) {
    return {
      financeiro: true, escopoCompraVenda: true, ativos, periodo,
      querContexto: false, querAnalise: false, intencao: 'compra-venda',
      motivo: 'pedido de opiniao de compra/venda'
    };
  }
  if (!ativos.length) return vazio;

  // Intencao: preco, variacao, periodo, noticia/analise ou mercado explicito.
  // Sem nenhum sinal, e conversa comum que so citou a palavra.
  const temIntencao = temPreco || temVariacao || temNoticia || temMercado ||
    (periodo && (temVariacao || temPreco || /\b(na semana|no mes|no ano|em 7 dias|em 30 dias|em 12 meses)\b/.test(t))) || herdouContexto ||
    /\b(quanto|qual|como esta|como ta|como anda)\b/.test(t);
  if (!temIntencao) {
    return { ...vazio, ativos, periodo, motivo: 'keyword sem intencao financeira' };
  }
  // Dolar/euro figurativo ("to sem dolar", "sonhei com euro") nao chama API.
  if (ativos.every((a) => a.tipo === 'cambio') &&
      /\b(sem|sonhei|sonho|queria|quero viajar|viagem)\b/.test(t) && !temPreco && !temVariacao) {
    return { ...vazio, ativos, periodo, motivo: 'cambio figurativo' };
  }

  return {
    financeiro: true,
    escopoCompraVenda: false,
    ativos,
    periodo,
    querContexto: temNoticia,
    querAnalise: temNoticia || /\b(comparar|compara|analisa|analise|risco|cenario)\b/.test(t),
    intencao: temNoticia ? 'contexto' : (periodo ? 'variacao-periodo' : 'cotacao'),
    motivo: herdouContexto ? 'seguimento com ativo da janela' : 'candidato + intencao no contexto'
  };
}

// ---------------------------------------------------------------------------
// Relogio e formatacao (America/Sao_Paulo)
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Clientes das fontes, com cache, timeout e erro sanitizado (sem chave)
// ---------------------------------------------------------------------------

const TTL = {
  cripto: 60 * 1000,
  b3: 10 * 60 * 1000,
  eua: 5 * 60 * 1000,
  cambio: 5 * 60 * 1000,
  macro: 6 * 60 * 60 * 1000,
  historico: 30 * 60 * 1000
};

function criarFinanceiro(opcoes = {}) {
  const fetchImpl = opcoes.fetchImpl || globalThis.fetch;
  const agoraFn = opcoes.agora || (() => new Date());
  const env = opcoes.env || process.env;
  const timeoutMs = Number(opcoes.timeoutMs) > 0 ? Number(opcoes.timeoutMs) : 6000;
  const cache = new Map();

  function chaveEnv(nome) {
    return String(env[nome] || '').trim();
  }

  async function buscarJson(fonte, url, headers = {}) {
    if (typeof fetchImpl !== 'function') {
      const e = new Error('fetch indisponivel'); e.fonte = fonte; throw e;
    }
    const controle = new AbortController();
    const timer = setTimeout(() => controle.abort(), timeoutMs);
    try {
      const resposta = await fetchImpl(url, {
        headers: { accept: 'application/json', ...headers },
        signal: controle.signal
      });
      let corpo = null;
      try { corpo = await resposta.json(); } catch { corpo = null; }
      const statusCorpo = corpo && (corpo.code || corpo.status);
      if (!resposta.ok || (corpo && corpo.status === 'error')) {
        const e = new Error('fonte respondeu ' + (resposta.status || statusCorpo || 'erro'));
        e.fonte = fonte;
        e.status = Number(resposta.status || statusCorpo) || 0;
        throw e; // nunca inclui URL, header ou corpo (podem conter chave)
      }
      return corpo;
    } catch (e) {
      if (e && e.fonte) throw e;
      const erro = new Error(e && e.name === 'AbortError' ? 'tempo esgotado' : 'falha de rede');
      erro.fonte = fonte;
      throw erro;
    } finally {
      clearTimeout(timer);
    }
  }

  // Cache em memoria por ativo+periodo. Em 429/falha, usa cache vencido
  // avisando; sem cache, propaga erro sanitizado.
  async function comCache(chave, ttl, carregar) {
    const agora = agoraFn();
    const guardado = cache.get(chave);
    if (guardado && agora.getTime() < guardado.expiraEm) {
      return { ...guardado.valor, doCache: true };
    }
    try {
      const valor = await carregar();
      cache.set(chave, { valor, expiraEm: agoraFn().getTime() + ttl, guardadoEm: agoraFn() });
      if (cache.size > 200) cache.delete(cache.keys().next().value);
      return valor;
    } catch (e) {
      if (guardado) {
        return {
          ...guardado.valor,
          doCache: true,
          cacheVencido: true,
          avisoCache: e && e.status === 429
            ? 'a fonte limitou as consultas; usando o último dado guardado'
            : 'a fonte falhou agora; usando o último dado guardado'
        };
      }
      throw e;
    }
  }

  function semChave(fonte, variavel) {
    const e = new Error('chave nao configurada');
    e.fonte = fonte; e.semChave = true; e.variavel = variavel;
    return e;
  }

  async function cotacaoB3(ativo, periodo) {
    const simbolo = ativo.simbolo;
    return comCache('b3:' + simbolo + ':' + (periodo ? periodo.dias : 0), TTL.b3, async () => {
      const chave = chaveEnv('BRAPI_API_KEY');
      const headers = chave ? { authorization: 'Bearer ' + chave } : {};
      const url = 'https://brapi.dev/api/v2/stocks/quote?symbols=' + encodeURIComponent(simbolo);
      let json;
      try {
        json = await buscarJson('brapi', url, headers);
      } catch (e) {
        if (!chave && (e.status === 401 || e.status === 403)) throw semChave('brapi', 'BRAPI_API_KEY');
        throw e;
      }
      const item = json && Array.isArray(json.results) ? json.results[0] : null;
      const d = item && item.data;
      if (!d || !Number.isFinite(Number(d.regularMarketPrice))) {
        const e = new Error('ativo nao encontrado'); e.fonte = 'brapi'; throw e;
      }
      const resultado = {
        tipo: 'b3', simbolo, nome: d.longName || d.shortName || ativo.nome || simbolo,
        preco: Number(d.regularMarketPrice), moeda: d.currency || 'BRL',
        variacaoDia: Number(d.regularMarketChangePercent),
        carimbo: d.regularMarketTime ? new Date(d.regularMarketTime) : null,
        fonte: 'brapi', atraso: 'cotação gratuita da brapi atualiza cerca de a cada 30 min, não é tempo real'
      };
      if (periodo) {
        const range = periodo.dias <= 7 ? '1mo' : periodo.dias <= 30 ? '3mo' : '1y';
        const hist = await comCache('b3hist:' + simbolo + ':' + range, TTL.historico, async () => {
          const h = await buscarJson('brapi',
            'https://brapi.dev/api/v2/stocks/historical?symbols=' + encodeURIComponent(simbolo) +
            '&range=' + range + '&interval=1d', headers);
          const hd = h && h.results && h.results[0] && h.results[0].data;
          const pontos = ((hd && hd.historicalDataPrice) || []).map((p) => ({
            data: new Date(Number(p.date) * 1000),
            preco: Number(p.adjustedClose != null ? p.adjustedClose : p.close)
          }));
          return { pontos };
        });
        resultado.variacaoPeriodo = variacaoNoPeriodo(hist.pontos, periodo.dias, resultado.preco);
        resultado.periodo = periodo;
      }
      return resultado;
    });
  }

  async function cotacaoEUA(ativo, periodo) {
    const simbolo = ativo.simbolo;
    return comCache('eua:' + simbolo + ':' + (periodo ? periodo.dias : 0), TTL.eua, async () => {
      const chave = chaveEnv('TWELVEDATA_API_KEY');
      if (!chave) throw semChave('Twelve Data', 'TWELVEDATA_API_KEY');
      const headers = { authorization: 'apikey ' + chave };
      const json = await buscarJson('Twelve Data',
        'https://api.twelvedata.com/quote?symbol=' + encodeURIComponent(simbolo), headers);
      if (!json || !Number.isFinite(Number(json.close))) {
        const e = new Error('ativo nao encontrado'); e.fonte = 'Twelve Data'; throw e;
      }
      const resultado = {
        tipo: 'eua', simbolo, nome: json.name || ativo.nome || simbolo,
        preco: Number(json.close), moeda: json.currency || 'USD',
        variacaoDia: Number(json.percent_change),
        carimbo: json.timestamp ? new Date(Number(json.timestamp) * 1000)
          : (json.datetime ? new Date(String(json.datetime).replace(' ', 'T') + 'Z') : null),
        fonte: 'Twelve Data',
        mercadoAberto: typeof json.is_market_open === 'boolean' ? json.is_market_open : undefined
      };
      if (periodo) {
        const tamanho = periodo.dias <= 7 ? 14 : periodo.dias <= 30 ? 45 : 400;
        const hist = await comCache('euahist:' + simbolo + ':' + tamanho, TTL.historico, async () => {
          const h = await buscarJson('Twelve Data',
            'https://api.twelvedata.com/time_series?symbol=' + encodeURIComponent(simbolo) +
            '&interval=1day&outputsize=' + tamanho, headers);
          const pontos = ((h && h.values) || []).map((p) => ({
            data: new Date(String(p.datetime).slice(0, 10) + 'T12:00:00Z'),
            preco: Number(p.close)
          }));
          return { pontos };
        });
        resultado.variacaoPeriodo = variacaoNoPeriodo(hist.pontos, periodo.dias, resultado.preco);
        resultado.periodo = periodo;
      }
      return resultado;
    });
  }

  async function cotacaoCripto(ativo, periodo) {
    return comCache('cripto:' + ativo.id + ':' + (periodo ? periodo.dias : 0), TTL.cripto, async () => {
      const chave = chaveEnv('COINGECKO_API_KEY');
      const headers = chave ? { 'x-cg-demo-api-key': chave } : {};
      const url = 'https://api.coingecko.com/api/v3/simple/price?ids=' + encodeURIComponent(ativo.id) +
        '&vs_currencies=usd,brl&include_24hr_change=true&include_last_updated_at=true&precision=full';
      let json;
      try {
        json = await buscarJson('CoinGecko', url, headers);
      } catch (e) {
        if (!chave && (e.status === 401 || e.status === 403)) throw semChave('CoinGecko', 'COINGECKO_API_KEY');
        throw e;
      }
      const d = json && json[ativo.id];
      if (!d || !Number.isFinite(Number(d.usd))) {
        const e = new Error('moeda nao encontrada'); e.fonte = 'CoinGecko'; throw e;
      }
      const resultado = {
        tipo: 'cripto', simbolo: ativo.simbolo, nome: ativo.nome,
        preco: Number(d.usd), moeda: 'USD', precoBrl: Number(d.brl),
        variacaoDia: Number(d.usd_24h_change),
        carimbo: d.last_updated_at ? new Date(Number(d.last_updated_at) * 1000) : null,
        fonte: 'CoinGecko'
      };
      if (periodo && periodo.dias > 1) {
        const dias = periodo.dias <= 7 ? 7 : periodo.dias <= 30 ? 30 : 365;
        const hist = await comCache('criptohist:' + ativo.id + ':' + dias, TTL.historico, async () => {
          const h = await buscarJson('CoinGecko',
            'https://api.coingecko.com/api/v3/coins/' + encodeURIComponent(ativo.id) +
            '/market_chart?vs_currency=usd&days=' + dias, headers);
          const pontos = ((h && h.prices) || []).map((p) => ({
            data: new Date(Number(p[0])), preco: Number(p[1])
          }));
          return { pontos };
        });
        resultado.variacaoPeriodo = variacaoNoPeriodo(hist.pontos, periodo.dias, resultado.preco);
        resultado.periodo = periodo;
      }
      return resultado;
    });
  }

  function parseDataBR(texto) {
    const m = String(texto || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!m) return null;
    return new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]), 15, 0, 0));
  }

  async function serieBCB(codigoSerie, quantidade) {
    const url = 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.' + codigoSerie +
      '/dados/ultimos/' + quantidade + '?formato=json';
    const json = await buscarJson('Banco Central', url);
    return (Array.isArray(json) ? json : [])
      .map((p) => ({ data: parseDataBR(p.data), valor: Number(String(p.valor).replace(',', '.')) }))
      .filter((p) => p.data && Number.isFinite(p.valor))
      .sort((a, b) => a.data - b.data);
  }

  async function cotacaoMacro(ativo) {
    return comCache('macro:' + ativo.codigo, TTL.macro, async () => {
      const agora = agoraFn();
      if (ativo.codigo === 'selic') {
        // Serie 432 projeta dias futuros; busca por periodo ate hoje.
        const fim = partesData(agora);
        const inicioData = new Date(agora.getTime() - 45 * 24 * 60 * 60 * 1000);
        const ini = partesData(inicioData);
        const url = 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.432/dados?formato=json' +
          '&dataInicial=' + ini.day + '/' + ini.month + '/' + ini.year +
          '&dataFinal=' + fim.day + '/' + fim.month + '/' + fim.year;
        const json = await buscarJson('Banco Central', url);
        const pontos = (Array.isArray(json) ? json : [])
          .map((p) => ({ data: parseDataBR(p.data), valor: Number(String(p.valor).replace(',', '.')) }))
          .filter((p) => p.data && p.data <= agora && Number.isFinite(p.valor))
          .sort((a, b) => a.data - b.data);
        const ultimo = pontos[pontos.length - 1];
        if (!ultimo) { const e = new Error('sem dado'); e.fonte = 'Banco Central'; throw e; }
        return {
          tipo: 'macro', codigo: 'selic', nome: ativo.nome, valor: ultimo.valor,
          unidade: '% ao ano', carimbo: ultimo.data, fonte: 'Banco Central (SGS 432)'
        };
      }
      if (ativo.codigo === 'ipca') {
        const pontos = await serieBCB(433, 13);
        const ultimo = pontos[pontos.length - 1];
        if (!ultimo) { const e = new Error('sem dado'); e.fonte = 'Banco Central'; throw e; }
        const ultimos12 = pontos.slice(-12);
        const acumulado12 = ultimos12.length === 12
          ? (ultimos12.reduce((acc, p) => acc * (1 + p.valor / 100), 1) - 1) * 100
          : null;
        return {
          tipo: 'macro', codigo: 'ipca', nome: ativo.nome, valor: ultimo.valor,
          unidade: '% no mês', acumulado12, carimbo: ultimo.data,
          fonte: 'Banco Central (SGS 433, dado do IBGE)'
        };
      }
      // CDI anualizado (SGS 4389).
      const pontos = await serieBCB(4389, 3);
      const ultimo = pontos[pontos.length - 1];
      if (!ultimo) { const e = new Error('sem dado'); e.fonte = 'Banco Central'; throw e; }
      return {
        tipo: 'macro', codigo: 'cdi', nome: ativo.nome, valor: ultimo.valor,
        unidade: '% ao ano', carimbo: ultimo.data, fonte: 'Banco Central (SGS 4389)'
      };
    });
  }

  async function cotacaoCambio(ativo) {
    return comCache('cambio:' + ativo.par + ':' + (ativo.ptax ? 'ptax' : 'dia'), TTL.cambio, async () => {
      if (!ativo.ptax) {
        try {
          const json = await buscarJson('AwesomeAPI',
            'https://economia.awesomeapi.com.br/json/last/' + ativo.par);
          const d = json && json[ativo.par.replace('-', '')];
          if (d && Number.isFinite(Number(d.bid))) {
            return {
              tipo: 'cambio', nome: ativo.nome, preco: Number(d.bid),
              precoVenda: Number(d.ask), moeda: 'BRL',
              variacaoDia: Number(d.pctChange),
              carimbo: d.timestamp ? new Date(Number(d.timestamp) * 1000) : null,
              fonte: 'AwesomeAPI'
            };
          }
        } catch (e) {
          if (e.status === 429) throw e; // cache vencido cuida; sem cache, avisa limite
          // cai para o PTAX oficial abaixo
        }
      }
      // PTAX oficial (Olinda): periodo dos ultimos 10 dias, ultimo boletim.
      const agora = agoraFn();
      const fmt = (data) => {
        const p = partesData(data);
        return p.month + '-' + p.day + '-' + p.year;
      };
      const inicio = new Date(agora.getTime() - 10 * 24 * 60 * 60 * 1000);
      const url = 'https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/' +
        'CotacaoMoedaPeriodo(moeda=@moeda,dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)' +
        "?@moeda='" + ativo.moeda + "'&@dataInicial='" + fmt(inicio) +
        "'&@dataFinalCotacao='" + fmt(agora) + "'&$format=json";
      const json = await buscarJson('Banco Central (PTAX)', url);
      const valores = (json && Array.isArray(json.value) ? json.value : [])
        .map((v) => ({
          compra: Number(v.cotacaoCompra), venda: Number(v.cotacaoVenda),
          carimbo: v.dataHoraCotacao ? new Date(String(v.dataHoraCotacao).replace(' ', 'T') + '-03:00') : null,
          boletim: v.tipoBoletim || ''
        }))
        .filter((v) => Number.isFinite(v.venda) && v.carimbo)
        .sort((a, b) => a.carimbo - b.carimbo);
      const ultimo = valores[valores.length - 1];
      if (!ultimo) { const e = new Error('sem cotacao PTAX'); e.fonte = 'Banco Central (PTAX)'; throw e; }
      return {
        tipo: 'cambio', nome: ativo.nome + ' PTAX', preco: ultimo.compra,
        precoVenda: ultimo.venda, moeda: 'BRL', carimbo: ultimo.carimbo,
        fonte: 'Banco Central (PTAX' + (ultimo.boletim ? ', boletim ' + ultimo.boletim : '') + ')'
      };
    });
  }

  async function buscarAtivo(ativo, periodo) {
    if (ativo.tipo === 'b3') return cotacaoB3(ativo, periodo);
    if (ativo.tipo === 'eua') return cotacaoEUA(ativo, periodo);
    if (ativo.tipo === 'cripto') return cotacaoCripto(ativo, periodo);
    if (ativo.tipo === 'macro') return cotacaoMacro(ativo);
    if (ativo.tipo === 'cambio') return cotacaoCambio(ativo);
    const e = new Error('tipo desconhecido'); e.fonte = 'financeiro'; throw e;
  }

  // Busca todos os ativos da classificacao; falha de um nao derruba os outros.
  async function consultar(classificacao) {
    const resultados = [];
    const falhas = [];
    for (const ativo of classificacao.ativos || []) {
      try {
        resultados.push(await buscarAtivo(ativo, classificacao.periodo));
      } catch (e) {
        falhas.push({
          ativo, fonte: e.fonte || 'fonte financeira', status: e.status || 0,
          semChave: Boolean(e.semChave), variavel: e.variavel || ''
        });
      }
    }
    return { resultados, falhas, agora: agoraFn() };
  }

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

  return {
    classificar: classificarFinanceiro,
    consultar,
    formatarResposta,
    montarEvidencia,
    _cache: cache
  };
}

const padrao = criarFinanceiro();

module.exports = {
  criarFinanceiro,
  classificarFinanceiro,
  ehPedidoCompraVenda,
  candidatosNoTexto,
  detectarTickerComTypo,
  descreverQuando,
  estadoMercado,
  variacaoNoPeriodo,
  FRASE_ESCOPO,
  classificar: padrao.classificar,
  consultar: padrao.consultar,
  formatarResposta: padrao.formatarResposta,
  montarEvidencia: padrao.montarEvidencia
};
