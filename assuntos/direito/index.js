// assuntos/direito/index.js
// Pasta do assunto DIREITO (advocacia/leis): fonte principal
// oficial, nao blog juridico nem memoria. Lei vigente: Planalto
// (legislacao) e DOU. Projeto/tramitacao/plenario: Camara e
// Senado (dados abertos/paginas oficiais). Jurisprudencia: STF/STJ.
// Status manda: lei vigente != projeto em tramitacao != aprovado
// aguardando sancao; sem fonte, nao inventa status nem numero.

const { normalizarSemCorte } = require('../../core/texto');
const { comTeto } = require('../../apis/fontes/auxiliares'); // Teto unico por fonte

const PRECISAO = {
  conferir: [
    'status exato na fonte: lei vigente, projeto em tramitacao (fase/comissao/plenario), aprovado aguardando sancao, sancionado ou vetado, com data',
    'numero/ano exatos da lei ou do projeto (PL/PEC/MP) como na fonte oficial',
    'texto do artigo/inciso como no Planalto, sem parafrasear como se fosse a lei',
    'casa e fase da tramitacao (Camara/Senado, comissao, plenario) e ultimo andamento'
  ],
  naoAfirmarSemBase: [
    'status de lei/projeto', 'numero de lei/PL/artigo',
    'data de sancao/veto/vigencia', 'resultado de votacao em plenario',
    'decisao do STF/STJ'
  ],
  cascata: [
    'Planalto legislacao (lei vigente, texto oficial)',
    'Camara/Senado dados abertos (tramitacao, fase, plenario)',
    'STF/STJ (jurisprudencia/decisao)',
    'DOU (publicacao oficial, sancao/veto)',
    'busca factual geral',
    'Wikipedia (reserva)'
  ]
};

const DOMINIOS_OFICIAIS = [
  'planalto.gov.br', 'camara.leg.br', 'senado.leg.br',
  'stf.jus.br', 'stj.jus.br', 'in.gov.br', 'gov.br'
];

// Gatilhos: lei/projeto/PL/artigo/advocacia/plenario com sinal
// juridico/factual. Conversa comum nao sequestra: "lei de Murphy",
// "meu processo de mudanca" e "advogado do diabo" nao entram.
const RE_FORTE = /\b(projeto de lei|plenario|tramitacao|tramitando|aguardando sancao|sancao presidencial|veto presidencial|constituicao federal|codigo civil|codigo penal|codigo de processo|consolidacao das leis|clt|stf|stj|supremo tribunal|superior tribunal|diario oficial|medida provisoria|pec \d+|pl \d+|lei (n|no|numero)? ?\d+|lei (federal|estadual|municipal|organica|complementar)|artigo \d+ (da|do) (constituicao|codigo|lei)|advocacia|oab)\b/;
const RE_LEI_TEMA = /\b(lei|legislacao|projeto)\b[^?]*\b(vigente|vigencia|aprovad\w*|sancionad\w*|vetad\w*|tramit\w*|plenario|camara|senado|congresso|artigo|direito|crime|pena|multa|trabalhista|penal|civil|tributari\w*|ambiental)\b|\b(o que (diz|e)|quais|qual|como|quando)\b[^?]*\b(lei|legislacao|artigo|constituicao|codigo)\b/;
const RE_ADVOCACIA_FACTUAL = /\b(advogad[oa]|advocacia|juridic\w*|processo judicial|acao judicial|liminar|habeas corpus)\b[^?]*\b(o que|qual|quais|como|quando|onde|lei|direito|prazo|recurso)\b|\b(o que|qual|quais|como)\b[^?]*\b(advogad[oa]|advocacia|juridic\w*|liminar|habeas corpus)\b/;

function detectar(texto, contexto = {}) {
  const junto = [texto, contexto.citada || '', contexto.assunto || ''].join('\n');
  const norm = normalizarSemCorte(junto);
  if (/lei de murphy|advogado do diabo/.test(norm)) return null;
  if (!RE_FORTE.test(norm) && !RE_LEI_TEMA.test(norm) &&
      !RE_ADVOCACIA_FACTUAL.test(norm)) return null;
  let consulta = String(texto || contexto.assunto || 'direito').trim();
  // Projeto/PL: consulta mira tramitacao/status oficial, nao opiniao.
  const pl = norm.match(/\b(pl|pec|mp)\s*(?:n[ºo.]?\s*)?(\d{1,6})(?:\s*\/\s*(\d{4}))?/);
  if (pl) {
    consulta = (pl[1].toUpperCase() + ' ' + pl[2] +
      (pl[3] ? '/' + pl[3] : '') +
      ' tramitacao status fase camara senado plenario').trim();
  } else if (/projeto de lei|tramitacao|plenario/.test(norm)) {
    consulta += ' tramitacao status fase camara senado';
  } else if (/\blei\b|legislacao|artigo|constituicao|codigo/.test(norm)) {
    consulta += ' legislacao planalto texto vigente';
  }
  return {
    assunto: 'direito',
    consulta: consulta.slice(0, 200),
    termo: 'direito',
    dominios: DOMINIOS_OFICIAIS.slice(),
    precisao: PRECISAO
  };
}

// Status lido do trecho da fonte, nunca chutado: sem marcador
// claro na fonte, "sem confirmacao" e a resposta nao afirma status.
function detectarStatus(texto) {
  const t = normalizarSemCorte(texto);
  if (/aguardando sancao|a sancao|remetido a sancao|enviado a sancao/.test(t)) {
    return 'aprovado aguardando sancao';
  }
  if (/\bvetad[oa]\b|veto (presidencial|mantido|derrubado)/.test(t)) return 'vetado';
  if (/\bsancionad[oa]\b|lei (n|no|numero)? ?\d+.*publicada|publicada no diario oficial/.test(t)) {
    return 'sancionado/publicado';
  }
  if (/em tramitacao|tramitando|aguardando (parecer|votacao|relator)|pronta para pauta|em pauta|no plenario|na comissao/.test(t)) {
    return 'projeto em tramitacao';
  }
  if (/lei vigente|em vigor|vigencia|texto compilado|legislacao federal/.test(t)) {
    return 'lei vigente';
  }
  return 'sem confirmacao na fonte';
}

// Fonte principal: busca restrita aos dominios oficiais, com o
// status lido da fonte carimbado no trecho (projeto nao vira lei).
async function buscarPrincipal(info, deps = {}) {
  if (typeof deps.buscarNosDominios !== 'function') return [];
  const timeoutMs = deps.timeoutMs || 3000;
  const docs = await comTeto(
    deps.buscarNosDominios(info.consulta, info.dominios), timeoutMs, []);
  return (docs || []).slice(0, 3).map((d) => ({
    ...d,
    trecho: '[status na fonte: ' + detectarStatus(
      (d.titulo || '') + ' ' + (d.trecho || '')) + '] ' + (d.trecho || ''),
    fonteOficial: true,
    assunto: 'direito'
  }));
}

module.exports = { PRECISAO, DOMINIOS_OFICIAIS, detectar, buscarPrincipal, detectarStatus };
