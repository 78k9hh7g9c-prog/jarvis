// assuntos/ecologia/index.js
// Pasta do assunto ECOLOGIA/MEIO AMBIENTE/ANIMAIS/RACAS: fonte
// principal oficial/confiavel do assunto, nao busca generica nem
// blog. Racas: CBKC/FCI (grupo/classificacao oficial). Meio
// ambiente/fauna/flora: orgaos ambientais (ICMBio/IBAMA/MMA) e
// universidades. Wikipedia e reserva (cascata geral de quem chama).
// Print 20:46: chow chow (spitz) entrou como molosso sem fonte.

const { normalizarSemCorte, ehPerguntaClassificacao,
  reformularConsultaClassificacao } = require('../../core/texto');
const { comTeto } = require('../../apis/fontes/auxiliares'); // Teto unico por fonte

const PRECISAO = {
  conferir: [
    'nome exato da especie/raca e grupo/classificacao oficial (CBKC/FCI)',
    'cada item de lista de racas/especies literalmente na fonte; item sem suporte corta',
    'nome cientifico, habitat, bioma e status de conservacao como na fonte',
    'orgao/programa ambiental exato (ICMBio, IBAMA, MMA)'
  ],
  naoAfirmarSemBase: [
    'raca/especie em grupo ou lista', 'status de extincao/conservacao',
    'nome cientifico', 'numero de populacao', 'lei ambiental vigente'
  ],
  cascata: [
    'CBKC/FCI (racas e grupos oficiais)',
    'orgaos ambientais (ICMBio/IBAMA/MMA, gov.br)',
    'universidades (edu.br e federais)',
    'busca factual geral',
    'Wikipedia (reserva)'
  ]
};

const DOMINIOS_OFICIAIS = [
  'cbkc.org', 'fci.be',
  'icmbio.gov.br', 'ibama.gov.br', 'gov.br',
  'edu.br', 'usp.br', 'unicamp.br', 'ufrj.br', 'unb.br',
  'ufmg.br', 'ufrgs.br', 'ufpr.br', 'ufba.br', 'ufpe.br'
];

// Sinais fortes do assunto. Conversa comum nao sequestra: "meu
// cachorro fugiu", "que animal bonito" e "gosto de natureza" nao
// entram; entra pergunta factual de ecologia/animal/raca/grupo.
const RE_FORTE = /\b(ecologia|ecossistema|biodiversidade|bioma|biomas|molosso|molossos|spitz|mastim|habitat|fauna|flora|especie|especies|extincao|ameacada de extincao|meio ambiente|mata atlantica|caatinga|pantanal|cerrado|amazonia|cbkc|fci|icmbio|ibama)\b/;
const RE_RACA_GRUPO = /\b(racas?|grupo|classificacao)\b[^?]*\b(cao|caes|cachorro|cachorros|animal|animais|molosso|spitz|pastor|retriever|terrier|galgo)\b|\b(cao|caes|cachorro|animal)\b[^?]*\b(racas?|grupo|classificacao)\b/;
const RE_ANIMAL_FACTUAL = /\b(o que (e|sao)|quais|qual|como|onde|quando|por que|explica|historia|origem)\b[^?]*\b(animal|animais|cao|caes|cachorro|gato|especie|raca|natureza|floresta|rio|oceano|clima|poluicao|reciclagem|desmatamento|queimada)\b|\b(animal|animais|especie|raca)\b[^?]*\b(grupo|familia|classificacao|habitat|extincao|origem)\b/;

function detectar(texto, contexto = {}) {
  const junto = [texto, contexto.citada || '', contexto.assunto || ''].join('\n');
  const norm = normalizarSemCorte(junto);
  if (!RE_FORTE.test(norm) && !RE_RACA_GRUPO.test(norm) &&
      !RE_ANIMAL_FACTUAL.test(norm) &&
      !ehPerguntaClassificacao(texto)) return null;
  // Classificacao generica sem sinal de ecologia/animal nao e desta
  // pasta (ex.: "tipos de vinho" segue nas gerais).
  if (!RE_FORTE.test(norm) && !RE_RACA_GRUPO.test(norm) &&
      !RE_ANIMAL_FACTUAL.test(norm)) return null;
  const bruto = String(texto || contexto.assunto || 'ecologia').trim();
  const consulta = (ehPerguntaClassificacao(bruto)
    ? reformularConsultaClassificacao(bruto) : bruto).slice(0, 180);
  return {
    assunto: 'ecologia',
    consulta,
    termo: 'ecologia',
    dominios: DOMINIOS_OFICIAIS.slice(),
    precisao: PRECISAO
  };
}

// Fonte principal: busca restrita aos dominios oficiais/confiaveis
// (deps injetado pela camada de busca). Sem base aqui, [] e a
// cascata geral segue (Wikipedia reserva), sem inventar item.
async function buscarPrincipal(info, deps = {}) {
  if (typeof deps.buscarNosDominios !== 'function') return [];
  const timeoutMs = deps.timeoutMs || 3000;
  const docs = await comTeto(
    deps.buscarNosDominios(info.consulta, info.dominios), timeoutMs, []);
  return (docs || []).slice(0, 3)
    .map((d) => ({ ...d, fonteOficial: true, assunto: 'ecologia' }));
}

module.exports = { PRECISAO, DOMINIOS_OFICIAIS, detectar, buscarPrincipal };
