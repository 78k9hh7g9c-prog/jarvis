// core/texto.js
// Texto compartilhado: familia normalizar, palavras-chave, opiniao e
// contradicao. A familia mora SO aqui, com variante nomeada por
// comportamento (item 2 das duplicacoes): quem limpa como fica
// explicito no nome importado, sem definicao local escondida.

function tirarAcento(t) {
  return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

// Minusculas, sem acento, sem simbolo e sem espacos extras.
function normalizar(texto) {
  return tirarAcento(String(texto || '').toLowerCase())
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Minusculas e sem acento, preservando pontuacao e espacos internos;
// so corta as pontas (refinador, letra, audio, busca de midia).
function normalizarTexto(texto) {
  return tirarAcento(String(texto || '')).toLowerCase().trim();
}

// Como normalizarTexto, mas colapsa espacos internos (pistas, chamada):
// a frase inteira comparavel sem perder a pontuacao.
function normalizarFrase(texto) {
  return tirarAcento(String(texto || '')).toLowerCase().replace(/\s+/g, ' ').trim();
}

// So acento e caixa: sem trim e sem colapso, pontas e espacos ficam
// (tecnologia, conscienciologia, obra, emoji, citada). Quem usa decide
// o corte depois; nao "corrigir" aqui sem decisao da dona.
function normalizarSemCorte(texto) {
  return tirarAcento(String(texto || '')).toLowerCase();
}

// Hifen e underscore viram espaco, espacos colapsados, pontuacao fica
// (boas-vindas: "bem-vinda", "bem_vinda" e "bem vinda" sao o mesmo pedido).
function normalizarSeparadores(texto) {
  return tirarAcento(String(texto || ''))
    .toLowerCase()
    .replace(/[-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// --- Nome do bot: padroes e predicados num lugar so (item 5 das
// duplicacoes). Quem decide CHAMADA e whatsapp/chamada.js, que
// reexporta temNome/semVocativo daqui; nenhum modulo copia a regex.
// Dois padroes, de proposito: o da chamada so aceita letras
// (jarv123 nao e nome), o de remocao aceita digitos (tirar o nome
// do texto pode ser generoso sem chamar ninguem).
const NOME_BOT = 'jarv[a-z]*';
const NOME_BOT_COM_DIGITOS = 'jarv\\w*';

// O nome dele aparece no texto? (normaliza por dentro; texto ja
// normalizado continua igual, normalizarFrase e idempotente aqui)
function temNomeBot(texto) {
  return new RegExp('\\b' + NOME_BOT + '\\b').test(normalizarFrase(texto));
}

// Palavra solta comeca com o nome? ("jarv123", "@jarves," contam;
// e o criterio antigo do leitor pra foiChamadoPorNome/fallback,
// preservado exato — nao trocar por temNomeBot, afrouxaria o
// fallback de digitos).
function palavraComecaComJarv(palavra) {
  const p = normalizarSemCorte(palavra)
    .replace(/^[^a-z0-9]+/, '')
    .replace(/[^a-z0-9]+$/, ''); // Remove pontuacao nas extremidades
  return p.startsWith('jarv'); // Checa prefixo do nome do bot
}

function temNomePrefixo(texto) {
  const palavras = String(texto || '').split(/\s+/).filter(Boolean); // Divide texto em palavras
  return palavras.some((p) => palavraComecaComJarv(p));
}

// Tira o nome dele de qualquer posicao, sem normalizar o resto:
// quem chama ja normalizou do jeito do seu fluxo e decide a
// substituicao ('' ou ' ') e o trim/colapso depois.
function semNomeBot(texto, substituicao = ' ') {
  return String(texto || '').replace(new RegExp('\\b' + NOME_BOT_COM_DIGITOS + '\\b', 'g'), substituicao);
}

// Canonica sem vocativo: normaliza a frase, tira o nome do inicio
// e de qualquer posicao, pontuacao vira espaco. Era de pistas.js;
// mora aqui (folha) pra chamada/pistas/contrato importarem sem ciclo.
function semVocativo(texto) {
  return normalizarFrase(texto)
    .replace(new RegExp('^@?\\b(' + NOME_BOT_COM_DIGITOS + '|jarvis|jarves)\\b[,:!\\s]*', 'g'), '')
    .replace(new RegExp('\\b(' + NOME_BOT_COM_DIGITOS + '|jarvis|jarves)\\b', 'g'), ' ')
    .replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

// So o vocativo do inicio sai, resto intacto (assunto/pedido cru):
// "Jarves, manda X" -> "manda X". Nome no meio nao e vocativo aqui.
function semVocativoInicial(texto) {
  return String(texto || '').replace(
    new RegExp('^\\s*(' + NOME_BOT_COM_DIGITOS + '|jarvis|jarves)[,:\\s]+', 'i'), '');
}

const PALAVRAS_COMUNS = new Set([
  'a', 'o', 'as', 'os', 'um', 'uma', 'uns', 'umas',
  'de', 'da', 'do', 'das', 'dos', 'em', 'no', 'na', 'nos', 'nas',
  'por', 'para', 'pra', 'com', 'sem', 'sob', 'sobre', 'entre',
  'que', 'qual', 'quais', 'quem', 'onde', 'quando', 'como', 'porque',
  'e', 'ou', 'mas', 'se', 'ja', 'isso', 'isto', 'aquilo', 'esse', 'essa',
  'este', 'esta', 'ele', 'ela', 'eles', 'elas', 'seu', 'sua', 'meu', 'minha',
  'ano', 'anos', 'dia', 'dias', 'mes', 'meses', 'tempo', 'idade', 'ciclo', 'vida',
  'pode', 'podem', 'ter', 'tem', 'tinha', 'sao', 'era', 'foi', 'ser', 'estar',
  'dependendo', 'especie', 'especies', 'tipo', 'tipos', 'parte', 'partes', 'forma',
  'geral', 'maioria', 'media', 'fonte', 'fontes', 'contexto', 'local', 'locais',
  'muito', 'mais', 'menos', 'tambem', 'assim', 'entao', 'aqui', 'ali', 'la'
]);

// Palavras relevantes do texto, sem repeticao e sem palavras comuns.
function palavrasChave(texto) {
  const tokens = normalizar(texto).split(' ').filter(Boolean);
  return [...new Set(tokens.filter((p) => p.length >= 3 && !PALAVRAS_COMUNS.has(p)))];
}

// Quantas palavras relevantes coincidem entre dois textos.
function contarPalavrasComuns(textoA, textoB) {
  const b = new Set(palavrasChave(textoB));
  return palavrasChave(textoA).filter((p) => b.has(p)).length;
}

const SINAIS_OPINIAO = [
  'eu acho', 'na minha opiniao', 'eu sinto', 'pra mim',
  'eu prefiro', 'eu odeio', 'eu amo', 'eu gosto'
];

function eOpiniao(texto) {
  const t = normalizar(texto);
  return SINAIS_OPINIAO.some((p) => t.includes(p));
}

// Opiniao sem justificativa nem fonte. Opiniao COM justificativa continua
// sendo opiniao: so vira fato com embasamento de pesquisa e logica (fatos.js).
function opiniaoSemBase(texto) {
  const t = normalizar(texto);
  return eOpiniao(texto) && !t.includes('porque') && !t.includes('fonte');
}

function temJustificativa(texto) {
  const t = normalizar(texto);
  return t.includes('porque') || t.includes('por exemplo') || t.includes('exemplo') ||
    t.includes('fonte') || t.includes('livro') || /https?:\/\//i.test(String(texto || ''));
}

// Detecta possivel contradicao entre um fato salvo e um texto novo.
// Heuristica por palavra: sinal para questionar, nao prova de verdade.
function temContradicao(fatoAntigo, textoNovo) {
  const a = normalizar(fatoAntigo);
  const n = normalizar(textoNovo);
  if (!a || !n || a === n) return false;
  if (n.includes('na verdade') && (n.includes(' nao ') || n.startsWith('nao ') || n.includes('errado'))) return true;
  const iguais = contarPalavrasComuns(a, n);
  const aTemNao = (' ' + a + ' ').includes(' nao ');
  const nTemNao = (' ' + n + ' ').includes(' nao ');
  if (iguais >= 2 && aTemNao !== nTemNao) return true;
  if (iguais >= 3 && (n.includes('errado') || n.includes('nao e'))) return true;
  return false;
}

// Sinais de conteudo de estudo (tipo de conteudo, nao lista de area).
// Conservador de proposito: conversa comum nao vira fato permanente.
const SINAIS_ESTUDO = [
  'teoria', 'conceito', 'definicao', 'filosofia', 'filosofo', 'autor',
  'livro', 'capitulo', 'artigo', 'estudo', 'analise', 'argumento',
  'premissa', 'conclusao', 'logica', 'etica', 'metafisica', 'epistemologia'
];

function temSinalEstudo(texto) {
  const t = normalizar(texto);
  return SINAIS_ESTUDO.some((p) => (' ' + t + ' ').includes(' ' + p));
}

// Escapa metacaracteres pra montar RegExp a partir de texto literal
// (nome da dona, verbos, sinais). Dono unico: regras importam daqui.
function escaparRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// --- Pergunta de lista/classificacao ("racas de molosso", "quais
// sao os tipos de X", "exemplos de Y", "X pertence a que grupo"):
// cada item da resposta precisa de suporte literal na fonte; item
// sem suporte corta (print 20:46: chow chow, que e spitz, entrou
// como molosso porque nome de raca em minuscula passava da porta).
const RE_CLASSIFICACAO = /\b(racas?|tipos?|grupos?|especies|familias?|categorias|classes) (de|do|da|dos|das|sao|eh|e)\b|\bquais\b[^?]*\b(racas|tipos|grupos|especies|familias|categorias|classes)\b|\bexemplos? de\b|\bpertence(m)? a (que|qual) (grupo|familia|classe|categoria)\b|\bclassificacao (de|do|da)\b|\b(que|qual) (grupo|familia|classe) (e|eh|sao)\b|\be (um|uma) (molosso|spitz|pastor|retriever|terrier|galgo|perdigueiro)\b/;

function ehPerguntaClassificacao(texto) {
  return RE_CLASSIFICACAO.test(normalizar(texto));
}

// Busca reformulada pra lista/classificacao: pergunta em frase
// ("quais racas sao molossos?") volta fraca; consulta vira termo
// central + racas/exemplos/classificacao (+ registro oficial
// quando e raca de cao), pra fonte trazer a lista de verdade.
function reformularConsultaClassificacao(texto) {
  const bruto = String(texto || '').trim();
  if (!ehPerguntaClassificacao(bruto)) return bruto;
  const genericas = new Set(['racas','raca','tipos','tipo','grupos','grupo','especies','especie','familias','familia','categorias','categoria','classes','classe','exemplos','exemplo','quais','sao','pertence','pertencem','classificacao','cao','caes','cachorro','cachorros','animal','animais']);
  const centrais = palavrasChave(bruto).filter((p) => !genericas.has(p));
  if (!centrais.length) return bruto;
  const ehRaca = /\bracas?\b/.test(normalizar(bruto));
  const extras = ehRaca
    ? 'racas exemplos classificacao grupo CBKC FCI'
    : 'exemplos classificacao grupo';
  return (centrais.join(' ') + ' ' + extras).trim();
}

// Link de fonte comparavel pro historico anti-repeticao: www,
// barra final, fragmento e parametro de rastreio nao fazem a mesma
// materia virar fonte nova. Parametro que identifica a materia fica.
function normalizarLinkFonte(link) {
  try {
    const url = new URL(String(link || '').trim());
    if (!/^https?:$/.test(url.protocol)) return '';
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');
    url.hash = '';
    url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    const rastreio = /^(utm_.+|fbclid|gclid|dclid|igshid|mc_cid|mc_eid|ref|ref_src|source)$/i;
    const parametros = [...url.searchParams.entries()]
      .filter(([nome]) => !rastreio.test(nome))
      .sort(([a, va], [b, vb]) => a.localeCompare(b) || va.localeCompare(vb));
    url.search = '';
    for (const [nome, valor] of parametros) url.searchParams.append(nome, valor);
    return url.toString().replace(/\/$/, '');
  } catch {
    return '';
  }
}

// Fonte ja postada: mesmo link normalizado ou mesmo titulo
// normalizado (titulo generico curto nao bloqueia sozinho).
function fonteJaPostada(fonte, historico) {
  const link = normalizarLinkFonte(fonte && (fonte.link || fonte.url || fonte.href));
  const titulo = normalizar(fonte && (fonte.titulo || fonte.title));
  return (Array.isArray(historico) ? historico : []).some((item) => {
    const linkItem = item.linkNormalizado || normalizarLinkFonte(item.link);
    if (link && linkItem && link === linkItem) return true;
    const tituloItem = item.tituloNormalizado || normalizar(item.titulo);
    return titulo.length >= 12 && tituloItem === titulo;
  });
}

module.exports = {
  escaparRegex,
  tirarAcento,
  normalizar,
  normalizarTexto,
  normalizarFrase,
  normalizarSemCorte,
  normalizarSeparadores,
  NOME_BOT,
  NOME_BOT_COM_DIGITOS,
  temNomeBot,
  palavraComecaComJarv,
  temNomePrefixo,
  semNomeBot,
  semVocativo,
  semVocativoInicial,
  palavrasChave,
  contarPalavrasComuns,
  SINAIS_OPINIAO,
  eOpiniao,
  opiniaoSemBase,
  temJustificativa,
  temContradicao,
  temSinalEstudo,
  ehPerguntaClassificacao,
  reformularConsultaClassificacao,
  normalizarLinkFonte,
  fonteJaPostada
};
