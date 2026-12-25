// assuntos/financeiro/catalogo.js
// Catalogo de candidatos e sinais de intencao do financeiro (extraido
// verbatim de index.js na etapa 2 do item 7). So levanta candidato;
// quem decide a intencao e classificar.js.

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

module.exports = {
  CRIPTOS, ACOES_BR_NOMES, ACOES_EUA, MACRO, CAMBIO,
  SINAIS_PRECO, SINAIS_VARIACAO, SINAIS_PERIODO, SINAIS_MERCADO, SINAIS_NOTICIA
};
