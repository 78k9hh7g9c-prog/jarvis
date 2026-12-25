// assuntos/gerais/index.js
// Pasta das FONTES GERAIS: ultimo degrau da cascata. Assunto sem
// pasta propria cai aqui direto; assunto com pasta (tecnologia,
// conscienciologia) so chega aqui se a fonte principal oficial nao
// trouxe base. Busca geral em paralelo (Tavily/DDG/Wikipedia juntas,
// teto ~3s por fonte), consolidada por quem chama.

const { normalizarTexto } = require('../../core/texto');
const { comTeto } = require('../../apis/fontes/auxiliares'); // Teto unico por fonte

const PRECISAO = {
  conferir: [
    'nome/data/numero exatos como aparecem nos trechos',
    'denominacao exata de pessoa, tema e termo tecnico'
  ],
  naoAfirmarSemBase: [
    'nome proprio', 'data', 'numero', 'preco', 'elenco', 'noticia'
  ],
  cascata: ['Tavily', 'DuckDuckGo', 'Wikipedia (consulta enciclopedica)']
};

// Consulta com perfil enciclopedico/conceitual: complementa na Wikipedia.
function pareceConsultaEnciclopedica(consulta) {
  const t = normalizarTexto(consulta);
  if (!t) return false;
  const gatilhos = [
    'quem e', 'quem foi', 'o que e', 'o que sao', 'historia de',
    'biografia', 'conceito', 'teoria', 'definicao', 'origem de'
  ];
  return gatilhos.some((g) => t.includes(g)) || t.split(/\s+/).length <= 4;
}

// Busca geral: deps injetados pela camada de busca (chaves/rotacao
// moram la). Devolve trechos crus na ordem Tavily > DDG > Wikipedia.
async function buscarPrincipal(info, deps = {}) {
  const q = String((info && info.consulta) || '').trim();
  if (!q) return [];
  const timeoutMs = deps.timeoutMs || 3000;
  const [tavily, ddg, wiki] = await Promise.all([
    comTeto(deps.buscarTavily ? deps.buscarTavily(q) : [], timeoutMs, null),
    comTeto(deps.buscarDdg ? deps.buscarDdg(q) : [], timeoutMs, null),
    // Wikipedia sempre, em paralelo: e gratis e o portao
    // enciclopedico deixava pergunta factual simples de fora
    // ("qual e o maior estado do brasil", 7 palavras, sem
    // gatilho) -- Tavily/DDG vazios viravam recusa sem fonte.
    deps.buscarWiki
      ? comTeto(deps.buscarWiki(q), timeoutMs, null)
      : Promise.resolve([])
  ]);
  const itens = [...(tavily || []), ...(ddg || []), ...(wiki || [])];
  if (!itens.length) {
    // Evidencia no console sem vazar a pergunta: qual fonte calou.
    console.log('[busca] fontes gerais vazias: tavily=' +
      (tavily || []).length + ' ddg=' + (ddg || []).length +
      ' wiki=' + (wiki || []).length);
  }
  return itens;
}

module.exports = { PRECISAO, pareceConsultaEnciclopedica, buscarPrincipal };
