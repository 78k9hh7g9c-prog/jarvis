// servicos/busca-midia.js
// Busca de midia para download: musica/video por nome (descobre o
// videoId; quem gera o MP3 e a API MP3 do env), certeza/opcoes e
// limpeza do termo pedido. Busca factual mora em
// assuntos/busca-factual.js.
// O trio de decisao de download (extrairLink, ehMusica/ehVideo,
// decidirTipo) mora SO aqui (item 4 das duplicacoes): downloads.js
// importa, com opcao explicita onde a diferenca e intencional.

const midia = require('../apis/midia/index'); // Busca no YouTube (so descobre o videoId; MP3 e da API MP3)

const { normalizarTexto } = require('../core/texto'); // Familia normalizar mora em core/texto.js
const { ERRO_BUSCA_MUSICA } = require('../core/conversa/mensagens'); // Mensagens prontas num lugar so

// Primeira URL http/https do texto, sem pontuacao/aspas grudadas no
// fim nem fechamento de parenteses/colchete/chave colado nela.
function acharLink(s) {
  const m = String(s || '').match(/https?:\/\/[^\s\)\]\}>"]+/i); // Procura primeira URL no texto
  if (!m) return ''; // Retorna vazio se nao houver link
  return m[0].replace(/[.,;!?\)\]"']+$/, ''); // Remove sinais finais grudados
}

// A mensagem inteira e so uma URL?
function ehSoLink(texto) {
  return /^https?:\/\/[^\s\)\]\}>"]+$/i.test(String(texto || '').trim());
}

// Pedido explicito de baixar ("baixa", "download", "faz o download").
function temPedidoBaixar(texto) {
  const t = String(texto || '').toLowerCase(); // Normaliza o texto para minusculas
  return (
    /\b(baixa|baixar|baixe|baixem|download)\b/i.test(t) || // Detecta verbos/palavras de download
    t.includes('faz o download') // Detecta expressao equivalente a baixar
  );
}

// Qual link usar. Padrao: primeiro link do texto, depois o do texto
// citado (opcoes.textoCitado), sem exigir pedido nenhum — quem chama
// ja decidiu que quer o link (resumo, verificar link, fluxo de
// download ja gated). Com opcoes.exigirPedidoBaixar, e a porta do
// download: mensagem so-link vale; senao, sem "baixa" no texto atual
// nao extrai nada, nem do citado.
function extrairLink(texto, opcoes = {}) {
  const limpo = String(texto || '').trim(); // Remove espacos nas pontas do texto principal
  if (opcoes.exigirPedidoBaixar) {
    if (ehSoLink(limpo)) return acharLink(limpo); // So link e pedido por si
    if (!temPedidoBaixar(limpo)) return ''; // Sem pedido de baixar, nao extrai link para download
  }
  return acharLink(limpo) || acharLink(opcoes.textoCitado) || ''; // Prioriza link da mensagem atual, depois do citado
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

// Pediu audio/musica? "som" solto conta ("baixa o som disso" e
// audio, nao pergunta de formato); "so o som" ja cai no mesmo termo.
// URL nao e intencao: "/reel/" ou "/musica/" dentro do link nao
// contam como sinal (print 2027-01-01: "baixa musica <reel>" virava
// ambiguo e nao baixava nada). Sinal so fora da URL.
function semUrls(texto) {
  return String(texto || '').replace(/https?:\/\/\S+/gi, ' ');
}

function ehMusica(texto) {
  const t = normalizarTexto(semUrls(texto)); // Minusculas sem acento: musica/audio casam com e sem acento
  return /\b(musica|mp3|audio|som)\b/.test(t); // Checa termos de audio com fronteira de palavra
}

// Pediu video, ou o link ja e formato de video (Shorts e video,
// nao pergunta de formato; "baixa a musica <shorts>" continua
// ambiguo porque os dois sinais aparecem).
function ehVideo(texto, link = '') {
  const t = normalizarTexto(semUrls(texto)); // Minusculas sem acento: video casa com e sem acento
  const temShortNaUrl = /youtube\.com\/shorts\//i.test(String(link || '')); // Checa se a URL e um YouTube Shorts
  return /\b(video|mp4|clipe|reel|reels|shorts)\b/.test(t) || temShortNaUrl;
}

// Tipo desejado ('musica', 'video' ou 'ambiguo'): sinal explicito
// manda; sem sinal, so link de video do YouTube de verdade (ID
// valido) pergunta o formato — playlist/pagina com "youtube" no
// caminho nao e video baixavel nos dois formatos. Resto e video.
function decidirTipo(texto, link) {
  const musica = ehMusica(texto); // Verifica intencao de musica
  const video = ehVideo(texto, link); // Verifica intencao de video
  if (musica && !video) return 'musica'; // So musica -> retorna 'musica'
  if (video && !musica) return 'video'; // So video -> retorna 'video'
  if (musica && video) return 'ambiguo'; // Ambos pedidos juntos -> ambiguo
  if (midia.extrairIdYouTube(link)) return 'ambiguo'; // Link do YouTube sem tipo explicito -> pede escolha
  return 'video'; // Padrao para outras midias sociais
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
    return { erroBusca: true, erro: ERRO_BUSCA_MUSICA, opcoes: [] };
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
  limparNome,
  extrairLink,
  ehSoLink,
  temPedidoBaixar,
  ehMusica,
  ehVideo,
  decidirTipo,
  decidirTipoPorTexto: decidirTipo, // Nome antigo do fluxo por nome; mesma funcao, sem copia
  pontuarResultados,
  decidirMusica,
  buscarMusica,
  buscarVideo,
  escolherOpcao,
};
