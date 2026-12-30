// assuntos/financeiro/classificar.js
// Classificacao hibrida do financeiro: candidato do catalogo + intencao
// pelo contexto, e a trava de compra/venda fora de escopo (extraido
// verbatim de index.js na etapa 2 do item 7).

const { normalizar } = require('../../core/texto');
const {
  CRIPTOS, ACOES_BR_NOMES, ACOES_EUA, MACRO, CAMBIO,
  SINAIS_PRECO, SINAIS_VARIACAO, SINAIS_MERCADO, SINAIS_NOTICIA
} = require('./catalogo');

const { FRASE_ESCOPO, DEBOCHE } = require('../../core/conversa/mensagens'); // Mensagens prontas num lugar so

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
      // "dia" e palavra comum: so vira ETF com bolsa/cotacao/preco/acao
      // explicito na frase, nunca por variacao solta ("o dia subiu"?).
      if (nome === 'dia' &&
          !/\b(bolsa|cotacao|preco|acao|acoes|etf|dow jones|ticker|papel|mercado financeiro)\b/.test(t)) continue;
      if (['meta', 'google', 'visa', 'apple'].includes(nome) &&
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

  // Pedido de musica/letra/baixa precede financeiro: titulo de musica
  // ("Musica deus e eu") nunca herda ativo da janela nem vira cotacao.
  if (/\b(musica|letra|baixa|baixar|download|toca|tocar|ouvir|escuta)\b/.test(t) &&
      !/\b(cotacao|bolsa|preco da acao|acao da|etf)\b/.test(t)) {
    return { ...vazio, motivo: 'pedido de musica precede financeiro' };
  }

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
      (temPreco || temVariacao || periodo || temNoticia ||
       /^(e )?(agora|hoje|ontem|na semana|no mes|no ano)\b/.test(t))) {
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

module.exports = {
  classificarFinanceiro, ehPedidoCompraVenda, candidatosNoTexto,
  detectarTickerComTypo, FRASE_ESCOPO, DEBOCHE
};
