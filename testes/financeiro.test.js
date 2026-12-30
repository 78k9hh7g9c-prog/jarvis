// Testes do modulo financeiro: roteador hibrido (keyword levanta candidato,
// contexto + janela decidem), fontes mockadas, relogio injetavel, cache,
// 429, sem chave, escopo compra/venda e nenhuma chave na saida.
const test = require('node:test');
const assert = require('node:assert');

const {
  criarFinanceiro, classificarFinanceiro, ehPedidoCompraVenda,
  descreverQuando, estadoMercado, FRASE_ESCOPO
} = require('../assuntos/financeiro');

const AGORA = new Date('2026-12-23T18:00:00Z'); // quarta, 15h em Sao Paulo
const CHAVES_FALSAS = {
  BRAPI_API_KEY: 'chave-falsa-brapi-123',
  COINGECKO_API_KEY: 'chave-falsa-coingecko-456',
  TWELVEDATA_API_KEY: 'chave-falsa-twelve-789'
};

function respostaJson(corpo, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => corpo };
}

function fetchMock(rotas, registro = []) {
  return async (url, opcoes = {}) => {
    registro.push({ url: String(url), headers: opcoes.headers || {} });
    for (const [trecho, resposta] of rotas) {
      if (String(url).includes(trecho)) {
        return typeof resposta === 'function' ? resposta(url, opcoes) : resposta;
      }
    }
    return respostaJson({ erro: 'rota nao mockada' }, 404);
  };
}

function historicoBrapi() {
  const dia = 24 * 60 * 60;
  const base = Math.floor(Date.UTC(2026, 11, 23, 18) / 1000);
  return respostaJson({
    results: [{
      symbol: 'PETR4',
      data: {
        historicalDataPrice: [
          { date: base, close: 41, adjustedClose: 41 },
          { date: base - 7 * dia, close: 40, adjustedClose: 40 },
          { date: base - 30 * dia, close: 37.27, adjustedClose: 37.27 }
        ]
      }
    }]
  });
}

test('roteador hibrido: candidato + intencao, keyword sozinha nao chama', () => {
  const sim = [
    'Jarvis, quanto tá a PETR4?',
    'quanto tá o bitcoin?',
    'a Nvidia subiu hoje?',
    'qual a Selic atual?',
    'como tá o Ibovespa hoje?',
    'dólar tá quanto?',
    'por que a Petrobras caiu?',
    'compara PETR4 e VALE3 na semana'
  ];
  for (const frase of sim) {
    assert.strictEqual(classificarFinanceiro(frase).financeiro, true, frase);
  }
  const nao = [
    'bitcoin é muito legal',
    'ontem vi um vídeo sobre a Petrobras',
    'tô sem dólar pra viajar',
    'sonhei com euro essa noite',
    'comi uma maçã hoje',
    'isso vale muito a pena',
    'o sol tá forte hoje',
    'me manda o link disso',
    'alguém viu o jogo ontem?'
  ];
  for (const frase of nao) {
    assert.strictEqual(classificarFinanceiro(frase).financeiro, false, frase);
  }
  // Ambiguidade resolvida pelo contexto.
  assert.strictEqual(classificarFinanceiro('a Vale subiu hoje?').ativos[0].simbolo, 'VALE3');
  assert.strictEqual(classificarFinanceiro('ação da Apple tá quanto?').ativos[0].simbolo, 'AAPL');
  assert.strictEqual(classificarFinanceiro('dólar tá caro hoje?').financeiro, true);
});

test('janela das 10: seguimento curto herda o ativo, sem janela nao inventa', () => {
  const contexto = 'Fulano: Jarvis, quanto tá a PETR4? Jarves: PETR4 a R$ 41.';
  const r = classificarFinanceiro('e na semana, subiu?', { contextoRecente: contexto });
  assert.strictEqual(r.financeiro, true);
  assert.strictEqual(r.ativos[0].simbolo, 'PETR4');
  assert.strictEqual(r.periodo.dias, 7);
  assert.strictEqual(classificarFinanceiro('e na semana, subiu?').financeiro, false);
  assert.strictEqual(classificarFinanceiro('beleza, obrigado', { contextoRecente: contexto }).financeiro, false);
});

test('musica precede financeiro: titulo com e nao herda DIA da janela', () => {
  const contexto = 'cotacao do dia hoje bolsa preco';
  for (const frase of ['Musica deus e eu', 'baixa a musica deus e eu', 'letra de deus e eu', 'manda a musica do dia']) {
    assert.strictEqual(classificarFinanceiro(frase, { contextoRecente: contexto }).financeiro, false, frase);
  }
  // dia palavra comum: so com contexto bolsa/cotacao explicito na frase
  assert.strictEqual(classificarFinanceiro('como foi o dia hoje?').financeiro, false);
  assert.strictEqual(classificarFinanceiro('cotacao do DIA na bolsa').financeiro, true);
  assert.strictEqual(classificarFinanceiro('quanto tá a PETR4?').financeiro, true);
});

