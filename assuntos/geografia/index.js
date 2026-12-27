// assuntos/geografia/index.js
// Pasta do assunto GEOGRAFIA: IBGE primeiro, Wikipedia reserva.

const { normalizarSemCorte } = require('../../core/texto');
const { comTeto } = require('../../apis/fontes/auxiliares');

const PRECISAO = {
  conferir: ['nome exato de lugar/municipio/estado/regiao como no IBGE', 'populacao/area com ano do dado IBGE', 'capital/fronteira/limite como na fonte'],
  naoAfirmarSemBase: ['populacao sem ano', 'area/distancia sem fonte', 'capital sem confirmar', 'ranking de tamanho sem dado'],
  cascata: ['IBGE', 'gov.br', 'universidades (edu.br)', 'busca factual geral', 'Wikipedia (reserva)']
};

const DOMINIOS_OFICIAIS = ['ibge.gov.br', 'gov.br', 'edu.br'];
const RE_FORTE = /\b(geografia|capital d[eo]|municipio|populacao d[eo]|quantos habitantes|maior estado|menor estado|maior cidade|fronteira|ibge|latitude|longitude|fuso horario)\b/;

function detectar(texto, contexto = {}) {
  const junto = [texto, contexto.citada || '', contexto.assunto || ''].join('\n');
  const norm = normalizarSemCorte(junto);
  if (!RE_FORTE.test(norm)) return null;
  let consulta = String(texto || contexto.assunto || 'geografia').trim();
  consulta += ' IBGE';
  return {
    assunto: 'geografia',
    consulta: consulta.slice(0, 200),
    termo: 'geografia',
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
    .map((d) => ({ ...d, fonteOficial: true, assunto: 'geografia' }));
}

module.exports = { PRECISAO, DOMINIOS_OFICIAIS, detectar, buscarPrincipal };
