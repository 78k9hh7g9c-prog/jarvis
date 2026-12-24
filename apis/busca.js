// apis/busca.js
// Modulo de busca de midia para download e busca factual em cadeia de fontes.

const midia = require('./midia'); // Busca no YouTube (so descobre o videoId; MP3 e da API MP3)
const http = require('http'); // Cliente HTTP nativo do Node.js
const https = require('https'); // Cliente HTTPS nativo do Node.js
const { LIMITE_TRECHO, cortarTrecho, buscarNoTavily } = require('./fontes/tavily'); // Fonte primaria Tavily
const { buscarNoDuckDuckGo } = require('./fontes/duckduckgo'); // Fonte complementar DuckDuckGo
const { buscarNaWikipedia } = require('./fontes/wikipedia'); // Fonte enciclopedica Wikipedia
const { validarUrlPublica, criarLookupFixo } = require('../servicos/urlSegura'); // Bloqueia SSRF (rede interna/localhost)

const MAX_TRECHOS_PROVA = 3; // Maximo de trechos retornados na busca factual

// Aguarda um intervalo em milissegundos antes de prosseguir
function dormir(ms) {
  return new Promise((r) => setTimeout(r, ms)); // Resolve apos ms milissegundos
}

// Remove acentos de uma string via decomposicao Unicode
function tirarAcento(t) {
  return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, ''); // Remove diacriticos
}

// Normaliza string para comparacoes simples sem acento e em minusculas
function normalizarTexto(t) {
  return tirarAcento(String(t || '')).toLowerCase().trim(); // Padroniza caixa e acentos
}

