// apis/busca.js
// Modulo de busca de midia para download e busca factual em cadeia de fontes.

const { execFile } = require('child_process'); // Executa binarios externos como yt-dlp sem abrir shell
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
    'baixa', 'baixar', 'baixe', 'baixem', 'pega', 'pegar',
    'essa', 'esse', 'esta', 'este', 'musica', 'video', 'clipe', 'pfv', 'aqui'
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

// Busca ate 3 resultados no YouTube via yt-dlp com nova tentativa apos 2s em caso de falha
function buscarNoYoutube3(termo) {
  return new Promise((resolve) => {
    const tentar = (tentativa) => {
      execFile('yt-dlp', ['ytsearch3:' + termo, '--print', '%(id)s|%(title)s'], { timeout: 30000 }, async (erro, saida, saidaErro) => {
        if (!erro && saida) {
          const linhas = String(saida).split('\n').map((l) => l.trim()).filter(Boolean); // Separa linhas da saida
          const opcoes = linhas.slice(0, 3).map((linha) => {
            const partes = linha.split('|'); // Separa id e titulo
            const id = partes[0] || ''; // ID do video
            const titulo = partes.slice(1).join('|') || ''; // Preserva possiveis pipes no titulo
            return {
              id,
              titulo,
              link: 'https://www.youtube.com/watch?v=' + id,
              verificado: true
            };
          }).filter((o) => o.id); // Garante ID valido
          if (!opcoes.length && tentativa === 1) {
            await dormir(2000); // Aguarda 2 segundos antes de tentar de novo
            return tentar(2);
          }
          return resolve({ opcoes }); // Retorna ate 3 opcoes
        }
        const textoErro = String(saidaErro || '') + String(erro || ''); // Junta mensagens de erro
        const naoInstalado = textoErro.includes('ENOENT') || textoErro.includes('not found'); // Detecta ausencia do yt-dlp
        const podeSerDesatualizado = textoErro.toLowerCase().includes('update') ||
          textoErro.includes('nsig') ||
          textoErro.includes('Unable to extract') ||
          textoErro.includes('Unsupported'); // Detecta necessidade de atualizar yt-dlp
        if (tentativa === 1) {
          await dormir(2000); // Aguarda 2 segundos para segunda tentativa
          return tentar(2);
        }
        resolve({ opcoes: [], precisaAtualizarYtDlp: podeSerDesatualizado, naoInstalado }); // Falha definitiva
      });
    };
    tentar(1); // Inicia primeira tentativa
  });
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

// Busca opcoes de musica no YouTube a partir do nome informado
async function buscarMusica(nome) {
  const limpo = limparNome(nome); // Limpa termo musical
  if (!limpo) return { precisaNome: true, opcoes: [] }; // Solicita nome se vazio
  return buscarNoYoutube3(limpo + ' musica'); // Consulta no YouTube
}

// Busca opcoes de video no YouTube a partir do nome informado
async function buscarVideo(nome) {
  const limpo = limparNome(nome); // Limpa termo de video
  if (!limpo) return { precisaNome: true, opcoes: [] }; // Solicita nome se vazio
  return buscarNoYoutube3(limpo); // Consulta no YouTube
}

// Resolve o fluxo de busca para download: valida link direto ou busca ate 3 opcoes por nome
async function buscarLinkParaDownload(texto) {
  const link = extrairLink(texto); // Tenta extrair URL direta
  if (link) {
    const abre = await verificarLink(link); // Confirma acessibilidade do link
    if (!abre) return { erro: 'Esse link nao abriu. Manda outro.' }; // Retorna erro se link falhar
    return { link, tipo: decidirTipoPorTexto(texto, link), verificado: true }; // Retorna link validado
  }
  const nome = limparNome(texto); // Extrai termo de busca
  if (!nome) return { precisaNome: true }; // Solicita nome quando nao ha link nem termo
  const tipo = decidirTipoPorTexto(texto, ''); // Identifica tipo desejado
  const res = await buscarNoYoutube3(tipo === 'musica' ? nome + ' musica' : nome); // Busca ate 3 opcoes
  if (res.naoInstalado) return { erro: 'yt-dlp nao instalado.' }; // Binario ausente
  if (res.precisaAtualizarYtDlp) return { precisaAtualizarYtDlp: true }; // Binario desatualizado
  if (!res.opcoes || !res.opcoes.length) return { erro: 'Nao achei.' }; // Nenhum resultado
  return { precisaEscolha: true, opcoes: res.opcoes, tipo }; // Devolve opcoes para selecao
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
  if (!ehRespostaMarcada) return null; // So considera se a pessoa marcou a pergunta do bot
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
  buscarMusica,
  buscarVideo,
  buscarLinkParaDownload,
  escolherOpcao,
  verificarLink,
  buscarParaProvar,
  buscarFatos: buscarParaProvar,
  buscarLinksParaProvar
};
