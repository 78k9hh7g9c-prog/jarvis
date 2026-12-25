// apis/busca.js
// Modulo de busca de midia para download e busca factual em cadeia de fontes.

const midia = require('./midia'); // Busca no YouTube (so descobre o videoId; MP3 e da API MP3)
const { LIMITE_TRECHO, cortarTrecho, buscarNoTavily } = require('./fontes/tavily'); // Fonte primaria Tavily
const { buscarNoDuckDuckGo } = require('./fontes/duckduckgo'); // Fonte complementar DuckDuckGo
const { buscarNaWikipedia } = require('./fontes/wikipedia'); // Fonte enciclopedica Wikipedia
const { lerLink } = require('../servicos/leituraLink'); // Leitura de link (HTML/texto/PDF) com anti-SSRF
const assuntos = require('../assuntos'); // Pastas de assuntos: fonte principal/cascata/precisao por tema

const MAX_TRECHOS_PROVA = 3; // Maximo de trechos retornados na busca factual

// Remove acentos de uma string via decomposicao Unicode
function tirarAcento(t) {
  return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, ''); // Remove diacriticos
}

// Normaliza string para comparacoes simples sem acento e em minusculas
function normalizarTexto(t) {
  return tirarAcento(String(t || '')).toLowerCase().trim(); // Padroniza caixa e acentos
}

// Extrai URL http/https e remove pontuacao ou aspas grudadas ao final
function extrairLink(texto) {
  const m = String(texto || '').match(/https?:\/\/[^\s\)\]\}]+/i); // Procura primeira URL no texto
  if (!m) return ''; // Retorna vazio se nao houver link
  return m[0].replace(/[.,;!?\)\]"']+$/, ''); // Remove sinais finais grudados
}

// Limpa o termo de busca removendo links, simbolos soltos, comandos e limitando tamanho
function limparNome(texto) {
  let nome = normalizarTexto(texto); // Converte para minusculas sem acento
  nome = nome.replace(/https?:\/\/[^\s]+/gi, ' '); // Remove URLs do texto
  nome = nome.replace(/[><|]/g, ' '); // Troca separadores como '>' ou '|' por espaco para nao sujar a busca
  const frases = [
    'por favor', 'pra mim', 'para mim', 'que toca',
    'do youtube', 'no youtube', 'do tiktok', 'no tiktok',
    'do instagram', 'no instagram'
  ]; // Expressoes comuns de pedido a remover
  for (const f of frases) {
    const re = new RegExp('\\b' + f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'gi'); // Monta regex da expressao
    nome = nome.replace(re, ' '); // Remove expressao
  }
  const parar = new Set([
    'baixa', 'baixar', 'baixe', 'baixem', 'pega', 'pegar', 'manda', 'mandar', 'mp3', 'audio', 'som', 'em',
    'essa', 'esse', 'esta', 'este', 'dessa', 'desse', 'dessas', 'desses', 'nessa', 'nesse',
    'isso', 'isto', 'nisso', 'aquela', 'aquele', 'musica', 'video', 'clipe', 'pfv', 'aqui',
    'jarves', 'jarvis', 'jarv', 'a', 'o', 'de', 'do', 'da', 'dos', 'das', 'um', 'uma'
  ]); // Palavras soltas sem valor de busca
  const palavras = nome
    .replace(/[^a-z0-9\s-]/g, ' ') // Remove pontuacao/simbolos residuais mantendo letras, numeros e hifen
    .split(/\s+/)
    .filter(Boolean)
    .filter((p) => !parar.has(p)); // Filtra termos vazios e palavras de parada
  let limpo = palavras.join(' ').trim(); // Junta palavras restantes
  if (limpo.length > 100) {
    const corte = limpo.slice(0, 100); // Limita a 100 caracteres
    const ultimoEspaco = corte.lastIndexOf(' '); // Evita cortar palavra ao meio
    limpo = ultimoEspaco > 20 ? corte.slice(0, ultimoEspaco) : corte; // Aplica corte seguro
  }
  return limpo; // Retorna termo limpo
}

// Indica se o texto menciona formato de musica, audio ou MP3
function ehMusica(texto) {
  const t = normalizarTexto(texto); // Normaliza entrada
  return /\b(musica|mp3|audio|som)\b/.test(t); // Checa termos de audio com fronteira de palavra
}

