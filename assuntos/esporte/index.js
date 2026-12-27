// assuntos/esporte/index.js
// Pasta do assunto ESPORTE: fonte oficial/federacoes, com data do jogo.

const { normalizarSemCorte } = require('../../core/texto');
const { comTeto } = require('../../apis/fontes/auxiliares');

const PRECISAO = {
  conferir: ['data/hora do jogo como na fonte oficial, dita na resposta', 'placar/tabela/classificacao com rodada/data', 'nome exato de time/atleta/competicao/federacao'],
  naoAfirmarSemBase: ['placar sem data', 'resultado de jogo futuro', 'contratacao como fato sem anuncio oficial', 'recorde sem fonte da federacao'],
  cascata: ['federacoes/confederacoes oficiais (CBF, COB, FIFA)', 'gov.br (esporte)', 'busca factual geral', 'Wikipedia (reserva)']
};

const DOMINIOS_OFICIAIS = ['cbf.com.br', 'cob.org.br', 'fifa.com', 'gov.br', 'olympics.com'];
const RE_FORTE = /\b(esporte|futebol|brasileirao|copa do brasil|libertadores|placar|resultado do jogo|proximo jogo|olimpiadas|copa do mundo|selecao brasileira|cbf|formula 1|basquete|volei|ufc)\b/;

function detectar(texto, contexto = {}) {
  const junto = [texto, contexto.citada || '', contexto.assunto || ''].join('\n');
  const norm = normalizarSemCorte(junto);
  if (!RE_FORTE.test(norm)) return null;
  let consulta = String(texto || contexto.assunto || 'esporte').trim();
  consulta += ' CBF federacao oficial data jogo';
  return {
    assunto: 'esporte',
    consulta: consulta.slice(0, 200),
    termo: 'esporte',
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
    .map((d) => ({ ...d, fonteOficial: true, assunto: 'esporte' }));
}

module.exports = { PRECISAO, DOMINIOS_OFICIAIS, detectar, buscarPrincipal };
