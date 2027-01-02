// core/fluxos/factual.js
// Factual: consulta enriquecida, base refinada e fonte oficial do assunto.

const { normalizarSemCorte, fonteJaPostada } = require('../texto');
const { envolverDadoExterno } = require('../regras/dado-externo'); // Material de fonte: dado, nao ordem

function criarFluxoFactual(deps) {
  const { busca, refinadorMod, errosMod, cacheAssunto, pistas, assuntosMod, linguagensMod } = deps;
  return { extrairTextoRecenteCurta, enriquecerConsultaComContexto, resolverContextoLinguagemComCitado, normalizarResultadosBusca, prepararBaseFactual, baseOficialPara };

// Extrai trechos textuais recentes (janela situacional + trocas guardadas)
function extrairTextoRecenteCurta(historicoCurto) {
  if (!Array.isArray(historicoCurto) || !historicoCurto.length) return '';
  return historicoCurto
    .slice(-4)
    .map((item) => (typeof item === 'string' ? item : String((item && (item.texto || item.pergunta || item.resposta)) || '')))
    .filter(Boolean)
    .join(' ')
    .trim();
}

// Monta a consulta de busca factual incluindo o contexto anterior quando a pergunta atual for curta/solta
function enriquecerConsultaComContexto(textoAtual, dados, historicoCurto) {
  const atual = String(textoAtual || '').trim(); // Texto atual da pergunta
  if (!atual) return ''; // Sem consulta

  // Quadro unico: contexto antigo so enriquece em continuacao/
  // citada-alvo/meta-citada. Entidade explicita atual (citada-fundo
  // ou nova) busca so a pergunta atual, sem herdar entidade/autor/ano.
  const quadro = dados && dados.quadro;
  if (quadro && !quadro.contextoAutorizado) return atual;
  const citado = String((dados && dados.textoCitado) || '').trim(); // Texto citado na mensagem atual
  const contextoAnterior = extrairTextoRecenteCurta(historicoCurto); // Contexto recente da memoria curta
  const apoio = citado || contextoAnterior; // Prioriza texto citado e usa memoria curta como apoio
  if (!apoio) return atual; // Sem contexto previo para anexar

  const palavras = atual.split(/\s+/).filter(Boolean); // Conta palavras da mensagem atual
  // Seguimento de verdade e referencial ou curtissimo ("e o elenco?",
  // "quantas temporadas tem"). Pergunta autossuficiente ("quais sao as
  // melhores praias do Brasil", 7 palavras) NAO ganha termos da
  // conversa anterior: contexto alheio polui a consulta e a busca
  // volta vazia, virando recusa de fonte sem motivo.
  // Continuacao de recomendacao (resposta curta ao estilo que ele
  // perguntou) tambem e seguimento: a consulta precisa do assunto
  // do fio ("praias") + estilo atual, senao busca so o estilo.
  const continuacaoRecomendacao = Boolean(dados && dados.contrato &&
    dados.contrato.recomendacao && dados.contrato.continuacao);
  const pareceSeguimento = continuacaoRecomendacao ||
    (quadro && quadro.contextoAutorizado && quadro.ato === 'continuacao') ||
    palavras.length <= 4
    || /\b(e por que|por que|porque|e o que|e como|e onde|e quando|qual o motivo|disso|isso|ele|ela|eles|elas|esse|essa)\b/i.test(atual); // Identifica pergunta curta ou referencial
  if (!pareceSeguimento) return atual; // Mantem consulta direta quando ja e autossuficiente

  const palavrasApoio = normalizarSemCorte(apoio)
    .split(/[^a-z0-9]+/)
    .filter((p) => p.length >= 4 && !['para', 'como', 'qual', 'quais', 'onde', 'quando', 'porque', 'sobre', 'esse', 'essa', 'isso', 'este', 'esta', 'foi', 'era', 'sao', 'tem', 'mais', 'muito'].includes(p)); // Filtra termos relevantes do contexto anterior

  const unicos = []; // Evita repetir palavras no apoio
  for (const p of palavrasApoio) {
    if (!unicos.includes(p)) unicos.push(p); // Adiciona palavra unica
    if (unicos.length >= 6) break; // Limita apoio a no maximo 6 termos-chave
  }

  if (!unicos.length) return atual; // Sem termos-chave uteis no contexto
  return (atual + ' ' + unicos.join(' ')).trim(); // Combina pergunta atual com termos-chave do contexto
}
// Resolve a diretriz de linguagem priorizando o texto atual e usando o citado so quando necessario
function resolverContextoLinguagemComCitado(dados) {
  if (!linguagensMod || typeof linguagensMod.resolverLinguagem !== 'function') return null; // Sem modulo de linguagem
  const textoAtual = String(dados.texto || '').trim(); // Texto enviado agora
  const citado = String(dados.textoCitado || '').trim(); // Texto da mensagem citada

  if (!textoAtual) {
    return linguagensMod.resolverLinguagem('', citado); // Usa citado quando mensagem atual e vazia
  }
  const resolvidoTexto = linguagensMod.resolverLinguagem(textoAtual, ''); // Avalia apenas o texto atual
  if (resolvidoTexto && resolvidoTexto.nome && resolvidoTexto.nome !== 'geral') {
    return resolvidoTexto; // Mantem linguagem especifica detectada no texto atual
  }
  const palavras = textoAtual.split(/\s+/).filter(Boolean); // Conta palavras do texto atual
  if (palavras.length <= 3 && citado) {
    return linguagensMod.resolverLinguagem(textoAtual, citado); // Permite citado apoiar pedidos curtos
  }
  return resolvidoTexto; // Retorna resultado base
}
// Normaliza os itens crus retornados pela busca factual em { titulo, trecho, link }
function normalizarResultadosBusca(retornoBusca) {
  const listaBruta = Array.isArray(retornoBusca)
    ? retornoBusca
    : (retornoBusca && (
        retornoBusca.trechos ||
        retornoBusca.resultados ||
        retornoBusca.itens ||
        retornoBusca.items ||
        retornoBusca.fontes
      )) || []; // Aceita array direto ou campos comuns do retorno de busca

  if (!Array.isArray(listaBruta)) return []; // Garante array quando estrutura for inesperada

  return listaBruta
    .map((item, idx) => {
      if (!item) return null; // Ignora item vazio
      if (typeof item === 'string') {
        const limpo = item.trim(); // Remove espacos extras
        return limpo ? { titulo: 'Fonte ' + (idx + 1), trecho: limpo, link: '' } : null; // Padroniza string solta
      }
      const titulo = String(item.titulo || item.title || ('Fonte ' + (idx + 1))).trim(); // Preserva titulo da fonte
      const trecho = String(
        item.trecho || item.conteudo || item.content || item.snippet || item.resumo || item.texto || ''
      ).trim(); // Extrai o conteudo principal sem perder campos alternativos
      const link = String(item.link || item.url || item.href || '').trim(); // Preserva URL real para checagem no invariantes
      if (!trecho && !link) return null; // Descarta registro sem texto nem link
      return { titulo, trecho: trecho || link, link }; // Retorna item padronizado para o refinador
    })
    .filter(Boolean); // Remove entradas nulas
}

// Executa busca factual (assuntos/busca-factual.js), refina ate 3 trechos e prepara metadados para as invariantes
async function prepararBaseFactual(textoConsulta, chaveCache, opcoesBusca = {}) {
  const estado = {
    blocoRefinado: '',
    semBase: false,
    contradicoes: [],
    linksPermitidos: [],
    trechos: [],
    fatosRefinados: [],
    lacunas: [],
    soFontesRepetidas: false,
    fonte: '-'
  }; // Estado padrao repassado ao LLM, ao invariantes e a memoria de fatos

  const consulta = String(textoConsulta || '').trim(); // Texto limpo da consulta
  if (!consulta || !busca) return estado; // Sem consulta ou modulo de busca, segue sem base externa
  // Cache de assunto: continuacao usa a base guardada, sem pesquisar
  // do zero nem trocar de assunto.
  if (chaveCache) {
    const guardado = cacheAssunto.pegar(chaveCache);
    if (guardado && guardado.base && guardado.base.blocoRefinado &&
        pistas.normalizarFrase(guardado.assunto) === pistas.normalizarFrase(consulta)) {
      return guardado.base;
    }
  }

  let retornoBusca = null; // Guarda resposta bruta da busca factual
  try {
    if (typeof busca.buscarFatos === 'function') {
      // fontePreferida: pasta do assunto despacha pra fonte principal
      // oficial antes da busca generica (cascata em assuntos/busca-factual.js).
      retornoBusca = await busca.buscarFatos(consulta, 3, opcoesBusca);
    } else if (typeof busca.buscarWeb === 'function') {
      retornoBusca = await busca.buscarWeb(consulta); // Alternativa de busca web
    } else if (typeof busca.pesquisar === 'function') {
      retornoBusca = await busca.pesquisar(consulta); // Segunda alternativa de busca
    } else if (typeof busca.buscar === 'function') {
      retornoBusca = await busca.buscar(consulta); // Terceira alternativa caso exporte buscar()
    }
  } catch (e) {
    if (errosMod && errosMod.registrarErro) {
      errosMod.registrarErro('orquestrador-prepararBaseFactual', e, { consulta }); // Registra falha de busca sem quebrar o bot
    }
    return estado; // Retorna estado limpo em caso de erro na busca
  }

  const trechosRetornados = normalizarResultadosBusca(retornoBusca);
  estado.fonte = opcoesBusca.fontePreferida ? 'fonte-oficial'
    : trechosRetornados.some((t) => /wikipedia\.org/i.test(t.link || '')) ? 'wikipedia'
    : trechosRetornados.length ? 'gerais' : '-'; // Padroniza retorno independente do nome do campo
  // Anti-repeticao de postagem: fonte ja postada naquele destino
  // sai antes do refinador; sobrando so repetida, quem chama avisa
  // a dona em vez de postar duplicado.
  const excluirFontes = Array.isArray(opcoesBusca.excluirFontes) ? opcoesBusca.excluirFontes : [];
  const trechosBrutos = excluirFontes.length
    ? trechosRetornados.filter((trecho) => !fonteJaPostada(trecho, excluirFontes))
    : trechosRetornados;
  if (!trechosBrutos.length) {
    estado.soFontesRepetidas = Boolean(
      (retornoBusca && retornoBusca.soFontesRepetidas) ||
      (excluirFontes.length && trechosRetornados.length));
    estado.semBase = estado.soFontesRepetidas;
    return estado; // Sem resultados externos, permite fluxo normal do LLM com suas regras
  }

  if (refinadorMod && typeof refinadorMod.refinarTrechos === 'function') {
    const refinado = await refinadorMod.refinarTrechos(consulta, trechosBrutos); // Refina ate 3 trechos respeitando teto de 5000 chars
    estado.blocoRefinado = refinado && refinado.texto ? refinado.texto : ''; // Texto estruturado de fatos, inferencias, contradicoes e lacunas
    estado.semBase = Boolean(refinado && refinado.semBase); // Marca quando nao ha base util
    estado.contradicoes = Array.isArray(refinado && refinado.contradicoes) ? refinado.contradicoes : []; // Contradicoes e explicacoes do refinador
    estado.linksPermitidos = Array.isArray(refinado && refinado.trechos)
      ? refinado.trechos.map((t) => t && t.link).filter(Boolean)
      : trechosBrutos.map((t) => t.link).filter(Boolean); // Links reais validados
    estado.trechos = Array.isArray(refinado && refinado.trechos) ? refinado.trechos : trechosBrutos;
    estado.fatosRefinados = Array.isArray(refinado && refinado.fatos) ? refinado.fatos : [];
    estado.lacunas = Array.isArray(refinado && refinado.lacunas) ? refinado.lacunas : [];
  } else {
    estado.blocoRefinado = trechosBrutos
      .slice(0, 3)
      .map((t, i) => (i + 1) + '. ' + t.titulo + (t.link ? ' [' + t.link + ']' : '') + ': ' + t.trecho)
      .join('\n'); // Monta fallback simples caso refinador nao esteja carregado
    estado.linksPermitidos = trechosBrutos.slice(0, 3).map((t) => t.link).filter(Boolean); // Links permitidos no fallback
    estado.trechos = trechosBrutos.slice(0, 3);
  }

  if (chaveCache && estado.blocoRefinado && !estado.semBase) {
    cacheAssunto.guardar(chaveCache, consulta, estado);
  }
  return estado; // Devolve bloco refinado e travas para o orquestrador
}

// Base da fonte principal do assunto (pastas assuntos/): consulta a
// pasta certa e devolve material + instrucao de precisao. Sem base
// oficial, instrucao manda conceito geral sem afirmar detalhe exato
// (pacote/versao/comando/termo), nunca recusa seca nem invencao.
async function baseOficialPara(fonteOficial) {
  if (!fonteOficial) return { temBase: false, bloco: '', instrucao: '', base: null };
  const base = await prepararBaseFactual(fonteOficial.consulta, null,
    { fontePreferida: fonteOficial });
  const temBase = Boolean(base.blocoRefinado) && !base.semBase;
  return {
    temBase,
    base,
    bloco: temBase
      ? '\n\nMaterial da fonte principal do assunto (' + fonteOficial.assunto + '):\n' +
        envolverDadoExterno('material-fonte-oficial', base.blocoRefinado)
      : '',
    instrucao: assuntosMod.instrucaoPrecisao(fonteOficial, temBase)
  };
}
}

module.exports = { criarFluxoFactual };