// Indica se o texto menciona formato de video, MP4 ou clipe
function ehVideo(texto) {
  const t = normalizarTexto(texto); // Normaliza entrada
  return /\b(video|mp4|clipe|reel|reels|shorts)\b/.test(t); // Checa termos de video com fronteira de palavra
}

// Decide entre musica, video ou ambiguo priorizando o texto do usuario
function decidirTipoPorTexto(texto, link) {
  const m = ehMusica(texto); // Verifica indicio de musica
  const v = ehVideo(texto); // Verifica indicio de video
  if (m && !v) return 'musica'; // Pedido exclusivo de musica
  if (v && !m) return 'video'; // Pedido exclusivo de video
  if (m && v) return 'ambiguo'; // Pedido duplo
  const l = String(link || '').toLowerCase(); // URL em minusculas
  if (l.includes('youtube') || l.includes('youtu.be')) return 'ambiguo'; // Link do YouTube sem tipo definido
  if (l.includes('tiktok') || l.includes('instagram')) return 'video'; // Padrao video para TikTok/Instagram
  return 'video'; // Fallback padrao
}

// Verifica um link de verdade: abre e le o conteudo (HTML, texto
// puro ou PDF, seguindo redirect com anti-SSRF). Devolve o texto
// lido pra conferir afirmacao/resumir, ou o motivo honesto da falha.
async function verificarLink(link, opcoes = {}) {
  const leitura = await lerLink(link, opcoes);
  return {
    ok: leitura.ok,
    abre: leitura.ok,
    texto: leitura.texto || '',
    tipo: leitura.tipo || '',
    urlFinal: leitura.urlFinal || link,
    motivo: leitura.motivo
  };
}

// --- Musica por nome: pontuacao de certeza ---
// Decisao da Bun: so mostra opcoes quando nao tem certeza de qual e.
const PENALIDADES = [
  { re: /\bcover\b/, pontos: 35, rotulo: 'cover' },
  { re: /\b(live|ao vivo)\b/, pontos: 35, rotulo: 'live' },
  { re: /\bremix\b/, pontos: 30, rotulo: 'remix' },
  { re: /\b(slowed|sped up|nightcore|karaoke|instrumental|8d audio)\b/, pontos: 30, rotulo: 'versao' },
  { re: /\b(loop|1 hour|uma hora|1 hora)\b/, pontos: 40, rotulo: 'loop' }
];

// Pontua resultados da busca contra o termo pedido. Retorna lista
// ordenada com {pontos, excluido, canalOficial, fracao} por item.
function pontuarResultados(termo, resultados) {
  const termoNorm = normalizarTexto(termo);
  const tokens = termoNorm.split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
  const pontuados = (Array.isArray(resultados) ? resultados : []).map((r, indice) => {
    const titulo = normalizarTexto(r.titulo);
    const canal = normalizarTexto(r.canal);
    const tituloCanal = titulo + ' ' + canal;
    const presentes = tokens.filter((t) => tituloCanal.includes(t)).length;
    const fracao = tokens.length ? presentes / tokens.length : 0;
    let pontos = fracao * 50 - indice;
    if (termoNorm && titulo.includes(termoNorm)) pontos += 20;
    const canalTopic = /- topic$/.test(canal);
    const canalVevo = /\bvevo\b/.test(canal);
    const canalDoArtista = canal.length >= 3 && tokens.length > 1 &&
      canal.split(/[^a-z0-9]+/).filter(Boolean).every((t) => tokens.includes(t));
    const canalOficial = canalTopic || canalVevo || canalDoArtista;
    if (canalTopic) pontos += 25;
    else if (canalVevo) pontos += 20;
    else if (canalDoArtista) pontos += 15;
    const dur = Number(r.duracaoSeg) || 0;
    let excluido = false;
    if (dur > 600 && !/\b(live|ao vivo|loop|hora|longa)\b/.test(termoNorm)) excluido = true;
    if (dur >= 90 && dur <= 480) pontos += 15;
    else if (dur >= 60 && dur <= 600) pontos += 5;
    else if (dur > 0 && dur < 60) pontos -= 20;
    let penalidadeForte = false;
    for (const pen of PENALIDADES) {
      if (pen.re.test(titulo) && !pen.re.test(termoNorm)) {
        pontos -= pen.pontos;
        penalidadeForte = true;
      }
    }
    if (r.views > 0) pontos += Math.min(10, Math.log10(r.views + 1));
    return { ...r, pontos: Math.round(pontos * 10) / 10, excluido, canalOficial, fracao, penalidadeForte };
  });
  return pontuados.sort((a, b) => b.pontos - a.pontos);
}

