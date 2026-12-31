// assuntos/animais-veterinaria/index.js
// Pasta ANIMAIS E VETERINARIA (aprovada por Lu em 2026-12-31):
// pet, raca no cuidado, alimentacao, vacina e doenca animal.
// Classificacao de raca/grupo segue ecologia/; medicina humana
// segue medicina/. Sem diagnostico nem dose do animal.
const { normalizarSemCorte } = require('../../core/texto');
const { comTeto } = require('../../apis/fontes/auxiliares');

const TEMAS = [
  { titulo: 'Cuidado e manejo do pet', subtitulos: ['alimentacao, racao e peso ideal', 'banho, higiene, passeio e enriquecimento', 'filhote, idoso e gestacao animal'] },
  { titulo: 'Saude veterinaria', subtitulos: ['vacina, vermifugo e antipulgas', 'sintoma e doenca animal: quando procurar veterinario', 'castracao, cirurgia e recuperacao'] },
  { titulo: 'Comportamento animal', subtitulos: ['adestramento e socializacao', 'ansiedade de separacao e latido excessivo', 'convivencia entre especies em casa'] },
  { titulo: 'Racas e especies de estimacao', subtitulos: ['temperamento, energia e necessidade da raca', 'cao, gato, ave, roedor, peixe e reptil de estimacao', 'adocao responsavel e custo de manutencao'] },
  { titulo: 'Urgencia animal', subtitulos: ['envenenamento, engasgo e trauma', 'convulsao, falta de ar e sangramento', 'hospital veterinario 24h'] }
];

const PRECISAO = {
  conferir: [
    'sintoma/doenca do animal como possibilidade descrita na fonte, orientando veterinario; nunca diagnostico fechado do animal da pessoa',
    'dose de remedio/vermifugo/antipulgas SO literal na bula/fonte veterinaria por peso/especie, nunca de cabeca',
    'alimento toxico para a especie (chocolate, uva, cebola, xilitol) com alerta claro',
    'urgencia animal (envenenamento, convulsao, falta de ar, sangramento): orientar veterinario/hospital 24h imediato'
  ],
  naoAfirmarSemBase: ['diagnostico do animal', 'dose de remedio animal sem bula', 'tratamento caseiro garantido', 'vacina fora do calendario veterinario'],
  cascata: ['CFMV/CRMV (conselho veterinario)', 'universidade veterinaria (edu.br)', 'MAPA/gov.br (saude animal oficial)', 'busca factual geral', 'Wikipedia (reserva)']
};

const DOMINIOS_OFICIAIS = ['cfmv.gov.br', 'gov.br', 'edu.br'];
const RE_ANIMAL = /\b(cachorro|cachorra|gato|gata|pet|filhote|papagaio|calopsita|hamster|coelho|peixe de aquario|tartaruga|veterinario|veterinaria|racao|castracao|vermifugo|antipulgas|adestramento)\b/;
const RE_CUIDADO = /\b(cuidar|cuidado|alimentacao|vacina|vacinas|febre|doente|doenca|sintoma|comer|peso|banho|passeio|levo|levar|remedio|envenen|castra|adotar|adocao|temperamento)\b/;

function detectar(texto, contexto = {}) {
  const junto = [texto, contexto.citada || '', contexto.assunto || ''].join('\n');
  const norm = normalizarSemCorte(junto);
  if (!RE_ANIMAL.test(norm)) return null;
  // Classificacao de raca/grupo e ecologia/, nao cuidado.
  if (/\b(quais|qual|grupo|classificacao|molosso|molossos)\b[^?]*\b(raca|racas|grupo|molosso)\b/.test(norm) && !RE_CUIDADO.test(norm.replace(/raca|racas/g, ''))) return null;
  if (/\b(molosso|molossos)\b/.test(norm)) return null;
  if (!RE_CUIDADO.test(norm) && !/\b(veterinario|veterinaria|racao|castracao|vermifugo|antipulgas|adestramento|filhote)\b/.test(norm)) return null;
  const consulta = (String(texto || contexto.assunto || 'veterinaria').trim() + ' veterinario CFMV universidade').slice(0, 200);
  return { assunto: 'animais-veterinaria', consulta, termo: 'animais-veterinaria', dominios: DOMINIOS_OFICIAIS.slice(), precisao: PRECISAO };
}

async function buscarPrincipal(info, deps = {}) {
  if (typeof deps.buscarNosDominios !== 'function') return [];
  const docs = await comTeto(deps.buscarNosDominios(info.consulta, info.dominios), deps.timeoutMs || 3000, []);
  return (docs || []).slice(0, 3).map((d) => ({ ...d, fonteOficial: true, assunto: 'animais-veterinaria' }));
}

module.exports = { TEMAS, PRECISAO, DOMINIOS_OFICIAIS, detectar, buscarPrincipal };
