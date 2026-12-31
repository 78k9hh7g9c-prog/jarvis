// assuntos/saude/index.js
// Pasta do assunto SAUDE PUBLICA/PREVENCAO: Ministerio da Saude,
// Anvisa, Fiocruz, SUS, vacina/campanha, prevencao e vigilancia.
// Doenca/tratamento/exame/especialidade e medicina/ (desde
// 2026-12-31, pedido de Lu); aqui nao duplica o clinico.

const { normalizarSemCorte } = require('../../core/texto');
const { comTeto } = require('../../apis/fontes/auxiliares');

const PRECISAO = {
  conferir: [
    'programa/campanha/calendario oficial exato como na fonte (Ministerio da Saude/SUS/Fiocruz), com data e publico-alvo',
    'orientacao de prevencao como na fonte oficial, sem transformar em tratamento individual',
    'data/atualizacao da orientacao oficial'
  ],
  naoAfirmarSemBase: [
    'data de campanha sem fonte oficial', 'publico-alvo de vacina sem calendario oficial',
    'diagnostico', 'dose/posologia sem bula', 'tratamento garantido'
  ],
  cascata: ['Ministerio da Saude / gov.br', 'Fiocruz', 'Anvisa (alerta/recolhimento)', 'SUS (programa oficial)', 'busca factual geral', 'Wikipedia (reserva)']
};

const DOMINIOS_OFICIAIS = ['gov.br', 'saude.gov.br', 'anvisa.gov.br', 'fiocruz.br', 'edu.br'];
// So saude publica/prevencao. Sinal clinico (sintoma, tratamento,
// dose, exame, especialidade) roteia antes pra medicina/.
const RE_FORTE = /\b(saude publica|prevencao|prevenir|vacina|vacinas|vacinacao|calendario de vacinacao|campanha|sus|ministerio da saude|fiocruz|vigilancia sanitaria|vigilancia epidemiologica|saneamento|surto|epidemia|pandemia|anvisa|saude)\b/;

function detectar(texto, contexto = {}) {
  const junto = [texto, contexto.citada || '', contexto.assunto || ''].join('\n');
  const norm = normalizarSemCorte(junto);
  if (!RE_FORTE.test(norm)) return null;
  let consulta = String(texto || contexto.assunto || 'saude').trim();
  consulta += ' Ministerio da Saude Fiocruz SUS';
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