const PALAVRAS_VAZIAS = new Set(['de', 'do', 'da', 'dos', 'das', 'e', 'o', 'a', 'os', 'as', 'um', 'uma', 'the', 'of', 'and']);

// Tokens que identificam a musica/artista no pedido (sem palavra vazia).
function tokensSignificativos(texto) {
  return normalizarTexto(texto).split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2 && !PALAVRAS_VAZIAS.has(t));
}

// Duplicata da MESMA musica/artista pedido: os dois batem com o pedido,
// sem versao penalizada (cover/live/remix...), duracao de musica e
// titulos parecidos. Competicao entre duplicatas nao derruba a certeza
// (caso Evidencias: tres uploads da mesma musica). Titulo generico sem
// artista (1 token so) nunca e duplicata: artistas diferentes disputando
// o mesmo nome continua virando opcoes.
function ehDuplicataDaMesmaMusica(primeiro, outro, tokensPedido) {
  if (tokensPedido.length < 2) return false;
  if (primeiro.penalidadeForte || outro.penalidadeForte) return false;
  if (primeiro.fracao < 0.8 || outro.fracao < 0.8) return false;
  const durOk = (r) => Number(r.duracaoSeg) >= 60 && Number(r.duracaoSeg) <= 600;
  if (!durOk(primeiro) || !durOk(outro)) return false;
  const titA = new Set(tokensSignificativos(primeiro.titulo));
  const titB = new Set(tokensSignificativos(outro.titulo));
  if (!titA.size || !titB.size) return false;
  const comuns = [...titA].filter((t) => titB.has(t)).length;
  const uniao = new Set([...titA, ...titB]).size;
  return comuns / uniao >= 0.5;
}

// Decide: certeza (baixa direto) ou opcoes (pergunta). Margem clara
// sobre o primeiro CONCORRENTE de verdade (duplicata da mesma musica
// nao conta) + titulo/artista batendo ou canal oficial.
function decidirMusica(termo, resultados) {
  const pontuados = pontuarResultados(termo, resultados);
  const validos = pontuados.filter((r) => !r.excluido);
  const opcoes = validos.slice(0, 3);
  const primeiro = validos[0] || null;
  const tokensPedido = tokensSignificativos(termo);
  const duplicatas = primeiro
    ? validos.slice(1).filter((r) => ehDuplicataDaMesmaMusica(primeiro, r, tokensPedido))
    : [];
  const concorrente = primeiro
    ? validos.slice(1).find((r) => !duplicatas.includes(r)) || null
    : null;
  const margem = primeiro ? primeiro.pontos - (concorrente ? concorrente.pontos : 0) : 0;
  const certeza = Boolean(primeiro &&
    !primeiro.penalidadeForte &&
    primeiro.fracao >= 0.8 &&
    (primeiro.canalOficial || primeiro.fracao >= 1) &&
    (!concorrente || margem >= 12));
  // Entre duplicatas, a melhor: canal oficial, depois pontuacao (que ja
  // pesa titulo/artista, duracao e views), titulo mais completo desempata.
  const escolhida = certeza
    ? [primeiro, ...duplicatas].sort((a, b) =>
        (Number(b.canalOficial) - Number(a.canalOficial)) ||
        (b.pontos - a.pontos) ||
        (tokensSignificativos(b.titulo).length - tokensSignificativos(a.titulo).length))[0]
    : null;
  return { certeza, escolhida, opcoes, pontuados };
}

// Busca musica por nome: descobre o videoId; quem gera o MP3 e a API
// MP3 do env (consultarMp3YouTube), nunca outro conversor.
async function buscarMusica(nome) {
  const limpo = limparNome(nome);
  if (!limpo) return { precisaNome: true, opcoes: [] };
  let resultados;
  try {
    ({ resultados } = await midia.buscarYoutubePorNome(limpo));
  } catch (e) {
    return { erroBusca: true, erro: 'A busca de musica falhou agora. Tenta de novo daqui a pouco. 🤨', opcoes: [] };
  }
  const decisao = decidirMusica(limpo, resultados);
  return { ...decisao, termo: limpo };
}

