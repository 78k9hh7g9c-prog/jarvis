// assuntos/index.js
// Pastas de assuntos: cada assunto com fonte confiavel mora na sua
// pasta, definindo fonte principal, cascata, termos exatos a
// conferir e o que nao afirmar sem base. Precisao vem de consultar
// nos locais certos do assunto, nao de memoria nem de blog aleatorio.
//
// Todo assunto mora aqui dentro:
// - tecnologia/, conscienciologia/, ecologia/, direito/, ciencias/, medicina/ (clinico), saude/ (publica/prevencao), clima/, esporte/, geografia/, historia/, noticias/ (fonte oficial primeiro)
// - entretenimento/ (obra: TVMaze/AniList/TMDB, cascata propria)
// - financeiro/ (cotacao: brapi/Twelve/CoinGecko/BCB/AwesomeAPI)
// - gerais/ (fontes gerais, ultimo degrau)
// Este registro so roteia os assuntos de fonte oficial abaixo; obra
// e financeiro tem fluxo proprio e nao sao detectados aqui.

const tecnologia = require('./tecnologia');
const conscienciologia = require('./conscienciologia');
const ecologia = require('./ecologia');
const direito = require('./direito');
const ciencias = require('./ciencias');
const medicina = require('./medicina');
const saude = require('./saude');
const clima = require('./clima');
const esporte = require('./esporte');
const geografia = require('./geografia');
const historia = require('./historia');
const noticias = require('./noticias');
const educacao = require('./educacao');
const animaisVeterinaria = require('./animais-veterinaria');
const psicologia = require('./psicologia');
const servicosPublicos = require('./servicos-publicos');
const culinaria = require('./culinaria');
const idiomas = require('./idiomas');
const religiaoFilosofia = require('./religiao-filosofia');
const gerais = require('./gerais');

// Ordem de roteamento: assunto nomeado especifico primeiro.
// gerais/ e o ultimo degrau: assunto sem pasta, ou pasta propria
// que nao achou base, cai nas fontes gerais.
// Psicologia antes de medicina (psiquiatria/transtorno), animais
// antes de ecologia/medicina (pet doente), educacao/servicos
// antes de direito (edital/beneficio); lei/tramitacao segue direito
// pelas guardas internas. Culinaria por ultimo, antes de noticias.
const PASTAS = [conscienciologia, tecnologia, psicologia, animaisVeterinaria, educacao, idiomas, servicosPublicos, direito, medicina, saude, clima, esporte, geografia, historia, religiaoFilosofia, ciencias, ecologia, culinaria, noticias];
const NOME_PASTA = new Map([
  [conscienciologia, 'conscienciologia'],
  [tecnologia, 'tecnologia'],
  [ecologia, 'ecologia'],
  [direito, 'direito'],
  [ciencias, 'ciencias'],
  [medicina, 'medicina'],
  [saude, 'saude'],
  [clima, 'clima'],
  [esporte, 'esporte'],
  [geografia, 'geografia'],
  [historia, 'historia'],
  [noticias, 'noticias'],
  [educacao, 'educacao'],
  [animaisVeterinaria, 'animais-veterinaria'],
  [psicologia, 'psicologia'],
  [servicosPublicos, 'servicos-publicos'],
  [culinaria, 'culinaria'],
  [idiomas, 'idiomas'],
  [religiaoFilosofia, 'religiao-filosofia']
]);
const PASTA_GERAIS = gerais;

const ASSUNTOS_COM_DONO_PROPRIO = [
  { assunto: 'entretenimento', onde: 'assuntos/entretenimento/' },
  { assunto: 'financeiro', onde: 'assuntos/financeiro/' }
];

// Detecta a pasta do assunto pontuando a mensagem ATUAL primeiro.
// Citada/fio/assunto ativo so entram quando o quadro autoriza
// (continuacao/citada-alvo/meta-citada); sem quadro, mantem o
// comportamento antigo de continuacao pela citada. A citada antiga
// so identifica o assunto; ela nunca e a fonte da verdade.
function detectarAssunto(texto, contexto = {}) {
  for (const pasta of PASTAS) {
    const info = pasta.detectar(texto, {});
    if (info) return info;
  }
  const quadro = contexto.quadro || null;
  const contextoAutorizado = !quadro || quadro.contextoAutorizado ||
    Boolean(contexto.fotoAtual);
  if (!contextoAutorizado) return null;
  if (!contexto.citada && !contexto.assunto && !contexto.fotoAtual) return null;
  for (const pasta of PASTAS) {
    const info = pasta.detectar(texto, contexto);
    if (info) return info;
  }
  return null;
}

// Fonte principal da pasta (cascata interna dela). [] = sem base
// oficial; quem chama desce pro ultimo degrau (gerais/).
async function buscarFontePrincipal(info, deps = {}) {
  if (!info || !info.assunto) return [];
  const pasta = PASTAS.find((p) => p.detectar &&
    info.assunto === NOME_PASTA.get(p));
  if (!pasta) return [];
  try {
    return await pasta.buscarPrincipal(info, deps);
  } catch {
    return [];
  }
}

// Ultimo degrau da cascata: fontes gerais (Tavily/DDG/Wikipedia).
async function buscarFontesGerais(consulta, deps = {}) {
  try {
    return await gerais.buscarPrincipal({ assunto: 'gerais', consulta }, deps);
  } catch {
    return [];
  }
}

// Instrucao de precisao da pasta, pro prompt: conferir os termos
// exatos na base oficial, corrigir citada antiga desatualizada e
// nao afirmar o que a pasta lista sem base.
function instrucaoPrecisao(info, temBase) {
  if (!info) return '';
  const p = info.precisao || {};
  const conferir = (p.conferir || []).join('; ');
  const naoAfirmar = (p.naoAfirmarSemBase || []).join(', ');
  if (temBase) {
    return '\n[Fonte oficial - ' + info.assunto + ']: o material acima veio da fonte ' +
      'principal do assunto. Confira nele: ' + conferir + '. ' +
      'A explicacao antiga citada so diz o assunto e pode estar desatualizada: ' +
      'se o material corrigir nome/pacote/termo dela, use o do material e avise a correcao. ' +
      'Nao afirme sem estar no material: ' + naoAfirmar + '.';
  }
  return '\n[Fonte oficial - ' + info.assunto + ']: nao confirmei na fonte principal agora. ' +
    'Explique so o conceito geral e diga que nao confirmou o detalhe; ' +
    'nao afirme de cabeca: ' + naoAfirmar + '.';
}

module.exports = {
  PASTAS, PASTA_GERAIS, ASSUNTOS_COM_DONO_PROPRIO,
  detectarAssunto, buscarFontePrincipal, buscarFontesGerais,
  instrucaoPrecisao, tecnologia, conscienciologia, ecologia, direito, ciencias, medicina, saude, clima, esporte, geografia, historia, noticias, educacao, animaisVeterinaria, psicologia, servicosPublicos, culinaria, idiomas, religiaoFilosofia, gerais
};
