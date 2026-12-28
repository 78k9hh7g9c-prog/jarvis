// servicos/epub-texto.js
// Extracao de EPUB sem dependencia: EPUB e um ZIP com XHTML dentro.
// Le o diretorio central do ZIP em memoria (nunca escreve em disco,
// entao zip slip nao tem onde pousar; mesmo assim nome com ../ ou
// caminho absoluto e recusado), segue container.xml -> OPF ->
// spine, pega titulos do sumario (nav do EPUB3 ou NCX do EPUB2) e
// devolve texto limpo com cabecalho "Capitulo N - Titulo" por
// capitulo, no mesmo formato que o PDF entrega pra leitura/resumo.
// DRM/criptografia: avisa honesto, nao tenta quebrar.

const zlib = require('zlib');
const { normalizarFrase } = require('../core/texto');

const MAX_ENTRADAS = 2000;
const MAX_TOTAL_DESCOMPRIMIDO = 60 * 1024 * 1024; // livro de texto cabe folgado
const MAX_ENTRADA_DESCOMPRIMIDA = 12 * 1024 * 1024;
const MAX_TEXTO = 2000000;

// Tetos anti EPUB-bomba valem pelo tamanho REAL descomprimido,
// nunca pelo declarado no diretorio central (que pode mentir pra
// baixo): o inflate recebe maxOutputLength = menor entre o teto
// da entrada e o que resta do teto total, e o contador soma o que
// realmente saiu. Declarado so serve de pre-checagem barata.
function limitesEpub(opcoes) {
  const o = opcoes || {};
  const positivo = (valor, padrao) =>
    Number.isFinite(valor) && valor > 0 ? Math.floor(valor) : padrao;
  return {
    maxEntradas: positivo(o.maxEntradas, MAX_ENTRADAS),
    maxTotalDescomprimido: positivo(o.maxTotalDescomprimido, MAX_TOTAL_DESCOMPRIMIDO),
    maxEntradaDescomprimida: positivo(o.maxEntradaDescomprimida, MAX_ENTRADA_DESCOMPRIMIDA)
  };
}

// --- ZIP em memoria (store + deflate, o que EPUB usa) ---

function nomeSeguro(nome) {
  const n = String(nome || '');
  if (!n || n.startsWith('/') || n.startsWith('\\') || /^[a-zA-Z]:/.test(n)) return false;
  return !n.split(/[\\/]/).includes('..');
}

// Le o diretorio central: nome -> {metodo, flags, tamanho, offsetLocal}
function lerDiretorioZip(buf, limites = limitesEpub()) {
  // End of central directory: assinatura PK\x05\x06, procura do fim.
  let eocd = -1;
  const inicioBusca = Math.max(0, buf.length - 22 - 65536);
  for (let i = buf.length - 22; i >= inicioBusca; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const total = buf.readUInt16LE(eocd + 10);
  let pos = buf.readUInt32LE(eocd + 16);
  if (total > limites.maxEntradas) return { erro: 'arquivo_grande_demais' };
  const entradas = new Map();
  let somaDescomprimido = 0;
  for (let i = 0; i < total; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) return null;
    const flags = buf.readUInt16LE(pos + 8);
    const metodo = buf.readUInt16LE(pos + 10);
    const tamanhoComprimido = buf.readUInt32LE(pos + 20);
    const tamanho = buf.readUInt32LE(pos + 24);
    const tamNome = buf.readUInt16LE(pos + 28);
    const tamExtra = buf.readUInt16LE(pos + 30);
    const tamComentario = buf.readUInt16LE(pos + 32);
    const offsetLocal = buf.readUInt32LE(pos + 42);
    const nome = buf.slice(pos + 46, pos + 46 + tamNome).toString('utf8');
    pos += 46 + tamNome + tamExtra + tamComentario;
    if (!nome || nome.endsWith('/')) continue;
    if (!nomeSeguro(nome)) return { erro: 'epub_invalido' };
    if (tamanho > limites.maxEntradaDescomprimida) {
      // Imagem gigante dentro nao impede ler o texto; so nao abre.
      entradas.set(nome, { metodo, flags, tamanho, tamanhoComprimido, offsetLocal, grande: true });
      continue;
    }
    somaDescomprimido += tamanho;
    if (somaDescomprimido > limites.maxTotalDescomprimido) return { erro: 'arquivo_grande_demais' };
    entradas.set(nome, { metodo, flags, tamanho, tamanhoComprimido, offsetLocal });
  }
  return { entradas };
}

