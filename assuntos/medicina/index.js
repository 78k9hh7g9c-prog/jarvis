// assuntos/medicina/index.js
// Pasta do assunto MEDICINA (pedido de Lu em 2026-12-29, para
// 2026-12-31): doenca, sintoma, tratamento, exame, medicamento e
// especialidade medica, com fontes medicas proprias (PubMed,
// SciELO, sociedades medicas brasileiras, Anvisa/bula,
// Ministerio da Saude). Separada de saude/, que fica com saude
// publica e prevencao (vacina, campanha, SUS, prevencao).
// Travas: nunca dose sem bula/fonte, sem diagnostico da pessoa,
// urgencia orienta procurar atendimento.

const { normalizarSemCorte } = require('../../core/texto');
const { comTeto } = require('../../apis/fontes/auxiliares');

const PRECISAO = {
  conferir: [
    'doenca/sintoma/exame/especialidade exatos como na fonte medica, sem transformar possibilidade em diagnostico da pessoa',
    'dose/posologia SO se literal na bula/fonte oficial (Anvisa), com faixa etaria e contexto; dose nunca de cabeca nem recomendada para a pessoa',
    'tratamento como opcoes descritas na fonte, com efeito adverso/contra-indicacao quando a fonte trouxer, sem garantir cura nem resultado',
    'exame: o que ele mede e faixa de referencia so como na fonte, sem interpretar definitivamente o exame da pessoa',
    'urgencia/emergencia (dor no peito, falta de ar, desmaio, sangramento, sinal de AVC, febre alta persistente): orientar procurar atendimento imediato (SAMU 192 ou pronto-socorro), sem esperar a conversa',
    'data/atualizacao da diretriz ou orientacao medica citada'
  ],
  naoAfirmarSemBase: [
    'dose/posologia sem bula', 'diagnostico da pessoa',
    'prescricao ou recomendacao individual de remedio',
    'tratamento garantido ou cura', 'prognostico individual',
    'interpretacao definitiva de exame da pessoa',
    'efeito de remedio sem fonte'
  ],
  cascata: [
    'PubMed (estudo/diretriz medica)',
    'SciELO (periodico medico brasileiro)',
    'sociedades medicas brasileiras da especialidade',
    'Anvisa (bula do medicamento)',
    'Ministerio da Saude (protocolo/orientacao oficial)',
    'busca factual geral',
    'Wikipedia (reserva)'
  ]
};

// Sociedades: cardiol.br (SBC), diabetes.org.br (SBD),
// febrasgo.org.br (ginecologia/obstetricia), cfm.org.br (CFM),
// amb.org.br (AMB). edu.br cobre hospital universitario/faculdade
// de medicina; gov.br cobre Ministerio da Saude e protocolos.
const DOMINIOS_OFICIAIS = [
  'pubmed.ncbi.nlm.nih.gov', 'scielo.br',
  'cardiol.br', 'diabetes.org.br', 'febrasgo.org.br',
  'cfm.org.br', 'amb.org.br',
  'anvisa.gov.br', 'saude.gov.br', 'gov.br', 'edu.br'
];

// Sinal clinico: doenca/sintoma/tratamento/exame/especialidade/
// medicamento. Saude publica/prevencao sem sinal clinico nao e
// daqui (vai pra saude/); animal/veterinario tambem nao.
const RE_CLINICO = /\b(medicina|medico|medica|doenca|sintoma|sintomas|diagnostico|tratamento|tratar|cirurgia|operacao|internacao|uti|pronto[- ]socorro|samu|emergencia medica|urgencia medica|remedio|medicamento|dose|posologia|bula|antibiotico|anti[- ]inflamatorio|analgesico|antitermico|efeito colateral|efeito adverso|contra[- ]?indicacao|prescricao|receita medica|exame|exames|hemograma|glicemia|hemoglobina glicada|colesterol|triglicerides|pressao arterial|pressao alta|hipertensao|diabetes|asma|bronquite|pneumonia|gripe|resfriado|covid|dengue|zika|chikungunya|febre|tosse|falta de ar|dor no peito|dor de cabeca|enxaqueca|infarto|avc|derrame|cancer|tumor|alergia|rinite|sinusite|gastrite|refluxo|anemia|tireoide|hipotireoidismo|hipertireoidismo|depressao|ansiedade|infeccao|inflamacao|fratura|entorse|gravidez|gestacao|parto|menopausa|prostata|rim|figado|coracao|pulmao|cardiologista|cardiologia|pediatra|pediatria|ginecologista|ginecologia|obstetra|neurologista|neurologia|psiquiatra|psiquiatria|dermatologista|dermatologia|oftalmologista|ortopedista|ortopedia|endocrinologista|endocrinologia|nefrologista|nefrologia|pneumologista|gastroenterologista|urologista|reumatologista|hematologista|oncologista|infectologista|clinico geral|especialista|especialidade medica)\b/;
const RE_SAUDE_PUBLICA = /\b(campanha|vacinacao|vacina|vacinas|calendario de vacinacao|prevencao|prevenir|sus|saude publica|ministerio da saude|vigilancia (sanitaria|epidemiologica)|saneamento|surto|epidemia|pandemia)\b/;
const RE_CLINICO_FORTE = /\b(sintoma|sintomas|tratamento|dose|posologia|bula|remedio|medicamento|exame|diagnostico|dor|febre|falta de ar|especialista|cardiologista|pediatra|ginecologista|neurologista|psiquiatra|dermatologista|oftalmologista|ortopedista|endocrinologista|nefrologista|pneumologista|urologista|oncologista|infectologista|cirurgia|pronto[- ]socorro|samu)\b/;
const RE_ANIMAL = /\b(veterinario|veterinaria|cachorro|cachorra|gato|gata|pet|animal|animais|cao|caes)\b/;

function detectar(texto, contexto = {}) {
  const junto = [texto, contexto.citada || '', contexto.assunto || ''].join('\n');
  const norm = normalizarSemCorte(junto);
  if (!RE_CLINICO.test(norm)) return null;
  // Animal/veterinario nao e medicina humana desta pasta.
  if (RE_ANIMAL.test(norm) &&
      !/\b(humano|humana|pessoa|crianca|bebe|adulto|idoso|gestante)\b/.test(norm)) return null;
  // Saude publica/prevencao manda quando nao ha sinal clinico
  // forte: campanha de vacinacao contra gripe e saude/, nao
  // medicina; sintomas/tratamento da gripe e medicina.
  if (RE_SAUDE_PUBLICA.test(norm) && !RE_CLINICO_FORTE.test(norm)) return null;
  let consulta = String(texto || contexto.assunto || 'medicina').trim();
  consulta += /\b(dose|posologia|bula|remedio|medicamento)\b/.test(norm)
    ? ' bula Anvisa posologia'
    : ' PubMed SciELO sociedade medica Ministerio da Saude';
  return {
    assunto: 'medicina',
    consulta: consulta.slice(0, 200),
    termo: 'medicina',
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
    .map((d) => ({ ...d, fonteOficial: true, assunto: 'medicina' }));
}

module.exports = { PRECISAO, DOMINIOS_OFICIAIS, detectar, buscarPrincipal };
