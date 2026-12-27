// assuntos/clima/index.js
// Pasta do assunto CLIMA/previsao do tempo: INMET, todo o Brasil por cidade. Sem cidade, pergunta; sem fonte, nao chuta tempo.

const { normalizarSemCorte } = require('../../core/texto');
const { comTeto } = require('../../apis/fontes/auxiliares');

const PRECISAO = {
  conferir: ['cidade/estado exatos do pedido; sem cidade, perguntar qual cidade antes de afirmar previsao', 'data/hora da previsao INMET e temperatura/chuva como na fonte', 'alerta meteorologico oficial com nivel e vigencia'],
  naoAfirmarSemBase: ['previsao sem cidade', 'temperatura/chuva sem fonte INMET', 'alerta sem vigencia', 'tempo de hoje de memoria'],
  cascata: ['INMET (inmet.gov.br)', 'gov.br', 'busca factual geral', 'Wikipedia (reserva, so conceito)']
};

const DOMINIOS_OFICIAIS = ['inmet.gov.br', 'gov.br'];
const RE_FORTE = /\b(clima|previsao do tempo|tempo hoje|tempo amanha|vai chover|chuva hoje|temperatura hoje|quantos graus|inmet|frente fria|onda de calor|alerta de chuva|umidade do ar)\b/;

function detectar(texto, contexto = {}) {
  const junto = [texto, contexto.citada || '', contexto.assunto || ''].join('\n');
  const norm = normalizarSemCorte(junto);
  if (!RE_FORTE.test(norm)) return null;
  let consulta = String(texto || contexto.assunto || 'clima').trim();
  consulta += ' INMET previsao do tempo';
  return {
    assunto: 'clima',
    consulta: consulta.slice(0, 200),
    termo: 'clima',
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
    .map((d) => ({ ...d, fonteOficial: true, assunto: 'clima' }));
}

module.exports = { PRECISAO, DOMINIOS_OFICIAIS, detectar, buscarPrincipal };
