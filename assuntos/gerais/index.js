// assuntos/gerais/index.js
// Pasta das FONTES GERAIS: ultimo degrau da cascata. Assunto sem
// pasta propria cai aqui direto; assunto com pasta (tecnologia,
// conscienciologia) so chega aqui se a fonte principal oficial nao
// trouxe base. Busca geral em paralelo (Tavily/DDG/Wikipedia juntas,
// teto ~3s por fonte), consolidada por quem chama.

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
  const t = String(consulta || '').normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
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
  const comTeto = (p) => Promise.race([
    Promise.resolve(p).catch(() => null),
    new Promise((r) => setTimeout(() => r(null), timeoutMs))
  ]);
  const [tavily, ddg, wiki] = await Promise.all([
    comTeto(deps.buscarTavily ? deps.buscarTavily(q) : []),
    comTeto(deps.buscarDdg ? deps.buscarDdg(q) : []),
    pareceConsultaEnciclopedica(q) && deps.buscarWiki
      ? comTeto(deps.buscarWiki(q))
      : Promise.resolve([])
  ]);
  return [...(tavily || []), ...(ddg || []), ...(wiki || [])];
}

module.exports = { PRECISAO, pareceConsultaEnciclopedica, buscarPrincipal };
