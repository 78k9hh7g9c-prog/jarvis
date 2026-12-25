// assuntos/conscienciologia/index.js
// Pasta do assunto CONSCIENCIOLOGIA/PROJECIOLOGIA: fonte principal
// sao os sites oficiais do assunto, nao busca generica nem blog.
// Cascata: site oficial primeiro (busca restrita aos dominios),
// depois busca factual geral e Wikipedia (quem chama segue).

// Precisao do assunto: termos/nomes exatos a conferir na fonte
// oficial e o que nao afirmar sem base dela.
const PRECISAO = {
  conferir: [
    'termo exato (conscienciologia, projeciologia, conscin, consciex)',
    'nome exato de tecnica, curso, livro ou instituicao',
    'definicao como aparece no site oficial'
  ],
  naoAfirmarSemBase: [
    'nome de tecnica/curso/livro', 'data de evento/curso',
    'definicao atribuida a instituicao'
  ],
  cascata: [
    'sites oficiais (conscienciologia.org.br, iipc.org)',
    'busca factual geral',
    'Wikipedia'
  ]
};

const DOMINIOS_OFICIAIS = ['conscienciologia.org.br', 'iipc.org'];

const RE_ASSUNTO = /\b(conscienciologia|projeciologia|conscin|consciex|consciencial|iipc|projecao consciente|experiencia fora do corpo|parapsiquismo|holossoma|psicossoma|mentalsoma|bioenergia|tenepes|cosmoetica)\b/;

function normalizar(t) {
  return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function detectar(texto, contexto = {}) {
  const junto = [texto, contexto.citada || '', contexto.assunto || ''].join('\n');
  if (!RE_ASSUNTO.test(normalizar(junto))) return null;
  const consulta = String(texto || contexto.assunto || 'conscienciologia')
    .trim().slice(0, 160);
  return {
    assunto: 'conscienciologia',
    consulta,
    termo: 'conscienciologia',
    dominios: DOMINIOS_OFICIAIS.slice(),
    precisao: PRECISAO
  };
}

// Fonte principal: busca restrita aos sites oficiais (deps injetado
// pela camada de busca). Sem base oficial, [] e a cascata geral segue.
async function buscarPrincipal(info, deps = {}) {
  if (typeof deps.buscarNosDominios !== 'function') return [];
  const timeoutMs = deps.timeoutMs || 3000;
  const docs = await Promise.race([
    Promise.resolve(deps.buscarNosDominios(info.consulta, info.dominios)).catch(() => []),
    new Promise((r) => setTimeout(() => r([]), timeoutMs))
  ]);
  return (docs || []).slice(0, 3)
    .map((d) => ({ ...d, fonteOficial: true, assunto: 'conscienciologia' }));
}

module.exports = { PRECISAO, DOMINIOS_OFICIAIS, detectar, buscarPrincipal };
