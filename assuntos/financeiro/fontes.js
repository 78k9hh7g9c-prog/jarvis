// assuntos/financeiro/fontes.js
// Clientes das fontes do financeiro, com cache, timeout e erro
// sanitizado (sem chave). Extraido verbatim de index.js na etapa 2 do
// item 7: cada criarFontes() tem UM cache proprio, compartilhado por
// todos os clientes daquela instancia (nunca duplicado).

const { partesData, variacaoNoPeriodo } = require('./relogio');

const TTL = {
  cripto: 60 * 1000,
  b3: 10 * 60 * 1000,
  eua: 5 * 60 * 1000,
  cambio: 5 * 60 * 1000,
  macro: 6 * 60 * 60 * 1000,
  historico: 30 * 60 * 1000
};


function criarFontes(opcoes = {}) {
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

  return { consultar, _cache: cache };
}

module.exports = { criarFontes };
