// assuntos/psicologia/index.js
// Pasta PSICOLOGIA (aprovada por Lu em 2026-12-31, caprichada):
// psicologia, psiquiatria, psicanalise e terapias, com fontes
// proprias (CFP/CRP, ABP, PubMed, SciELO, universidades).
// Travas: transtorno sem diagnostico da pessoa, sem prescricao/
// dose psiquiatrica, crise/autolesao orienta CVV 188 e urgencia.
const { normalizarSemCorte } = require('../../core/texto');
const { comTeto } = require('../../apis/fontes/auxiliares');

const TEMAS = [
  { titulo: 'Psicologia clinica e psicoterapia', subtitulos: ['o que faz o psicologo e como e a sessao', 'avaliacao psicologica e testagem', 'sigilo, etica e CRP'] },
  { titulo: 'Psiquiatria', subtitulos: ['o que faz o psiquiatra e quando procurar', 'medicacao psiquiatrica: classes e efeitos, sem prescricao/dose', 'psicologo x psiquiatra x neurologista'] },
  { titulo: 'Psicanalise', subtitulos: ['inconsciente, associacao livre e transferencia', 'Freud, Lacan, Klein e Winnicott', 'como funciona a sessao de psicanalise'] },
  { titulo: 'Abordagens de terapia', subtitulos: ['terapia cognitivo-comportamental (TCC)', 'terapia humanista e Gestalt', 'terapia sistemica familiar e de casal', 'terapia comportamental e analise do comportamento'] },
  { titulo: 'Neuropsicologia', subtitulos: ['avaliacao neuropsicologica: memoria, atencao e funcoes executivas', 'TDAH, autismo e aprendizagem na avaliacao', 'reabilitacao cognitiva'] },
  { titulo: 'Psicologia infantil e do desenvolvimento', subtitulos: ['terapia com crianca e ludoterapia', 'desenvolvimento infantil e adolescencia', 'orientacao a pais e escola'] },
  { titulo: 'Psicologia organizacional e do trabalho', subtitulos: ['recrutamento, selecao e avaliacao no trabalho', 'saude mental no trabalho e burnout', 'clima, lideranca e equipes'] },
  { titulo: 'Transtornos e saude mental', subtitulos: ['ansiedade, depressao, panico e fobias (sem diagnostico)', 'transtorno bipolar, esquizofrenia e TOC', 'luto, trauma, estresse e sono'] },
  { titulo: 'Crise e urgencia em saude mental', subtitulos: ['autolesao e pensamento suicida: CVV 188', 'surto, risco imediato: SAMU 192 e pronto-socorro', 'CAPS e rede publica de saude mental'] }
];

const PRECISAO = {
  conferir: [
    'transtorno/sintoma como descricao geral da fonte, nunca diagnostico da pessoa; criterio diagnostico so como na fonte (DSM/CID citado como referencia, nao aplicado a pessoa)',
    'medicacao psiquiatrica: classe/efeito como na fonte, sem prescricao, sem dose, sem mandar comecar/parar remedio',
    'abordagem de terapia (TCC, humanista, sistemica, psicanalise) descrita sem prometer cura nem dizer qual e a melhor para a pessoa',
    'crise, autolesao ou pensamento suicida: acolher sem julgar, orientar CVV 188 (24h, gratuito e sigiloso); risco imediato, SAMU 192 ou pronto-socorro, e procurar pessoa de confianca agora',
    'profissional: psicologo registrado no CRP, psiquiatra medico; terapia nao substitui urgencia'
  ],
  naoAfirmarSemBase: ['diagnostico da pessoa', 'prescricao ou dose de remedio psiquiatrico', 'cura garantida de terapia', 'interpretacao definitiva de teste psicologico da pessoa', 'rotulo de transtorno por relato solto'],
  cascata: ['CFP/CRP (conselho de psicologia)', 'ABP (psiquiatria) e sociedades da abordagem', 'PubMed/SciELO (estudo)', 'universidade (edu.br)', 'Ministerio da Saude/CAPS/CVV', 'busca factual geral', 'Wikipedia (reserva)']
};

const DOMINIOS_OFICIAIS = ['cfp.org.br', 'abp.org.br', 'pubmed.ncbi.nlm.nih.gov', 'scielo.br', 'saude.gov.br', 'cvv.org.br', 'gov.br', 'edu.br'];
const RE = /\b(psicologia|psicologo|psicologa|psicoterapia|terapia|terapeuta|psiquiatria|psiquiatra|psicanalise|psicanalista|cognitivo[- ]comportamental|tcc|humanista|gestalt|sistemica familiar|neuropsicologia|neuropsicologica|ludoterapia|organizacional|transtorno de ansiedade|ansiedade generalizada|depressao|panico|fobia|bipolar|esquizofrenia|toc|burnout|luto|trauma emocional|saude mental|autolesao|me machucar|suicid\w*|caps|cvv|inconsciente|freud|lacan)\b/;

function detectar(texto, contexto = {}) {
  const junto = [texto, contexto.citada || '', contexto.assunto || ''].join('\n');
  const norm = normalizarSemCorte(junto);
  if (!RE.test(norm)) return null;
  // Animal nao e psicologia humana desta pasta.
  if (/\b(cachorro|gato|pet|veterinario)\b/.test(norm) && !/\b(pessoa|humano|crianca|adulto)\b/.test(norm)) return null;
  const consulta = (String(texto || contexto.assunto || 'psicologia').trim() + ' CFP ABP PubMed SciELO').slice(0, 200);
  return { assunto: 'psicologia', consulta, termo: 'psicologia', dominios: DOMINIOS_OFICIAIS.slice(), precisao: PRECISAO };
}

async function buscarPrincipal(info, deps = {}) {
  if (typeof deps.buscarNosDominios !== 'function') return [];
  const docs = await comTeto(deps.buscarNosDominios(info.consulta, info.dominios), deps.timeoutMs || 3000, []);
  return (docs || []).slice(0, 3).map((d) => ({ ...d, fonteOficial: true, assunto: 'psicologia' }));
}

module.exports = { TEMAS, PRECISAO, DOMINIOS_OFICIAIS, detectar, buscarPrincipal };
