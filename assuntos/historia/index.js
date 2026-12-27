// assuntos/historia/index.js
// Pasta do assunto HISTORIA: universidades, arquivos e museus. Data sem fonte nao afirma.

const { normalizarSemCorte } = require('../../core/texto');
const { comTeto } = require('../../apis/fontes/auxiliares');

const PRECISAO = {
  conferir: ['data/periodo exato como na fonte universitaria/arquivo/museu', 'nome de personagem/evento/documento como na fonte', 'fato documentado x interpretacao/debate historiografico'],
  naoAfirmarSemBase: ['data historica sem fonte', 'causa unica de evento complexo', 'citacao historica sem documento', 'numero de mortos sem fonte'],
  cascata: ['universidades (edu.br e federais)', 'arquivos/museus oficiais (gov.br)', 'busca factual geral', 'Wikipedia (reserva)']
};

const DOMINIOS_OFICIAIS = ['edu.br', 'usp.br', 'ufrj.br', 'unb.br', 'ufmg.br', 'gov.br', 'arquivonacional.gov.br'];
const RE_FORTE = /\b(historia|historico|historica|imperio|republica velha|ditadura|segunda guerra|primeira guerra|independencia do brasil|proclamacao|abolicao|escravidao|idade media|renascimento|revolucao|guerra fria|arquivo nacional)\b/;

function detectar(texto, contexto = {}) {
  const junto = [texto, contexto.citada || '', contexto.assunto || ''].join('\n');
  const norm = normalizarSemCorte(junto);
  if (!RE_FORTE.test(norm)) return null;
  let consulta = String(texto || contexto.assunto || 'historia').trim();
  consulta += ' universidade arquivo museu historia';
  return {
    assunto: 'historia',
    consulta: consulta.slice(0, 200),
    termo: 'historia',
    dominios: DOMINIOS_OFICIAIS.slice(),
    precisao: PRECISAO
  };
}

async function buscarPrincipal(info, deps = {}) {
  if (typeof deps.buscarNosDominios !== 'function') return [];
  const timeoutMs = deps.timeoutMs || 3000;
  const docs = await comTeto(
    deps.buscarNosDominios(info.consulta, info.dominios), timeoutMs, []);
  return (docs || []).slice(0, 3)
    .map((d) => ({ ...d, fonteOficial: true, assunto: 'historia' }));
}

module.exports = { PRECISAO, DOMINIOS_OFICIAIS, detectar, buscarPrincipal };
