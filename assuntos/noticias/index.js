// assuntos/noticias/index.js
// Pasta do assunto NOTICIAS/atualidades: Agencia Brasil, IBGE, Banco Central, gov.br. Data carimbada sempre.

const { normalizarSemCorte } = require('../../core/texto');
const { comTeto } = require('../../apis/fontes/auxiliares');

const PRECISAO = {
  conferir: ['data da noticia/fato como na fonte, dita na resposta', 'quem/o que/onde exatos, sem extrapolar manchete', 'numero oficial (IBGE/BCB) com periodo de referencia'],
  naoAfirmarSemBase: ['noticia sem data', 'fato atual sem fonte', 'numero sem periodo', 'rumor como fato'],
  cascata: ['Agencia Brasil (EBC)', 'IBGE / Banco Central (dado oficial)', 'gov.br', 'busca factual geral', 'Wikipedia (reserva)']
};

const DOMINIOS_OFICIAIS = ['agenciabrasil.ebc.com.br', 'ebc.com.br', 'ibge.gov.br', 'bcb.gov.br', 'gov.br'];
const RE_FORTE = /\b(noticia|noticias|ultimas noticias|manchete|atualidades|aconteceu hoje|o que aconteceu|ultima hora|jornal de hoje)\b/;

function detectar(texto, contexto = {}) {
  const junto = [texto, contexto.citada || '', contexto.assunto || ''].join('\n');
  const norm = normalizarSemCorte(junto);
  if (!RE_FORTE.test(norm)) return null;
  let consulta = String(texto || contexto.assunto || 'noticias').trim();
  consulta += ' Agencia Brasil noticia data';
  return {
    assunto: 'noticias',
    consulta: consulta.slice(0, 200),
    termo: 'noticias',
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
    .map((d) => ({ ...d, fonteOficial: true, assunto: 'noticias' }));
}

module.exports = { PRECISAO, DOMINIOS_OFICIAIS, detectar, buscarPrincipal };
