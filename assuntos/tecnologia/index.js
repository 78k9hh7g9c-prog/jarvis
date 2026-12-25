// assuntos/tecnologia/index.js
// Pasta do assunto TECNOLOGIA (codigo/biblioteca/API/pacote): fonte
// principal, cascata e precisao. A citada antiga dele so diz QUAL e o
// assunto; a verdade vem de fora, nos locais certos do assunto:
// registro oficial do pacote (npm/PyPI), GitHub oficial do projeto e
// documentacao oficial. Nunca das coisas internas do Jarves (codigo,
// personalidade, env, memoria): isso nao e fonte nem sai na resposta.

const https = require('https');

// Precisao do assunto: o que conferir na fonte e o que nao afirmar
// sem base. Nome de pacote/funcao/versao/comando errado e o erro
// classico (ex.: pacote antigo citado na explicacao velha).
const PRECISAO = {
  conferir: [
    'nome exato do pacote (com escopo, ex.: @escopo/nome)',
    'versao atual publicada',
    'comando de instalacao',
    'nome exato de funcao/metodo/classe da API',
    'repositorio/documentacao oficial do projeto'
  ],
  naoAfirmarSemBase: [
    'nome de pacote', 'versao', 'comando de instalacao',
    'nome de funcao/metodo', 'assinatura de API'
  ],
  // Cascata: principal primeiro, para na primeira base confiavel;
  // sem base oficial, quem chama cai na busca factual geral/Wikipedia.
  cascata: [
    'registro oficial do pacote (npm/PyPI)',
    'GitHub oficial do projeto',
    'documentacao oficial (busca restrita aos dominios oficiais)',
    'busca factual geral',
    'Wikipedia'
  ]
};

// Dominios oficiais pra busca restrita (documentacao/registro/repo).
const DOMINIOS_OFICIAIS = [
  'github.com', 'npmjs.com', 'pypi.org',
  'nodejs.org', 'docs.python.org', 'developer.mozilla.org'
];

// Sinais fortes de assunto tecnico que pede conferencia externa.
// Conceito generico (promise, closure) NAO entra: explica sem fonte.
const RE_TECNICO = /\b(biblioteca|pacote|framework|sdk|api|npm|pypi|pip install|npm install|npm i|yarn add|documentacao oficial|instalar|instalacao|versao (mais recente|atual|nova)|atualizou|descontinuad\w*|deprecat\w*|github|baileys|whatsapp-web\.js|venom|makewasocket|sendmessage|node\.js|nodejs)\b/;
const RE_PACOTE_NPM = /(?:npm\s+(?:i|install)|yarn\s+add|pnpm\s+add)\s+(@[\w.-]+\/[\w.-]+|[\w.-]+)/i;
const RE_ESCOPO = /@[\w.-]+\/[\w.-]+/;
const RE_PIP = /pip\s+install\s+([\w.-]+)/i;

function normalizar(t) {
  return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

// Termo central do assunto: fio/citada manda ("Baileys"), senao o
// pacote citado, senao o que vem depois de "sobre/de" no pedido.
function extrairTermo(texto, contexto, pacote) {
  if (contexto && contexto.assunto) return String(contexto.assunto).trim();
  if (pacote) return pacote.replace(/^@[^/]+\//, '');
  const m = String(texto || '').match(/\b(?:sobre|do|da|de)\s+([A-Z][\w.-]{2,})/);
  if (m) return m[1];
  const cap = String(texto || '').match(/\b([A-Z][a-z]+(?:[A-Z][a-z]+)+|[A-Z][\w.-]{3,})\b/);
  return cap ? cap[1] : '';
}

// Detecta assunto tecnico no pedido + citada/fio. Devolve null se
// nao for tecnico (conceito generico segue sem fonte, como antes).
function detectar(texto, contexto = {}) {
  const junto = [texto, contexto.citada || '', contexto.assunto || ''].join('\n');
  const norm = normalizar(junto);
  const pacoteNpm = (junto.match(RE_PACOTE_NPM) || [])[1] ||
    (junto.match(RE_ESCOPO) || [])[0] || '';
  const pacotePypi = (junto.match(RE_PIP) || [])[1] || '';
  if (!RE_TECNICO.test(norm) && !pacoteNpm && !pacotePypi) return null;
  const termo = extrairTermo(texto, contexto, pacoteNpm || pacotePypi);
  const consulta = (termo || String(texto || '').trim()).slice(0, 120);
  if (!consulta) return null;
  return {
    assunto: 'tecnologia',
    consulta,
    termo,
    pacoteNpm,
    pacotePypi,
    dominios: DOMINIOS_OFICIAIS.slice(),
    precisao: PRECISAO
  };
}

// GET JSON com teto de tempo, sem chave (registros publicos oficiais).
function getJson(url, timeoutMs = 3000) {
  return new Promise((resolve) => {
    let feito = false;
    const fim = (v) => { if (!feito) { feito = true; resolve(v); } };
    try {
      const req = https.get(url, {
        headers: { 'User-Agent': 'Jarves-bot', Accept: 'application/json' },
        timeout: timeoutMs
      }, (res) => {
        let dados = '';
        res.on('data', (c) => { dados += c; if (dados.length > 400000) req.destroy(); });
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) return fim(null);
          try { fim(JSON.parse(dados)); } catch { fim(null); }
        });
      });
      req.on('timeout', () => { req.destroy(); fim(null); });
      req.on('error', () => fim(null));
    } catch { fim(null); }
  });
}

