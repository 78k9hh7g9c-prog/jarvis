// assuntos/religiao-filosofia/index.js
// Pasta RELIGIAO E FILOSOFIA (aprovada por Lu em 2027-01-01,
// caprichada): tradicoes religiosas, espiritualidade e filosofia,
// com fontes proprias (universidades, enciclopedias de filosofia,
// patrimonio/museus e fonte oficial da tradicao quando for ela a
// dona do tema). Trava central: crenca e atribuida ("segundo o
// espiritismo..."), nunca afirmada como fato; fato historico vai
// com fonte. Conscienciologia continua na pasta propria dela.
const { normalizarSemCorte } = require('../../core/texto');
const { comTeto } = require('../../apis/fontes/auxiliares');

const TEMAS = [
  { titulo: 'Religioes abraamicas', subtitulos: ['cristianismo: catolicismo, protestantismo e ortodoxia', 'judaismo: Tora, festas e tradicao', 'islamismo: Alcorao, pilares e festas'] },
  { titulo: 'Religioes afro-brasileiras e indigenas', subtitulos: ['candomble, orixas e nacoes', 'umbanda, entidades e sincretismo', 'espiritualidade indigena e patrimonio cultural'] },
  { titulo: 'Religioes orientais', subtitulos: ['budismo: quatro nobres verdades e meditacao', 'hinduismo: karma, dharma e reencarnacao segundo a tradicao', 'taoismo, confucionismo e xintoismo'] },
  { titulo: 'Espiritismo e espiritualidade', subtitulos: ['Kardec, mediunidade e reencarnacao segundo o espiritismo', 'espiritualidade contemporanea e nova era', 'vida apos a morte: o que cada tradicao afirma'] },
  { titulo: 'Textos, rituais e festas', subtitulos: ['livro sagrado e interpretacao de trecho', 'ritual, culto, missa e celebracao', 'festa religiosa, data e significado para a tradicao'] },
  { titulo: 'Filosofia: grandes areas', subtitulos: ['metafisica e ontologia: o que existe', 'epistemologia: conhecimento, verdade e ceticismo', 'etica e filosofia politica: bem, justica e liberdade', 'logica, argumento e falacia'] },
  { titulo: 'Historia da filosofia e filosofos', subtitulos: ['filosofia antiga: Socrates, Platao e Aristoteles', 'moderna: Descartes, Kant e Hume', 'contemporanea: Nietzsche, Sartre e filosofia brasileira'] },
  { titulo: 'Religiao, sociedade e direito', subtitulos: ['liberdade religiosa e Estado laico no Brasil', 'intolerancia religiosa e respeito entre tradicoes', 'religiao na historia e na cultura'] }
];

const PRECISAO = {
  conferir: [
    'crenca sempre atribuida: "segundo o espiritismo/o catolicismo/a tradicao...", nunca como fato comprovado nem pregando a tese como verdade',
    'fato historico (fundacao, data, autor, texto) como na fonte academica/patrimonio, separado do que e fe da tradicao',
    'termo exato da tradicao (orixa, karma, mediunidade, dogma) como a fonte dela usa, com respeito e sem deboche de crenca alheia',
    'filosofia: tese atribuida ao filosofo/escola ("para Kant..."), argumento descrito sem declarar vencedor absoluto',
    'liberdade religiosa/intolerancia: regra como na Constituicao/fonte oficial, sem aconselhar conversao nem julgar a fe da pessoa'
  ],
  naoAfirmarSemBase: ['fato sobrenatural como comprovado', 'milagre/reencarnacao/vida apos a morte como fato', 'superioridade de uma religiao sobre outra', 'data de festa/fundacao sem fonte', 'interpretacao definitiva de texto sagrado como unica certa'],
  cascata: ['universidade e enciclopedia de filosofia (Stanford/IEP)', 'patrimonio e museu (IPHAN/gov.br)', 'fonte oficial da tradicao para o termo dela', 'busca factual geral', 'Wikipedia (reserva)']
};

const DOMINIOS_OFICIAIS = ['plato.stanford.edu', 'iep.utm.edu', 'iphan.gov.br', 'gov.br', 'edu.br', 'vatican.va', 'cnbb.org.br', 'febnet.org.br'];
const RE = /\b(religiao|religioes|religioso|religiosa|filosofia|filosofo|filosofica|metafisica|epistemologia|ontologia|etica|logica formal|falacia|cristianismo|catolicismo|catolico|protestantismo|evangelico|ortodoxia|judaismo|judeu|tora|islamismo|muculmano|alcorao|candomble|umbanda|orixa|orixas|budismo|budista|hinduismo|karma|dharma|taoismo|confucionismo|xintoismo|espiritismo|espirita|kardec|mediunidade|reencarnacao|espiritualidade|vida apos a morte|livro sagrado|biblia|evangelho|missa|culto religioso|liberdade religiosa|estado laico|intolerancia religiosa|socrates|platao|aristoteles|descartes|kant|hume|nietzsche|sartre)\b/;

function detectar(texto, contexto = {}) {
  const junto = [texto, contexto.citada || '', contexto.assunto || ''].join('\n');
  const norm = normalizarSemCorte(junto);
  if (!RE.test(norm)) return null;
  // Conscienciologia tem pasta propria e nao cai aqui.
  if (/\b(conscienciologia|projeciologia|conscin|consciex|iipc|tenepes|holossoma)\b/.test(norm)) return null;
  // Pedido de musica nao e religiao so por citar Deus no titulo.
  if (/\b(musica|letra|baixa|baixar|toca)\b/.test(norm) &&
      !/\b(religiao|filosofia|espiritismo|candomble|budismo|catolicismo)\b/.test(norm)) return null;
  const consulta = (String(texto || contexto.assunto || 'religiao filosofia').trim() +
    ' universidade enciclopedia filosofia').slice(0, 200);
  return { assunto: 'religiao-filosofia', consulta, termo: 'religiao-filosofia', dominios: DOMINIOS_OFICIAIS.slice(), precisao: PRECISAO };
}

async function buscarPrincipal(info, deps = {}) {
  if (typeof deps.buscarNosDominios !== 'function') return [];
  const docs = await comTeto(deps.buscarNosDominios(info.consulta, info.dominios), deps.timeoutMs || 3000, []);
  return (docs || []).slice(0, 3).map((d) => ({ ...d, fonteOficial: true, assunto: 'religiao-filosofia' }));
}

module.exports = { TEMAS, PRECISAO, DOMINIOS_OFICIAIS, detectar, buscarPrincipal };
