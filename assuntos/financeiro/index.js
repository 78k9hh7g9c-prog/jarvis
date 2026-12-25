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

// Porta publica do financeiro: a implementacao mora em catalogo.js,
// classificar.js, relogio.js, fontes.js (clientes + cache) e
// resposta.js. Os exports sao os mesmos de antes da separacao.

const {
  classificarFinanceiro, ehPedidoCompraVenda, candidatosNoTexto,
  detectarTickerComTypo, FRASE_ESCOPO
} = require('./classificar');
const { descreverQuando, estadoMercado, variacaoNoPeriodo } = require('./relogio');
const { criarFontes } = require('./fontes');
const { formatarResposta, montarEvidencia } = require('./resposta');

function criarFinanceiro(opcoes = {}) {
  const fontes = criarFontes(opcoes);
  return {
    classificar: classificarFinanceiro,
    consultar: fontes.consultar,
    formatarResposta,
    montarEvidencia,
    _cache: fontes._cache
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
