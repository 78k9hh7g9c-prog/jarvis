// assuntos/servicos-publicos/index.js
// Pasta SERVICOS PUBLICOS (aprovada por Lu em 2026-12-31): INSS,
// FGTS, documento, beneficio e orgao publico, com fonte oficial
// (gov.br e orgao do servico). Prazo/valor/regra so como na
// fonte vigente; lei/tramitacao segue direito/.
const { normalizarSemCorte } = require('../../core/texto');
const { comTeto } = require('../../apis/fontes/auxiliares');

const TEMAS = [
  { titulo: 'Previdencia e INSS', subtitulos: ['aposentadoria, auxilio e pensao', 'pericia, agendamento e Meu INSS', 'contribuicao e tempo de servico'] },
  { titulo: 'Trabalho e FGTS', subtitulos: ['saldo, saque e saque-aniversario do FGTS', 'carteira de trabalho digital e seguro-desemprego', 'PIS/PASEP e abono salarial'] },
  { titulo: 'Documentos', subtitulos: ['RG, CPF, titulo de eleitor e passaporte', 'CNH, Detran, multa e licenciamento', 'certidao e segunda via'] },
  { titulo: 'Beneficios sociais', subtitulos: ['Bolsa Familia e CadUnico', 'BPC/LOAS e auxilio emergencial vigente', 'tarifa social e beneficio municipal/estadual'] },
  { titulo: 'Imposto e obrigacao do cidadao', subtitulos: ['imposto de renda: prazo e declaracao', 'IPTU, IPVA e taxa publica', 'regularizacao e parcelamento oficial'] }
];

const PRECISAO = {
  conferir: [
    'prazo, valor, taxa e regra SO como na fonte oficial vigente (gov.br/orgao), com data/ano carimbados',
    'quem tem direito e documento exigido como na regra oficial, sem garantir concessao do beneficio',
    'canal oficial do servico (site/app/orgao); nunca pedir senha, codigo ou dado bancario da pessoa'
  ],
  naoAfirmarSemBase: ['prazo/valor sem fonte oficial', 'garantia de beneficio aprovado', 'regra vencida como vigente', 'link/canal nao oficial como se fosse oficial'],
  cascata: ['gov.br (servico oficial)', 'orgao do servico: INSS, Caixa, Detran, Receita', 'busca factual geral', 'Wikipedia (reserva)']
};

const DOMINIOS_OFICIAIS = ['gov.br', 'inss.gov.br', 'caixa.gov.br', 'receita.fazenda.gov.br'];
const RE = /\b(inss|aposentadoria|auxilio[- ]doenca|pensao por morte|meu inss|fgts|carteira de trabalho|seguro[- ]desemprego|pis|pasep|abono salarial|bolsa familia|cadunico|bpc|loas|cnh|detran|licenciamento|titulo de eleitor|passaporte|imposto de renda|iptu|ipva|segunda via|certidao de nascimento)\b/;

function detectar(texto, contexto = {}) {
  const junto = [texto, contexto.citada || '', contexto.assunto || ''].join('\n');
  const norm = normalizarSemCorte(junto);
  if (!RE.test(norm)) return null;
  if (/\b(projeto de lei|tramitacao|pl \d+|lei \d+)\b/.test(norm)) return null;
  const consulta = (String(texto || contexto.assunto || 'servico publico').trim() + ' gov.br servico oficial').slice(0, 200);
  return { assunto: 'servicos-publicos', consulta, termo: 'servicos-publicos', dominios: DOMINIOS_OFICIAIS.slice(), precisao: PRECISAO };
}

async function buscarPrincipal(info, deps = {}) {
  if (typeof deps.buscarNosDominios !== 'function') return [];
  const docs = await comTeto(deps.buscarNosDominios(info.consulta, info.dominios), deps.timeoutMs || 3000, []);
  return (docs || []).slice(0, 3).map((d) => ({ ...d, fonteOficial: true, assunto: 'servicos-publicos' }));
}

module.exports = { TEMAS, PRECISAO, DOMINIOS_OFICIAIS, detectar, buscarPrincipal };
