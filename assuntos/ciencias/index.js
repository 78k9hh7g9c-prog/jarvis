// assuntos/ciencias/index.js
// Pasta do assunto CIENCIAS (ciencia/fisica/quimica/biologia/
// astronomia/estudo cientifico): fonte principal oficial/
// confiavel, nao blog nem memoria. Universidades e institutos,
// periodicos (SciELO/PubMed quando e estudo), NASA/ESA quando e
// espaco. Nivel de evidencia manda: consenso != estudo unico !=
// hipotese; sem fonte, nao afirma descoberta nem numero.

const { normalizarSemCorte } = require('../../core/texto');
const { comTeto } = require('../../apis/fontes/auxiliares'); // Teto unico por fonte

const PRECISAO = {
  conferir: [
    'nivel de evidencia na fonte: consenso cientifico, estudo unico ou hipotese, dito como tal',
    'nome exato de teoria/lei/efeito/estudo e instituicao/autores como na fonte',
    'numero/medida com unidade e contexto do estudo, sem extrapolar',
    'espaco: missao/agencia (NASA/ESA) e data como na fonte oficial'
  ],
  naoAfirmarSemBase: [
    'descoberta/estudo novo', 'consenso onde ha so estudo unico ou hipotese',
    'numero/medida cientifica', 'data de missao/lancamento',
    'efeito em saude sem estudo na fonte'
  ],
  cascata: [
    'universidades e institutos de pesquisa (edu.br e federais)',
    'periodicos/bases de estudo (SciELO, PubMed)',
    'NASA/ESA (espaco/astronomia)',
    'busca factual geral',
    'Wikipedia (reserva)'
  ]
};

const DOMINIOS_OFICIAIS = [
  'edu.br', 'usp.br', 'unicamp.br', 'ufrj.br', 'unb.br',
  'ufmg.br', 'ufrgs.br', 'ufpr.br', 'ufba.br', 'ufpe.br',
  'scielo.br', 'pubmed.ncbi.nlm.nih.gov', 'nih.gov',
  'nasa.gov', 'esa.int', 'gov.br'
];

// Gatilhos de ciencia com sinal factual. Nao sequestra as pastas
// vizinhas: ecologia (animal/raca/bioma), direito (lei/PL) e
// tecnologia (pacote/API) roteiam antes/por sinal proprio; aqui
// entra fisica/quimica/biologia/astronomia/estudo/consenso.
const RE_FORTE = /\b(ciencia|ciencias|cientific\w*|fisica|quimica|biologia|astronomia|astrofisica|cosmologia|geologia|paleontologia|genetica|evolucao|relatividade|quantica|termodinamica|fotossintese|mitocondria|dna|rna|atomo|molecula|particula|telescopio|exoplaneta|buraco negro|via lactea|sistema solar|nasa|esa|scielo|pubmed|estudo cientifico|pesquisa cientifica|consenso cientifico|hipotese cientifica|metodo cientifico)\b/;
const RE_ESTUDO = /\b(estudo|pesquisa|artigo cientifico|descoberta)\b[^?]*\b(cientific\w*|universidade|instituto|periodico|publicad\w*|mostrou|revelou|comprovou)\b|\b(o que|qual|quais|como|por que|quando|onde)\b[^?]*\b(ciencia|fisica|quimica|biologia|astronomia|planeta|estrela|galaxia|universo|gravidade|evolucao|atomo|molecula|celula|virus|bacteria)\b/;

function detectar(texto, contexto = {}) {
  const junto = [texto, contexto.citada || '', contexto.assunto || ''].join('\n');
  const norm = normalizarSemCorte(junto);
  // Vizinhas mandam no sinal delas.
  if (/\b(molosso|raca|racas|bioma|ecossistema|biodiversidade)\b/.test(norm) &&
      !/\b(estudo|pesquisa|ciencia|cientific\w*|biologia|genetica|evolucao)\b/.test(norm)) return null;
  if (/\b(projeto de lei|plenario|tramitacao|pl \d+)\b/.test(norm)) return null;
  if (/\b(npm|pypi|pacote|biblioteca|api|framework|github)\b/.test(norm) &&
      !/\b(ciencia|cientific\w*|estudo|pesquisa)\b/.test(norm)) return null;
  if (!RE_FORTE.test(norm) && !RE_ESTUDO.test(norm)) return null;
  // Conceito estavel puro (fotossintese, buraco negro) ja e pista
  // conceito sem busca: a pasta entra quando ha sinal factual
  // (estudo/descoberta/consenso/numero/data/agencia), nao pra
  // factualizar explicacao comum e gastar busca a toa.
  const conceitoPuro = /\b(o que (e|sao|significa)|como funciona|explica|explicar|definicao|conceito de)\b/.test(norm);
  const sinalFactual = /\b(estudo|pesquisa|descoberta|descobriu|consenso|hipotese|nasa|esa|scielo|pubmed|novo|nova|recente|quando|quantos|quantas|maior|menor|distancia|idade|temperatura)\b|\d/.test(norm);
  if (conceitoPuro && !sinalFactual) return null;
  let consulta = String(texto || contexto.assunto || 'ciencias').trim();
  if (/\b(estudo|pesquisa|descoberta)\b/.test(norm)) {
    consulta += ' estudo cientifico universidade instituto periodico';
  } else if (/\b(nasa|esa|espaco|planeta|exoplaneta|telescopio|astronomia|galaxia|universo)\b/.test(norm)) {
    consulta += ' NASA ESA astronomia';
  }
  return {
    assunto: 'ciencias',
    consulta: consulta.slice(0, 200),
    termo: 'ciencias',
    dominios: DOMINIOS_OFICIAIS.slice(),
    precisao: PRECISAO
  };
}

// Nivel de evidencia lido do trecho da fonte, nunca chutado:
// consenso so com marcador de consenso/revisao; estudo unico e
// hipotese ditos como tal; sem marcador, sem confirmacao.
function detectarEvidencia(texto) {
  const t = normalizarSemCorte(texto);
  if (/consenso cientifico|consenso entre|revisao sistematica|meta-?analise|amplo consenso|comunidade cientifica (concorda|reconhece)/.test(t)) {
    return 'consenso/revisao';
  }
  if (/\bhipotese\b|teoria proposta|modelo proposto|ainda nao (comprovad|confirmad)/.test(t)) {
    return 'hipotese';
  }
  if (/\bestudo\b|\bpesquisa\b|artigo publicado|experimento|amostra de|participantes/.test(t)) {
    return 'estudo unico';
  }
  return 'sem confirmacao na fonte';
}

async function buscarPrincipal(info, deps = {}) {
  if (typeof deps.buscarNosDominios !== 'function') return [];
  const timeoutMs = deps.timeoutMs || 3000;
  const docs = await comTeto(
    deps.buscarNosDominios(info.consulta, info.dominios), timeoutMs, []);
  return (docs || []).slice(0, 3).map((d) => ({
    ...d,
    trecho: '[evidencia na fonte: ' + detectarEvidencia(
      (d.titulo || '') + ' ' + (d.trecho || '')) + '] ' + (d.trecho || ''),
    fonteOficial: true,
    assunto: 'ciencias'
  }));
}

module.exports = { PRECISAO, DOMINIOS_OFICIAIS, detectar, buscarPrincipal, detectarEvidencia };