// Valida e formata URL HTTP/HTTPS de forma segura
function parsearUrlSegura(link) {
  if (!link) return null; // Link vazio nao e valido
  try {
    const u = new URL(String(link).trim()); // Tenta construir objeto URL
    if (u.protocol === 'http:' || u.protocol === 'https:') return u; // Aceita apenas HTTP e HTTPS
    return null; // Rejeita outros protocolos
  } catch {
    return null; // Rejeita URL malformada
  }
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
    'essa', 'esse', 'esta', 'este', 'musica', 'video', 'clipe', 'pfv', 'aqui',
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

// Verifica se uma URL responde com sucesso ou bloqueio esperado de bot (403/429/405).
// So conecta em destino publico validado (anti-SSRF); nao segue redirecionamento.
async function verificarLink(link) {
  const validacao = await validarUrlPublica(link); // Confere esquema, host e IPs resolvidos
  if (!validacao.ok) return false; // Rejeita URL invalida ou de rede interna sem conectar
  const url = validacao.url; // URL ja validada
  const lookup = criarLookupFixo(validacao.enderecos); // Conecta so nos IPs validados

  return new Promise((resolve) => {
    const lib = url.protocol === 'http:' ? http : https; // Seleciona modulo conforme esquema

    const tentar = (metodo, headers, jaTentouGet) => {
      const req = lib.request(url, { method: metodo, headers, timeout: 8000, lookup }, (res) => {
        const codigo = res.statusCode || 0; // Status HTTP
        res.resume(); // Descarta corpo para liberar socket
        if (codigo >= 200 && codigo < 400) return resolve(true); // Resposta valida
        if ([403, 429, 405].includes(codigo)) return resolve(true); // Bloqueio comum indica existencia
        if (metodo === 'HEAD' && !jaTentouGet) {
          return tentar('GET', { Range: 'bytes=0-0', 'User-Agent': 'Mozilla/5.0' }, true); // Tenta GET parcial de 1 byte
        }
        resolve(false); // Link indisponivel
      });
      req.on('timeout', () => {
        req.destroy(); // Destroi requisicao estourada
        if (metodo === 'HEAD' && !jaTentouGet) {
          tentar('GET', { Range: 'bytes=0-0', 'User-Agent': 'Mozilla/5.0' }, true); // Tenta GET no timeout do HEAD
        } else {
          resolve(false); // Timeout definitivo
        }
      });
      req.on('error', () => {
        if (metodo === 'HEAD' && !jaTentouGet) {
          tentar('GET', { Range: 'bytes=0-0', 'User-Agent': 'Mozilla/5.0' }, true); // Tenta GET no erro do HEAD
        } else {
          resolve(false); // Erro definitivo de rede
        }
      });
      req.end(); // Finaliza requisicao
    };

    tentar('HEAD', { 'User-Agent': 'Mozilla/5.0' }, false); // Inicia verificacao via HEAD
  });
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

// Resolve o fluxo de busca para download: valida link direto ou busca por nome
async function buscarLinkParaDownload(texto) {
  const link = extrairLink(texto);
  if (link) {
    const abre = await verificarLink(link);
    if (!abre) return { erro: 'Esse link nao abriu. Manda outro.' };
    return { link, tipo: decidirTipoPorTexto(texto, link), verificado: true };
  }
  const nome = limparNome(texto);
  if (!nome) return { precisaNome: true };
  const tipo = decidirTipoPorTexto(texto, '');
  if (tipo === 'musica') {
    const res = await buscarMusica(nome);
    if (res.erroBusca) return { erro: res.erro };
    if (res.certeza && res.escolhida) {
      return { link: res.escolhida.link, tipo, verificado: true, titulo: res.escolhida.titulo };
    }
    if (!res.opcoes.length) return { erro: 'Não achei por esse nome. Manda o nome certinho, com o artista se souber. 🤨' };
    return { precisaEscolha: true, opcoes: res.opcoes, tipo };
  }
  const res = await buscarVideo(nome);
  if (res.erroBusca) return { erro: 'A busca falhou agora. Tenta de novo daqui a pouco. 🙄' };
  if (!res.opcoes.length) return { erro: 'Nao achei.' };
  return { precisaEscolha: true, opcoes: res.opcoes, tipo };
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
    saida.push({ titulo, trecho, link }); // Acrescenta item padronizado
  }
  return saida; // Retorna lista consolidada
}

// Avalia se os resultados atuais ainda estao curtos ou insuficientes para o tema
function informacaoInsuficiente(itens) {
  if (!itens || !itens.length) return true; // Nenhum item encontrado
  const totalChars = itens.reduce((soma, item) => soma + String(item.trecho || '').length, 0); // Soma caracteres uteis
  return itens.length < 2 || totalChars < 350; // Considera curto quando ha menos de 2 trechos ou pouco texto total
}

// Indica se a consulta tem perfil enciclopedico/conceitual adequado para complementar na Wikipedia
function pareceConsultaEnciclopedica(consulta) {
  const t = normalizarTexto(consulta); // Normaliza consulta
  if (!t) return false; // Consulta vazia
  const gatilhos = [
    'quem e', 'quem foi', 'o que e', 'o que sao', 'historia de',
    'biografia', 'conceito', 'teoria', 'definicao', 'origem de'
  ]; // Padroes conceituais ou biograficos
  return gatilhos.some((g) => t.includes(g)) || t.split(/\s+/).length <= 4; // Avalia gatilhos ou termos curtos
}

// Executa busca factual em cadeia (Tavily com rotacao -> DuckDuckGo complementar -> Wikipedia quando cabivel)
async function buscarParaProvar(termo, limite = MAX_TRECHOS_PROVA) {
  const q = String(termo || '').trim(); // Limpa termo de busca
  const maxItens = Math.min(Math.max(Number(limite) || MAX_TRECHOS_PROVA, 1), MAX_TRECHOS_PROVA); // Garante teto de 3 trechos
  if (!q) return []; // Nunca inventa quando nao ha consulta

  const chavesTavily = obterChavesTavily(); // Carrega chaves Tavily em ordem
  let itens = []; // Trechos acumulados
  let houveErroTavily = false; // Indica falha de chave, cota ou rede no Tavily

  for (const chave of chavesTavily) {
    const resTavily = await buscarNoTavily(q, chave, { maxResultados: maxItens }); // Testa chave atual do Tavily
    if (resTavily.itens && resTavily.itens.length) {
      itens = consolidarItens(itens, resTavily.itens, maxItens); // Incorpora resultados validos do Tavily
      houveErroTavily = false; // Resposta util obtida
      break; // Para a rotacao de chaves ao obter sucesso
    }
    if (resTavily.erroChave || resTavily.erroRede) {
      houveErroTavily = true; // Marca falha para tentar proxima chave Tavily
      continue; // Tenta proxima chave do Tavily
    }
  }

  // DuckDuckGo entra apenas quando Tavily nao teve erro de chave/rede mas voltou vazio ou com pouca informacao
  if (!houveErroTavily && informacaoInsuficiente(itens)) {
    const ddgItens = await buscarNoDuckDuckGo(q, { maxResultados: maxItens }); // Consulta DuckDuckGo como reforco
    itens = consolidarItens(itens, ddgItens, maxItens); // Completa ate o limite de trechos
  }

  // Wikipedia complementa quando faltar conteudo e o termo tiver perfil enciclopedico
  if (informacaoInsuficiente(itens) && pareceConsultaEnciclopedica(q)) {
    const wikiItens = await buscarNaWikipedia(q, { maxResultados: maxItens }); // Consulta Wikipedia
    itens = consolidarItens(itens, wikiItens, maxItens); // Completa ate o limite de trechos
  }

  return itens.slice(0, maxItens); // Retorna no maximo 3 trechos { titulo, trecho, link }
}

// Mantem compatibilidade devolvendo apenas links verificados a partir da busca factual
async function buscarLinksParaProvar(termo, limite = 2) {
  const q = limparNome(termo) || String(termo || '').trim(); // Limpa consulta
  if (!q) return { links: [] }; // Sem termo retorna vazio

  const tentar = async (tentativa) => {
    const itens = await buscarParaProvar(q, Math.min(Math.max(Number(limite) || 2, 1), MAX_TRECHOS_PROVA)); // Busca trechos com fonte
    const verificados = []; // Links validados
    for (const item of itens) {
      if (verificados.length >= limite) break; // Respeita limite pedido
      const ok = await verificarLink(item.link); // Confirma acessibilidade do link
      if (ok && !verificados.includes(item.link)) verificados.push(item.link); // Adiciona link verificado
    }
    if (!verificados.length && tentativa === 1) {
      await dormir(2000); // Aguarda 2s para unica repeticao
      return tentar(2); // Repete uma vez
    }
    return { links: verificados }; // Devolve links verificados
  };

  return tentar(1); // Executa primeira tentativa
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
  buscarLinkParaDownload,
  escolherOpcao,
  verificarLink,
  buscarParaProvar,
  buscarFatos: buscarParaProvar,
  buscarLinksParaProvar
};