// Le uma entrada contando o tamanho REAL: orcamento.restante e o
// que ainda cabe no teto total. Devolve Buffer, {criptografado},
// {grande: true} (entrada sozinha acima do teto por entrada: pula
// ela, como ja acontecia com declarado gigante), {grandeDemais:
// true} (estourou o teto TOTAL real: livro recusado) ou null.
function lerEntrada(buf, entrada, orcamento) {
  if (!entrada || entrada.grande) return null;
  if (entrada.flags & 0x1) return { criptografado: true }; // bit 0: encrypted
  const pos = entrada.offsetLocal;
  if (pos + 30 > buf.length || buf.readUInt32LE(pos) !== 0x04034b50) return null;
  const tamNome = buf.readUInt16LE(pos + 26);
  const tamExtra = buf.readUInt16LE(pos + 28);
  const inicio = pos + 30 + tamNome + tamExtra;
  if (inicio > buf.length) return null;
  const dados = buf.slice(inicio, inicio + entrada.tamanhoComprimido);
  if (dados.length < entrada.tamanhoComprimido) return null; // truncado
  const restante = orcamento ? orcamento.restante : MAX_TOTAL_DESCOMPRIMIDO;
  const maxEntrada = orcamento ? orcamento.maxEntrada : MAX_ENTRADA_DESCOMPRIMIDA;
  const teto = Math.min(maxEntrada, restante);
  const estourou = () => (restante <= maxEntrada
    ? { grandeDemais: true } : { grande: true });
  try {
    if (entrada.metodo === 0) {
      // Store: o real e o que esta gravado, nao o declarado.
      return dados.length <= teto ? dados : estourou();
    }
    if (entrada.metodo === 8) {
      if (teto <= 0) return { grandeDemais: true };
      // maxOutputLength barra durante o inflate: declarado mentindo
      // pra baixo nao deixa a saida real passar do teto.
      return zlib.inflateRawSync(dados, { maxOutputLength: teto });
    }
  } catch (erro) {
    if (erro && erro.code === 'ERR_BUFFER_TOO_LARGE') return estourou();
    return null;
  }
  return null; // metodo exotico: nao le, sem inventar
}

// --- XML/XHTML enxuto (regex, sem parser pesado) ---

function decodificarEntidades(texto) {
  return String(texto || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => {
      const c = parseInt(n, 16);
      return c > 31 && c < 0x110000 ? String.fromCodePoint(c) : ' ';
    })
    .replace(/&#(\d+);/g, (m, n) => {
      const c = Number(n);
      return c > 31 && c < 0x110000 ? String.fromCodePoint(c) : ' ';
    });
}

function atributo(tag, nome) {
  const m = String(tag || '').match(new RegExp('\\b' + nome + '\\s*=\\s*"([^"]*)"', 'i')) ||
    String(tag || '').match(new RegExp("\\b" + nome + "\\s*=\\s*'([^']*)'", 'i'));
  return m ? decodificarEntidades(m[1]) : '';
}

