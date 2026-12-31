// assuntos/culinaria/index.js
// Pasta CULINARIA (aprovada por Lu em 2026-12-31): receita,
// medida, substituicao e tecnica de cozinha. Seguranca alimentar
// (temperatura, validade, alergeno) com trava; dieta/doenca
// segue medicina/.
const { normalizarSemCorte } = require('../../core/texto');
const { comTeto } = require('../../apis/fontes/auxiliares');

const TEMAS = [
  { titulo: 'Receitas', subtitulos: ['bolo, pao, massa e sobremesa', 'carne, frango, peixe e vegetariano', 'receita rapida, economica e para festa'] },
  { titulo: 'Medidas e conversoes', subtitulos: ['xicara, colher, grama e ml', 'temperatura de forno e ponto de cozimento', 'dobrar ou reduzir receita'] },
  { titulo: 'Substituicoes e adaptacoes', subtitulos: ['trocar ingrediente que faltou', 'sem gluten, sem lactose e vegano', 'alergia alimentar: cuidado com traco e rotulo'] },
  { titulo: 'Tecnicas de cozinha', subtitulos: ['fritar, assar, grelhar e cozinhar no vapor', 'tempero, marinada e molho', 'ponto da carne e do ovo'] },
  { titulo: 'Seguranca e conservacao', subtitulos: ['validade, geladeira e congelamento', 'temperatura segura de carne e frango', 'descongelar e reaproveitar sem risco'] }
];

const PRECISAO = {
  conferir: [
    'quantidade, tempo e temperatura como na receita/fonte, sem inventar medida exata de cabeca quando a fonte nao traz',
    'seguranca alimentar: temperatura interna, validade e conservacao com alerta; comida estragada nao se prova para testar',
    'alergeno e substituicao sem garantir que e seguro para a pessoa alergica; conferir rotulo'
  ],
  naoAfirmarSemBase: ['medida exata inventada', 'validade estendida sem fonte', 'seguranca garantida para alergico', 'dieta para doenca (isso e medicina)'],
  cascata: ['Anvisa/gov.br (seguranca alimentar)', 'universidade/extensao (edu.br)', 'busca factual geral de receita', 'Wikipedia (reserva)']
};

const DOMINIOS_OFICIAIS = ['anvisa.gov.br', 'gov.br', 'edu.br'];
const RE = /\b(receita|bolo de|pao caseiro|massa de|farinha de trigo|xicaras?|colher de (sopa|cha)|substituir|substituicao|tempo de forno|forno para|temperatura do forno|marinada|molho de|frango assado|ponto da carne|congelar|descongelar|validade do alimento)\b/;

function detectar(texto, contexto = {}) {
  const junto = [texto, contexto.citada || '', contexto.assunto || ''].join('\n');
  const norm = normalizarSemCorte(junto);
  if (!RE.test(norm)) return null;
  if (/\b(diabetes|colesterol|dieta para|doenca)\b/.test(norm) && !/\breceita\b/.test(norm)) return null;
  const consulta = (String(texto || contexto.assunto || 'receita').trim() + ' receita medida seguranca alimentar').slice(0, 200);
  return { assunto: 'culinaria', consulta, termo: 'culinaria', dominios: DOMINIOS_OFICIAIS.slice(), precisao: PRECISAO };
}

async function buscarPrincipal(info, deps = {}) {
  if (typeof deps.buscarNosDominios !== 'function') return [];
  const docs = await comTeto(deps.buscarNosDominios(info.consulta, info.dominios), deps.timeoutMs || 3000, []);
  return (docs || []).slice(0, 3).map((d) => ({ ...d, fonteOficial: true, assunto: 'culinaria' }));
}

module.exports = { TEMAS, PRECISAO, DOMINIOS_OFICIAIS, detectar, buscarPrincipal };