test('escopo compra/venda: bloqueia opiniao, nao bloqueia preco nem analise', () => {
  const bloqueia = [
    'Jarvis, devo comprar PETR4?',
    'vale a pena vender bitcoin agora?',
    'entra ou sai da Nvidia?',
    'me diz se compro ações da Apple',
    'o que você acha de comprar ethereum?'
  ];
  for (const frase of bloqueia) {
    const r = classificarFinanceiro(frase);
    assert.strictEqual(r.escopoCompraVenda, true, frase);
  }
  assert.ok(FRASE_ESCOPO.endsWith('😆'));
  const naoBloqueia = [
    'quanto custa comprar 1 bitcoin?',
    'analisa os riscos da PETR4',
    'a Apple comprou uma startup de IA',
    'devo comprar um carro novo?'
  ];
  for (const frase of naoBloqueia) {
    assert.strictEqual(classificarFinanceiro(frase).escopoCompraVenda, false, frase);
  }
  assert.strictEqual(ehPedidoCompraVenda('devo vender minhas ações?', false), true);
});

test('relogio: hoje, ontem, atraso e mercado fechado no fim de semana', () => {
  assert.match(descreverQuando(new Date('2026-12-23T17:30:00Z'), AGORA), /hoje às 14h30/);
  assert.match(descreverQuando(new Date('2026-12-22T20:00:00Z'), AGORA), /ontem às 17h00/);
  assert.match(descreverQuando(new Date('2026-12-23T14:00:00Z'), AGORA), /não é tempo real/);
  const sabado = new Date('2026-12-26T15:00:00Z');
  assert.match(estadoMercado('b3', sabado), /fim de semana/);
  assert.match(estadoMercado('cripto', sabado), /24h/);
});

test('B3: cotacao com data/hora, atraso declarado e variacao calculada', async () => {
  const registro = [];
  const fin = criarFinanceiro({
    agora: () => AGORA, env: CHAVES_FALSAS,
    fetchImpl: fetchMock([
      ['stocks/historical', historicoBrapi()],
      ['stocks/quote', respostaJson({
        results: [{
          symbol: 'PETR4',
          data: {
            longName: 'Petroleo Brasileiro SA Pfd', currency: 'BRL',
            regularMarketPrice: 41, regularMarketChangePercent: 0.59,
            regularMarketTime: '2026-12-23T17:30:00.000Z'
          }
        }]
      })]
    ], registro)
  });
  const classe = fin.classificar('quanto a PETR4 subiu na semana?');
  const consulta = await fin.consultar(classe);
  const texto = fin.formatarResposta(consulta);
  assert.match(texto, /PETR4/);
  assert.match(texto, /R\$ 41,00/);
  assert.match(texto, /\+2,50%/); // 40 -> 41 calculado no codigo
  assert.match(texto, /hoje às 14h30/);
  assert.match(texto, /não é tempo real/);
  assert.match(texto, /Fonte: brapi/);
  assert.ok(!texto.includes(CHAVES_FALSAS.BRAPI_API_KEY));
  assert.strictEqual(registro[0].headers.authorization, 'Bearer ' + CHAVES_FALSAS.BRAPI_API_KEY);

  // Cache: segunda consulta igual nao busca de novo.
  const antes = registro.length;
  await fin.consultar(classe);
  assert.strictEqual(registro.length, antes);
});

test('EUA e cripto em R$ e US$, com historico', async () => {
  const fin = criarFinanceiro({
    agora: () => AGORA, env: CHAVES_FALSAS,
    fetchImpl: fetchMock([
      ['api.twelvedata.com/time_series', respostaJson({
        values: [
          { datetime: '2026-12-23', close: '110' },
          { datetime: '2026-11-23', close: '100' }
        ]
      })],
      ['api.twelvedata.com/quote', respostaJson({
        symbol: 'NVDA', name: 'NVIDIA Corp', currency: 'USD',
        datetime: '2026-12-23 12:55:00', timestamp: Math.floor(AGORA.getTime() / 1000) - 300,
        close: '110', percent_change: '2.5', is_market_open: true
      })],
      ['coins/bitcoin/market_chart', respostaJson({
        prices: [[AGORA.getTime() - 30 * 86400000, 80000], [AGORA.getTime(), 88000]]
      })],
      ['simple/price', respostaJson({
        bitcoin: {
          usd: 88000, brl: 495000, usd_24h_change: 1.25,
          last_updated_at: Math.floor(AGORA.getTime() / 1000) - 60
        }
      })]
    ])
  });
  const eua = fin.formatarResposta(await fin.consultar(fin.classificar('Nvidia subiu no mês?')));
  assert.match(eua, /US\$ 110,00/);
  assert.match(eua, /\+10,00%/);
  assert.match(eua, /mercado aberto/);

  const cripto = fin.formatarResposta(await fin.consultar(fin.classificar('bitcoin no mês?')));
  assert.match(cripto, /R\$ 495\.000,00 \/ US\$ 88\.000,00/);
  assert.match(cripto, /24h: \+1,25%/);
  assert.match(cripto, /\+10,00%/);
});