function itemOficial(titulo, trecho, link) {
  return { titulo, trecho, link, fonteOficial: true, assunto: 'tecnologia' };
}

// Fonte principal 1: registro oficial npm (nome/versao/descricao).
async function buscarNpm(info, get) {
  const alvo = info.pacoteNpm || info.termo;
  if (!alvo) return [];
  const url = 'https://registry.npmjs.org/-/v1/search?size=5&text=' +
    encodeURIComponent(alvo);
  const json = await get(url);
  const objetos = (json && Array.isArray(json.objects)) ? json.objects : [];
  const termoNorm = normalizar(info.termo || alvo.replace(/^@[^/]+\//, ''));
  return objetos
    .map((o) => o && o.package)
    .filter((p) => p && p.name &&
      (normalizar(p.name).includes(termoNorm) ||
        normalizar(p.description || '').includes(termoNorm)))
    .slice(0, 3)
    .map((p) => itemOficial(
      'npm: ' + p.name,
      'Pacote npm ' + p.name + (p.version ? ' versao ' + p.version : '') +
        (p.description ? '. ' + p.description : '') +
        (p.links && p.links.repository ? ' Repositorio: ' + p.links.repository : ''),
      (p.links && p.links.npm) || ('https://www.npmjs.com/package/' + p.name)));
}

// Fonte principal 1b: PyPI oficial quando o pacote Python e nomeado.
async function buscarPypi(info, get) {
  if (!info.pacotePypi) return [];
  const json = await get('https://pypi.org/pypi/' +
    encodeURIComponent(info.pacotePypi) + '/json');
  const p = json && json.info;
  if (!p || !p.name) return [];
  return [itemOficial(
    'PyPI: ' + p.name,
    'Pacote PyPI ' + p.name + (p.version ? ' versao ' + p.version : '') +
      (p.summary ? '. ' + p.summary : ''),
    p.package_url || ('https://pypi.org/project/' + p.name + '/'))];
}

// Fonte principal 2: GitHub oficial do projeto (repo mais relevante).
async function buscarGithub(info, get) {
  const termo = info.termo || info.consulta;
  if (!termo) return [];
  const json = await get('https://api.github.com/search/repositories?per_page=5&sort=stars&q=' +
    encodeURIComponent(termo));
  const itens = (json && Array.isArray(json.items)) ? json.items : [];
  const termoNorm = normalizar(termo);
  return itens
    .filter((r) => r && r.full_name &&
      (normalizar(r.full_name).includes(termoNorm) ||
        normalizar(r.description || '').includes(termoNorm)))
    .slice(0, 2)
    .map((r) => itemOficial(
      'GitHub: ' + r.full_name,
      'Repositorio oficial ' + r.full_name +
        (r.description ? ': ' + r.description : '') +
        (r.homepage ? ' Documentacao: ' + r.homepage : ''),
      r.html_url || ''));
}

// Cascata da pasta: registro oficial + GitHub em paralelo; se nada
// confiavel, documentacao oficial via busca restrita aos dominios
// (deps.buscarNosDominios injetado pela camada de busca, que tem as
// chaves). Sem base aqui, devolve [] e quem chama segue a cascata
// geral (busca factual/Wikipedia) sem inventar detalhe tecnico.
async function buscarPrincipal(info, deps = {}) {
  const get = deps.getJson || getJson;
  const timeoutMs = deps.timeoutMs || 3000;
  const comTeto = (p) => Promise.race([
    Promise.resolve(p).catch(() => []),
    new Promise((r) => setTimeout(() => r([]), timeoutMs))
  ]);
  const [npm, pypi, github] = await Promise.all([
    comTeto(buscarNpm(info, get)),
    comTeto(buscarPypi(info, get)),
    comTeto(buscarGithub(info, get))
  ]);
  const oficiais = [...npm, ...pypi, ...github].slice(0, 3);
  if (oficiais.length) return oficiais;
  if (typeof deps.buscarNosDominios === 'function') {
    const docs = await comTeto(deps.buscarNosDominios(
      info.consulta + ' documentacao oficial', info.dominios));
    return (docs || []).slice(0, 3).map((d) => ({ ...d, fonteOficial: true, assunto: 'tecnologia' }));
  }
  return [];
}

module.exports = {
  PRECISAO, DOMINIOS_OFICIAIS, detectar, buscarPrincipal,
  buscarNpm, buscarPypi, buscarGithub, getJson
};