// Busca opcoes de video no YouTube a partir do nome informado
async function buscarVideo(nome) {
  const limpo = limparNome(nome);
  if (!limpo) return { precisaNome: true, opcoes: [] };
  try {
    const { resultados } = await midia.buscarYoutubePorNome(limpo);
    return { opcoes: pontuarResultados(limpo, resultados).filter((r) => !r.excluido).slice(0, 3) };
  } catch (e) {
    return { erroBusca: true, opcoes: [] };
  }
}

// Coleta chaves TAVILY_API_KEY_1, TAVILY_API_KEY_2... em ordem sem duplicar
function obterChavesTavily() {
  const chaves = []; // Lista ordenada de chaves
  const numeradas = Object.keys(process.env)
    .filter((k) => /^TAVILY_API_KEY_\d+$/i.test(k))
    .sort((a, b) => {
      const na = Number(a.match(/\d+/)[0]); // Numero da variavel A
      const nb = Number(b.match(/\d+/)[0]); // Numero da variavel B
      return na - nb; // Ordena numericamente
    });

  for (const nomeVar of numeradas) {
    const val = String(process.env[nomeVar] || '').trim(); // Valor da chave
    if (val && !chaves.includes(val)) chaves.push(val); // Evita duplicatas
  }

  const base = String(process.env.TAVILY_API_KEY || '').trim(); // Fallback caso exista variavel unica
  if (base && !chaves.includes(base)) chaves.push(base); // Adiciona se nao estiver na lista

  return chaves; // Devolve chaves prontas para rotacao
}

// Deduplica resultados por URL normalizada e limita ao maximo permitido
function consolidarItens(listaAtual, novosItens, limite = MAX_TRECHOS_PROVA) {
  const mapa = new Set(listaAtual.map((item) => String(item.link || '').trim())); // Registra links ja incluidos
  const saida = listaAtual.slice(); // Copia lista atual
  for (const item of novosItens || []) {
    if (saida.length >= limite) break; // Respeita limite maximo de trechos
    const link = String(item && item.link ? item.link : '').trim(); // URL do item
    const trecho = cortarTrecho(item && item.trecho ? item.trecho : '', LIMITE_TRECHO); // Trecho no limite definido
    const titulo = String(item && item.titulo ? item.titulo : '').trim(); // Titulo do resultado
    if (!link || !trecho || mapa.has(link)) continue; // Ignora vazios ou duplicados
    mapa.add(link); // Marca link como adicionado
    saida.push({ titulo, trecho, link,
      ...(item.fonteOficial ? { fonteOficial: true, assunto: item.assunto || '' } : {}) });
  }
  return saida; // Retorna lista consolidada
}