// XHTML -> texto: titulo de capitulo e paragrafo viram linha propria.
function xhtmlParaTexto(xhtml) {
  return decodificarEntidades(String(xhtml || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<head[\s\S]*?<\/head>/gi, ' ')
    .replace(/<\/(p|div|section|article|h1|h2|h3|h4|h5|h6|li|tr|blockquote|title)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .replace(/[ \t]+/g, ' ')
    .split('\n').map((l) => l.trim()).filter(Boolean).join('\n')
    .trim();
}

function primeiroTitulo(xhtml) {
  const m = String(xhtml || '').match(/<h[12][^>]*>([\s\S]*?)<\/h[12]>/i) ||
    String(xhtml || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!m) return '';
  return xhtmlParaTexto(m[1]).replace(/\s+/g, ' ').trim().slice(0, 140);
}

// Resolve href relativo a pasta do OPF, sem sair da raiz do zip.
function resolverCaminho(pastaBase, href) {
  let alvo = String(href || '').split('#')[0].trim();
  try { alvo = decodeURIComponent(alvo); } catch {}
  if (!alvo) return '';
  const partes = (pastaBase ? pastaBase.split('/') : []).concat(alvo.split('/'));
  const saida = [];
  for (const parte of partes) {
    if (!parte || parte === '.') continue;
    if (parte === '..') { saida.pop(); continue; }
    saida.push(parte);
  }
  return saida.join('/');
}

function normalizarTitulo(titulo) {
  return normalizarFrase(titulo);
}

// Frente/fundo do livro nao conta como capitulo numerado.
const NAO_CAPITULO = /^(capa|cover|sumario|indice|contents|table of contents|folha de rosto|title page|copyright|creditos|ficha catalografica|dedicatoria|epigrafe|agradecimentos|prefacio|apresentacao|nota do autor|nota da editora|sobre o autor|sobre a autora|referencias|bibliografia|glossario|apendice|posfacio|colofon|landmarks|guia|guide)\b/;

function numeroExplicito(titulo) {
  const t = normalizarTitulo(titulo);
  const m = t.match(/^capitulo\s+(\d{1,3})\b/) || t.match(/^(\d{1,3})[.\s-]/);
  return m ? parseInt(m[1], 10) : 0;
}

// Sumario: nav (EPUB3) ou NCX (EPUB2) -> caminho do arquivo -> titulo.
function titulosDoSumario(lerTexto, manifesto, pastaOpf) {
  const titulos = new Map();
  const registrar = (href, titulo, pasta) => {
    const caminho = resolverCaminho(pasta, href);
    const limpo = String(titulo || '').replace(/\s+/g, ' ').trim();
    if (caminho && limpo && !titulos.has(caminho)) titulos.set(caminho, limpo.slice(0, 140));
  };
  for (const item of manifesto.values()) {
    const ehNav = /\bnav\b/.test(item.properties || '');
    const ehNcx = /ncx/i.test(item.mediaType || '') || /\.ncx$/i.test(item.href || '');
    if (!ehNav && !ehNcx) continue;
    const caminho = resolverCaminho(pastaOpf, item.href);
    const conteudo = lerTexto(caminho);
    if (!conteudo) continue;
    const pasta = caminho.includes('/') ? caminho.slice(0, caminho.lastIndexOf('/')) : '';
    if (ehNav) {
      // So o nav de sumario (epub:type="toc"), nao landmarks/paginas.
      const navs = conteudo.match(/<nav\b[^>]*>[\s\S]*?<\/nav>/gi) || [conteudo];
      const navToc = navs.find((n) => /epub:type\s*=\s*"[^"]*\btoc\b/i.test(n)) || navs[0];
      for (const m of navToc.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
        registrar(atributo(m[1], 'href'), xhtmlParaTexto(m[2]), pasta);
      }
    } else {
      for (const m of conteudo.matchAll(/<navPoint\b[^>]*>([\s\S]*?)<\/navPoint>/gi)) {
        const texto = (m[1].match(/<text[^>]*>([\s\S]*?)<\/text>/i) || [])[1] || '';
        const src = atributo((m[1].match(/<content\b([^>]*)\/?>/i) || [])[1] || '', 'src');
        registrar(src, xhtmlParaTexto(texto), pasta);
      }
    }
    if (titulos.size) break;
  }
  return titulos;
}

// EPUB -> { ok, texto, titulo, autor, outline, capitulos, metricas }
// ou { ok:false, motivo: epub_invalido|epub_drm|epub_sem_texto|arquivo_grande_demais }
function extrairEpub(buffer, opcoes) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (buf.length < 100 || buf.slice(0, 2).toString('latin1') !== 'PK') {
    return { ok: false, motivo: 'epub_invalido' };
  }
  const limites = limitesEpub(opcoes);
  const diretorio = lerDiretorioZip(buf, limites);
  if (!diretorio) return { ok: false, motivo: 'epub_invalido' };
  if (diretorio.erro) return { ok: false, motivo: diretorio.erro };
  const entradas = diretorio.entradas;

  // Orcamento do tamanho REAL descomprimido + cache por caminho:
  // a mesma entrada (nav que tambem e capitulo, capitulo repetido)
  // descomprime e conta uma vez so.
  const orcamento = {
    restante: limites.maxTotalDescomprimido,
    maxEntrada: limites.maxEntradaDescomprimida
  };
  const cache = new Map();
  let estourouTotal = false;
  const lerDados = (caminho) => {
    if (cache.has(caminho)) return cache.get(caminho);
    // Total real ja estourou: nao segue inflando entrada nova
    // (ex.: dezenas de nav-bomba no manifesto) ate conferir a flag.
    if (estourouTotal) return { grandeDemais: true };
    const dados = lerEntrada(buf, entradas.get(caminho), orcamento);
    if (Buffer.isBuffer(dados)) orcamento.restante -= dados.length;
    if (dados && dados.grandeDemais) estourouTotal = true;
    cache.set(caminho, dados);
    return dados;
  };
  const lerTexto = (caminho) => {
    const dados = lerDados(caminho);
    if (!dados || !Buffer.isBuffer(dados)) return '';
    return dados.toString('utf8');
  };

  // DRM: encryption.xml com algoritmo que nao seja ofuscacao de
  // fonte embutida (essa nao impede ler o texto).
  const encryption = lerTexto('META-INF/encryption.xml');
  if (encryption) {
    const algoritmos = [...encryption.matchAll(/Algorithm\s*=\s*"([^"]+)"/gi)].map((m) => m[1]);
    const soFonte = algoritmos.length && algoritmos.every((a) =>
      /embedding|font/i.test(a));
    if (algoritmos.length && !soFonte) return { ok: false, motivo: 'epub_drm' };
  }

  if (estourouTotal) return { ok: false, motivo: 'arquivo_grande_demais' };
  const container = lerTexto('META-INF/container.xml');
  const rootfile = atributo((container.match(/<rootfile\b([^>]*)\/?>/i) || [])[1] || '', 'full-path');
  if (!rootfile || !nomeSeguro(rootfile)) return { ok: false, motivo: 'epub_invalido' };
  const opf = lerTexto(rootfile);
  if (estourouTotal) return { ok: false, motivo: 'arquivo_grande_demais' };
  if (!opf) return { ok: false, motivo: 'epub_invalido' };
  const pastaOpf = rootfile.includes('/') ? rootfile.slice(0, rootfile.lastIndexOf('/')) : '';

  const tituloLivro = xhtmlParaTexto((opf.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i) || [])[1] || '');
  const autor = xhtmlParaTexto((opf.match(/<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/i) || [])[1] || '');

  const manifesto = new Map();
  for (const m of opf.matchAll(/<item\b([^>]*)\/?>/gi)) {
    const id = atributo(m[1], 'id');
    if (!id) continue;
    manifesto.set(id, {
      href: atributo(m[1], 'href'),
      mediaType: atributo(m[1], 'media-type'),
      properties: atributo(m[1], 'properties')
    });
  }
  const spine = [];
  for (const m of opf.matchAll(/<itemref\b([^>]*)\/?>/gi)) {
    if (/linear\s*=\s*"no"/i.test(m[1])) continue;
    const item = manifesto.get(atributo(m[1], 'idref'));
    if (item && /xhtml|html|xml/i.test(item.mediaType || item.href)) spine.push(item);
  }
  if (!spine.length) return { ok: false, motivo: 'epub_invalido' };

  const titulosSumario = titulosDoSumario(lerTexto, manifesto, pastaOpf);
  if (estourouTotal) return { ok: false, motivo: 'arquivo_grande_demais' };

  const secoes = [];
  let proximoNumero = 1;
  // Capitulo repetido no spine (mesmo caminho, mesmo via href
  // disfarcado ./cap.xhtml ou sub/../cap.xhtml) entra uma vez so:
  // nao descomprime nem duplica o texto milhares de vezes.
  const caminhosVistos = new Set();
  for (const item of spine) {
    const caminho = resolverCaminho(pastaOpf, item.href);
    if (!caminho || caminhosVistos.has(caminho)) continue;
    caminhosVistos.add(caminho);
    const dados = lerDados(caminho);
    if (dados && dados.criptografado) return { ok: false, motivo: 'epub_drm' };
    if (dados && dados.grandeDemais) return { ok: false, motivo: 'arquivo_grande_demais' };
    if (!dados || !Buffer.isBuffer(dados)) continue;
    const xhtml = dados.toString('utf8');
    let corpo = xhtmlParaTexto(xhtml);
    if (!corpo) continue;
    const titulo = titulosSumario.get(caminho) || primeiroTitulo(xhtml) || '';
    // Titulo repetido como primeira linha do corpo sai (volta como
    // cabecalho padrao logo abaixo, sem duplicar na leitura).
    const linhas = corpo.split('\n');
    if (titulo && normalizarTitulo(linhas[0]) === normalizarTitulo(titulo)) {
      corpo = linhas.slice(1).join('\n').trim();
    }
    if (!corpo) continue;
    const explicito = numeroExplicito(titulo);
    const ehCapitulo = explicito > 0 ||
      (titulo && !NAO_CAPITULO.test(normalizarTitulo(titulo)) && corpo.length >= 80);
    let numero = 0;
    if (ehCapitulo) {
      numero = explicito || proximoNumero;
      proximoNumero = Math.max(proximoNumero, numero + 1);
    }
    secoes.push({ titulo, numero, corpo });
  }
  if (!secoes.length) return { ok: false, motivo: 'epub_sem_texto' };

  const outline = [];
  const capitulos = [];
  const partesTexto = [];
  for (const secao of secoes) {
    let cabecalho = '';
    if (secao.numero) {
      const resto = secao.titulo.replace(/^cap[ií]tulo\s+\d+\s*[-–—:.]?\s*/i, '').trim();
      cabecalho = 'Capítulo ' + secao.numero + (resto ? ' - ' + resto : '');
      capitulos.push({ numero: secao.numero, titulo: cabecalho });
    } else if (secao.titulo) {
      cabecalho = secao.titulo;
    }
    if (cabecalho) outline.push(cabecalho);
    partesTexto.push((cabecalho ? cabecalho + '\n' : '') + secao.corpo);
  }
  const texto = partesTexto.join('\n\n').slice(0, MAX_TEXTO).trim();
  if (texto.length < 180) return { ok: false, motivo: 'epub_sem_texto' };
  const palavras = texto.split(/\s+/).filter(Boolean).length;
  return {
    ok: true,
    texto,
    titulo: tituloLivro,
    autor,
    outline,
    capitulos,
    metricas: {
      paginas: Math.max(1, Math.ceil(palavras / 450)), // estimada, EPUB nao tem pagina fixa
      capitulos: capitulos.length,
      charsLegiveis: texto.length,
      charsIlegiveis: 0,
      modo: 'epub'
    }
  };
}

module.exports = {
  extrairEpub,
  xhtmlParaTexto,
  nomeSeguro,
  MAX_ENTRADAS,
  MAX_TOTAL_DESCOMPRIMIDO,
  MAX_ENTRADA_DESCOMPRIMIDA,
  MAX_TEXTO
};
