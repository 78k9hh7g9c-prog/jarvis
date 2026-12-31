// assuntos/educacao/index.js
// Pasta EDUCACAO (aprovada por Lu em 2026-12-31): ENEM,
// vestibular, concurso, matricula e bolsa, com fontes oficiais
// (MEC/INEP, universidades, edital). Data/nota de corte/edital
// so como na fonte, com ano/edição carimbados.
const { normalizarSemCorte } = require('../../core/texto');
const { comTeto } = require('../../apis/fontes/auxiliares');

const TEMAS = [
  { titulo: 'ENEM e acesso ao ensino superior', subtitulos: ['inscricao, datas e resultado do ENEM', 'SISU, nota de corte e lista de espera', 'ProUni e FIES: bolsa e financiamento'] },
  { titulo: 'Vestibular e universidade', subtitulos: ['edital, inscricao e fases do vestibular', 'cursos, grade curricular e duracao', 'matricula, transferencia e diploma'] },
  { titulo: 'Concurso publico', subtitulos: ['edital, vagas, salario e requisitos', 'inscricao, taxa e isencao', 'prova, gabarito e resultado'] },
  { titulo: 'Educacao basica', subtitulos: ['matricula em escola publica e calendario letivo', 'ensino fundamental, medio e EJA', 'bolsa e auxilio estudantil'] },
  { titulo: 'Cursos e formacao', subtitulos: ['curso tecnico e profissionalizante', 'pos-graduacao, mestrado e doutorado', 'certificacao e reconhecimento do MEC'] }
];

const PRECISAO = {
  conferir: [
    'data, prazo e resultado SO como no edital/fonte oficial, com ano e edicao carimbados; prazo vencido nao vira vigente',
    'nota de corte, vaga e salario de concurso so literais na fonte, sem prometer aprovacao',
    'requisito de bolsa/financiamento (renda, nota, escola publica) como na regra oficial vigente'
  ],
  naoAfirmarSemBase: ['data de prova/resultado sem edital', 'nota de corte de cabeca', 'vaga/salario de concurso sem edital', 'garantia de bolsa ou aprovacao'],
  cascata: ['MEC/INEP (ENEM, SISU, ProUni, FIES)', 'universidade/banca do edital (edu.br)', 'gov.br (concurso e educacao basica)', 'busca factual geral', 'Wikipedia (reserva)']
};

const DOMINIOS_OFICIAIS = ['gov.br', 'inep.gov.br', 'mec.gov.br', 'edu.br'];
const RE = /\b(enem|sisu|prouni|fies|vestibular|nota de corte|concurso publico|concurso para|edital do concurso|edital de concurso|matricula|bolsa de estudos|bolsa estudantil|universidade|faculdade|ensino medio|ensino fundamental|escola municipal|escola publica|calendario letivo|pos[- ]graduacao|mestrado|doutorado|curso tecnico|eja|diploma|grade curricular)\b/;

function detectar(texto, contexto = {}) {
  const junto = [texto, contexto.citada || '', contexto.assunto || ''].join('\n');
  const norm = normalizarSemCorte(junto);
  if (!RE.test(norm)) return null;
  if (/\b(projeto de lei|tramitacao|lei \d+)\b/.test(norm)) return null;
  const consulta = (String(texto || contexto.assunto || 'educacao').trim() + ' MEC INEP edital oficial').slice(0, 200);
  return { assunto: 'educacao', consulta, termo: 'educacao', dominios: DOMINIOS_OFICIAIS.slice(), precisao: PRECISAO };
}

async function buscarPrincipal(info, deps = {}) {
  if (typeof deps.buscarNosDominios !== 'function') return [];
  const docs = await comTeto(deps.buscarNosDominios(info.consulta, info.dominios), deps.timeoutMs || 3000, []);
  return (docs || []).slice(0, 3).map((d) => ({ ...d, fonteOficial: true, assunto: 'educacao' }));
}

module.exports = { TEMAS, PRECISAO, DOMINIOS_OFICIAIS, detectar, buscarPrincipal };