// Busca factual com cascata de pastas de assuntos: tema com pasta
// propria (tecnologia, conscienciologia) consulta a FONTE PRINCIPAL
// oficial primeiro e para nela se trouxer base; assunto sem pasta, ou
// pasta que nao achou, desce pro ultimo degrau: assuntos/gerais
// (Tavily/DDG/Wikipedia em paralelo, teto ~3s/fonte). Consolida
// dedupe por link, max 3. deps injetavel pros testes.
async function buscarParaProvar(termo, limite = MAX_TRECHOS_PROVA, opcoes = {}) {
  const q = String(termo || '').trim();
  const maxItens = Math.min(Math.max(Number(limite) || MAX_TRECHOS_PROVA, 1), MAX_TRECHOS_PROVA);
  if (!q) return [];
  const timeoutMs = Number(opcoes.timeoutMs) > 0 ? Number(opcoes.timeoutMs) : 3000;
  const deps = opcoes.deps || {};
  const fnTavily = deps.buscarNoTavily || buscarNoTavily;
  const fnDdg = deps.buscarNoDuckDuckGo || buscarNoDuckDuckGo;
  const fnWiki = deps.buscarNaWikipedia || buscarNaWikipedia;
  const comTeto = (promessa) => Promise.race([
    Promise.resolve(promessa).catch(() => null),
    new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs))
  ]);
  const buscarTavilyComRotacao = async (consulta, extras = {}) => {
    for (const chave of obterChavesTavily()) {
      const res = await fnTavily(consulta, chave,
        { maxResultados: maxItens, timeoutMs, ...extras });
      if (res.itens && res.itens.length) return res.itens;
      if (!res.erroChave && !res.erroRede) return [];
    }
    return [];
  };

  // 1) Fonte principal do assunto (sites/registros oficiais dele).
  const fontePreferida = opcoes.fontePreferida ||
    assuntos.detectarAssunto(q, opcoes.contextoAssunto || {});
  if (fontePreferida) {
    const buscarNosDominios = async (consulta, dominios) => {
      const viaTavily = await buscarTavilyComRotacao(consulta,
        { includeDomains: dominios });
      if (viaTavily.length) return viaTavily;
      // Sem Tavily/base: DDG restrito aos dominios oficiais (site:).
      const filtro = dominios.map((d) => 'site:' + d).join(' OR ');
      const viaDdg = await fnDdg(consulta + ' (' + filtro + ')',
        { maxResultados: maxItens, timeoutMs });
      return (viaDdg || []).filter((item) => {
        try {
          const host = new URL(item.link).hostname.replace(/^www\./, '');
          return dominios.some((d) => host === d || host.endsWith('.' + d));
        } catch { return false; }
      });
    };
    const oficiais = await comTeto(assuntos.buscarFontePrincipal(fontePreferida, {
      timeoutMs, buscarNosDominios, getJson: deps.getJson
    }));
    if (oficiais && oficiais.length) {
      return consolidarItens([], oficiais, maxItens).slice(0, maxItens);
    }
    // Sem base oficial: segue a cascata geral abaixo, sem inventar.
  }

  // 2) Ultimo degrau: pasta de fontes gerais.
  const gerais = await assuntos.buscarFontesGerais(q, {
    timeoutMs,
    buscarTavily: (consulta) => buscarTavilyComRotacao(consulta),
    buscarDdg: (consulta) => fnDdg(consulta, { maxResultados: maxItens, timeoutMs }),
    buscarWiki: (consulta) => fnWiki(consulta, { maxResultados: maxItens, timeoutMs })
  });
  return consolidarItens([], gerais || [], maxItens).slice(0, maxItens);
}

// Interpreta escolha numerada/ordinal (1, 2, 3) ou pedido de nova busca quando a mensagem cita a pergunta do bot
function escolherOpcao(opcoes, resposta, ehRespostaMarcada) {
  const t = normalizarTexto(resposta); // Normaliza resposta
  const m = t.match(/\b([123])\b|primeira|segunda|terceira|primeiro|segundo|terceiro/); // Busca primeira opcao citada
  if (m) {
    const achado = m[0]; // Token encontrado
    let idx = -1; // Indice escolhido
    if (achado === '1' || achado.includes('primeir')) idx = 0; // Primeira opcao
    if (achado === '2' || achado.includes('segund')) idx = 1; // Segunda opcao
    if (achado === '3' || achado.includes('terceir')) idx = 2; // Terceira opcao
    if (idx >= 0 && opcoes[idx]) return { escolha: opcoes[idx] }; // Retorna item escolhido
    return null; // Indice fora da lista
  }
  const palavras = t.replace(/[^a-z0-9 ]/g, ' ').split(' ').filter(Boolean); // Separa palavras sem pontuacao
  if (
    palavras.includes('nenhum') ||
    palavras.includes('nenhuma') ||
    palavras.includes('outra') ||
    palavras.includes('outro') ||
    palavras.includes('nenhumas')
  ) {
    return { precisaNovaBusca: true }; // Pede nova busca quando nenhuma serve
  }
  if (t.includes('nao e essa') || t.includes('nenhuma dessas') || t.includes('nao e nenhuma')) {
    return { precisaNovaBusca: true }; // Pede nova busca para negativas diretas
  }
  return null; // Nao identificou acao valida
}

module.exports = {
  LIMITE_TRECHO,
  MAX_TRECHOS_PROVA,
  cortarTrecho,
  limparNome,
  extrairLink,
  decidirTipoPorTexto,
  pontuarResultados,
  decidirMusica,
  buscarMusica,
  buscarVideo,
  escolherOpcao,
  verificarLink,
  buscarParaProvar,
  buscarFatos: buscarParaProvar,
};