test('economia BCB e cambio com fallback PTAX', async () => {
  const ipca = Array.from({ length: 13 }, (_, i) => ({
    data: '01/' + String((i % 12) + 1).padStart(2, '0') + '/2026', valor: '0.50'
  }));
  const fin = criarFinanceiro({
    agora: () => AGORA, env: {},
    fetchImpl: fetchMock([
      ['bcdata.sgs.432', respostaJson([
        { data: '22/12/2026', valor: '13.75' },
        { data: '23/12/2026', valor: '13.75' }
      ])],
      ['bcdata.sgs.433', respostaJson(ipca)],
      ['bcdata.sgs.4389', respostaJson([{ data: '22/12/2026', valor: '13.65' }])],
      ['awesomeapi', respostaJson({ erro: 'fora' }, 500)],
      ['CotacaoMoedaPeriodo', respostaJson({
        value: [{
          cotacaoCompra: 5.64, cotacaoVenda: 5.65,
          dataHoraCotacao: '2026-12-23 13:05:00', tipoBoletim: 'Fechamento PTAX'
        }]
      })]
    ])
  });
  const selic = fin.formatarResposta(await fin.consultar(fin.classificar('qual a Selic?')));
  assert.match(selic, /13,75% ao ano/);
  assert.match(selic, /Banco Central/);
  const ipcaTexto = fin.formatarResposta(await fin.consultar(fin.classificar('IPCA atual?')));
  assert.match(ipcaTexto, /0,50% no mês/);
  assert.match(ipcaTexto, /Acumulado em 12 meses: 6,17%/);
  const dolar = fin.formatarResposta(await fin.consultar(fin.classificar('dólar tá quanto?')));
  assert.match(dolar, /PTAX/);
  assert.match(dolar, /R\$ 5,65/);
});

test('429 com cache vencido avisa; sem cache e sem chave degrada honesto', async () => {
  let relogio = AGORA;
  let chamadas = 0;
  const fin = criarFinanceiro({
    agora: () => relogio, env: CHAVES_FALSAS,
    fetchImpl: async () => {
      chamadas++;
      if (chamadas === 1) {
        return respostaJson({
          bitcoin: { usd: 88000, brl: 495000, usd_24h_change: 1, last_updated_at: Math.floor(AGORA.getTime() / 1000) }
        });
      }
      return respostaJson({ status: 'error' }, 429);
    }
  });
  const classe = fin.classificar('quanto tá o bitcoin?');
  await fin.consultar(classe);
  relogio = new Date(AGORA.getTime() + 2 * 60 * 1000); // cache de 60s venceu
  const texto = fin.formatarResposta(await fin.consultar(classe));
  assert.match(texto, /limitou as consultas/);
  assert.match(texto, /US\$ 88\.000,00/);

  const semChave = criarFinanceiro({
    agora: () => AGORA, env: {},
    fetchImpl: fetchMock([['twelvedata', respostaJson({}, 401)]])
  });
  const textoSem = semChave.formatarResposta(
    await semChave.consultar(semChave.classificar('quanto tá a Apple?'))
  );
  assert.match(textoSem, /TWELVEDATA_API_KEY não está configurada/);
  assert.ok(!/\d+,\d{2}/.test(textoSem)); // nenhum numero chutado
});

test('API fora do ar: sem numero inventado e sem chave na saida', async () => {
  const fin = criarFinanceiro({
    agora: () => AGORA, env: CHAVES_FALSAS,
    fetchImpl: async () => { throw new Error('rede caiu com ' + CHAVES_FALSAS.BRAPI_API_KEY); }
  });
  const consulta = await fin.consultar(fin.classificar('quanto tá a PETR4?'));
  const texto = fin.formatarResposta(consulta) + fin.montarEvidencia(consulta);
  assert.match(texto, /não vou chutar número/);
  for (const chave of Object.values(CHAVES_FALSAS)) assert.ok(!texto.includes(chave));
});
