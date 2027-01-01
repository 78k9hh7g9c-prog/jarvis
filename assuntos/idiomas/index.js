// assuntos/idiomas/index.js
// Pasta IDIOMAS (aprovada por Lu em 2027-01-01, caprichada):
// traducao, vocabulario, gramatica, pronuncia e aprendizagem de
// linguas, com fontes proprias (Academia Brasileira de Letras,
// Priberam/Michaelis, Cambridge/Oxford, RAE/Cervantes, universidades).
// Letra de musica e audio seguem nos fluxos proprios; linguagem de
// programacao segue tecnologia/.
const { normalizarSemCorte } = require('../../core/texto');
const { comTeto } = require('../../apis/fontes/auxiliares');

const TEMAS = [
  { titulo: 'Traducao e vocabulario', subtitulos: ['como se diz uma palavra ou frase em outro idioma', 'significado, sinonimo, antonimo e uso no contexto', 'expressao idiomatica, giria e falso cognato'] },
  { titulo: 'Gramatica do portugues', subtitulos: ['conjugacao verbal, regencia e concordancia', 'ortografia, acentuacao e pontuacao', 'classe de palavra e analise sintatica'] },
  { titulo: 'Ingles', subtitulos: ['vocabulario e expressoes do dia a dia', 'tempos verbais e phrasal verbs', 'pronuncia e diferenca americano x britanico'] },
  { titulo: 'Espanhol', subtitulos: ['vocabulario e falsos amigos com o portugues', 'conjugacao e pronomes', 'variantes da Espanha e da America Latina'] },
  { titulo: 'Outros idiomas e pronuncia', subtitulos: ['frances, italiano, alemao, japones, coreano e mandarim', 'alfabeto, escrita e transliteracao', 'pronuncia guiada e som que nao existe no portugues'] },
  { titulo: 'Aprender idioma e certificacao', subtitulos: ['metodo de estudo, nivel e rotina de pratica', 'prova de proficiencia e certificado (TOEFL, IELTS, DELE, CELPE-Bras)', 'intercambio e uso no trabalho'] }
];

const PRECISAO = {
  conferir: [
    'traducao pelo contexto da frase, nao palavra solta: sentido, registro (formal/informal) e variante do idioma quando importar',
    'significado e gramatica como no dicionario/fonte da lingua (ABL/Priberam/Michaelis no portugues, Cambridge/Oxford no ingles, RAE/Cervantes no espanhol)',
    'pronuncia descrita com aproximacao honesta, sem fingir audio; grafia exata com acento quando a lingua usa',
    'certificacao/prova: regra, data e nota so como na fonte oficial do exame, com ano carimbado'
  ],
  naoAfirmarSemBase: ['traducao unica de expressao ambigua sem contexto', 'regra gramatical inventada', 'data/nota de prova de proficiencia sem fonte oficial', 'pronuncia exata garantida por escrito'],
  cascata: ['dicionario da lingua (ABL, Priberam, Michaelis, Cambridge, Oxford, RAE)', 'instituto da lingua (Cervantes e equivalentes)', 'universidade (edu.br)', 'busca factual geral', 'Wikipedia (reserva)']
};

const DOMINIOS_OFICIAIS = ['academia.org.br', 'priberam.org', 'michaelis.uol.com.br', 'dictionary.cambridge.org', 'oxfordlearnersdictionaries.com', 'dle.rae.es', 'cervantes.es', 'gov.br', 'edu.br'];
const RE = /\b(idioma|idiomas|lingua estrangeira|traducao|traduz|traduzir|como se diz|significado da palavra|o que significa a palavra|vocabulario|gramatica|conjugacao|ortografia|acentuacao|pontuacao|regencia|concordancia|pronuncia|falso cognato|expressao idiomatica|phrasal verb|ingles|espanhol|frances|italiano|alemao|japones|coreano|mandarim|toefl|ielts|dele|celpe[- ]bras|proficiencia)\b/;

function detectar(texto, contexto = {}) {
  const junto = [texto, contexto.citada || '', contexto.assunto || ''].join('\n');
  const norm = normalizarSemCorte(junto);
  if (!RE.test(norm)) return null;
  // Letra/audio e programacao tem dono proprio.
  if (/\b(letra da musica|letra de|esse audio|programacao|codigo|javascript|python)\b/.test(norm) &&
      !/\b(como se diz|gramatica|vocabulario)\b/.test(norm)) return null;
  const consulta = (String(texto || contexto.assunto || 'idiomas').trim() +
    ' dicionario gramatica').slice(0, 200);
  return { assunto: 'idiomas', consulta, termo: 'idiomas', dominios: DOMINIOS_OFICIAIS.slice(), precisao: PRECISAO };
}

async function buscarPrincipal(info, deps = {}) {
  if (typeof deps.buscarNosDominios !== 'function') return [];
  const docs = await comTeto(deps.buscarNosDominios(info.consulta, info.dominios), deps.timeoutMs || 3000, []);
  return (docs || []).slice(0, 3).map((d) => ({ ...d, fonteOficial: true, assunto: 'idiomas' }));
}

module.exports = { TEMAS, PRECISAO, DOMINIOS_OFICIAIS, detectar, buscarPrincipal };
