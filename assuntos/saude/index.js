// assuntos/saude/index.js
// Pasta do assunto SAUDE: Ministerio da Saude, Anvisa, Fiocruz, PubMed/SciELO. Nunca dose sem bula/fonte; nao diagnostica.

const { normalizarSemCorte } = require('../../core/texto');
const { comTeto } = require('../../apis/fontes/auxiliares');

const PRECISAO = {
  conferir: ['sintoma/doenca/remedio exato como na fonte oficial', 'dose/posologia SO se literal na bula/fonte oficial, com faixa etaria/contexto', 'data/atualizacao da orientacao oficial'],
  naoAfirmarSemBase: ['dose/posologia sem bula', 'diagnostico', 'tratamento garantido', 'efeito de remedio sem fonte'],
  cascata: ['Ministerio da Saude / gov.br', 'Anvisa (bula)', 'Fiocruz', 'PubMed/SciELO', 'busca factual geral', 'Wikipedia (reserva)']
};

const DOMINIOS_OFICIAIS = ['gov.br', 'saude.gov.br', 'anvisa.gov.br', 'fiocruz.br', 'pubmed.ncbi.nlm.nih.gov', 'scielo.br', 'edu.br'];
const RE_FORTE = /\b(saude|doenca|sintoma|sintomas|remedio|medicamento|dose|posologia|bula|vacina|vacinacao|febre|gripe|dengue|covid|diabetes|hipertensao|pressao alta|colesterol|anvisa|fiocruz|ministerio da saude|sus|exame de sangue|tratamento|antibiotico)\b/;

function detectar(texto, contexto = {}) {
  const junto = [texto, contexto.citada || '', contexto.assunto || ''].join('\n');
  const norm = normalizarSemCorte(junto);
  if (!RE_FORTE.test(norm)) return null;
  let consulta = String(texto || contexto.assunto || 'saude').trim();
  consulta += ' Ministerio da Saude Anvisa Fiocruz';
  return {
    assunto: 'saude',
    consulta: consulta.slice(0, 200),
    termo: 'saude',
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
    .map((d) => ({ ...d, fonteOficial: true, assunto: 'saude' }));
}

module.exports = { PRECISAO, DOMINIOS_OFICIAIS, detectar, buscarPrincipal };
