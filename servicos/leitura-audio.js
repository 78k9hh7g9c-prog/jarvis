// servicos/leitura-audio.js
// Leitura em audio: texto -> partes falaveis de ate 10 min -> MP3 por
// parte (apis/voz). Zero token de conversa: le o texto direto, sem o
// modelo no meio. Trecho ilegivel e pulado e contado, nunca inventa
// palavra. Voz fora do ar: quem chama avisa em texto honesto.

const vozApi = require('../apis/voz');
const textoUtil = require('../core/texto');
const { interpretarConteudo } = require('./leitura-link');
// Livro grande (manual ilustrado 52MB, print Lu 2026-12-27): teto
// proprio da leitura, bem acima do teto de link/resumo.
const LIMITE_BYTES_LIVRO = 100 * 1024 * 1024;
const { localizarSecao, extrairTitulosDoTexto, detectarPedidoSecao } = require('./resumo-estudo');

// Modelo da Lu: parte de ate 10 min (~1400 palavras ~ 9000 chars),
// agrupando PAGINAS INTEIRAS; pagina gigante (>2800 palavras) divide.
const TETO_PARTE_CHARS = 9000;
const PALAVRAS_POR_AUDIO = 1400;
const PALAVRAS_PAGINA_GIGANTE = 2800;
// A voz aceita melhor trechos menores por pedido; MP3 concatena.
const TETO_PEDIDO_VOZ = 1200;
const TETO_LIVRO_CHARS = 2000000;

// Limpa o que nao se fala: emoji, markdown, link cru, cercas.
function limparParaFala(texto) {
  return String(texto || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-•*]\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/_([^_\n]+)_/g, '$1')
    .replace(/^\s*-{3,}\s*$/gm, ' ')
    .replace(/\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*/gu, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/ ([.,;:!?])/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Linha legivel pra fala: letra de verdade, nao simbolo de fonte
// codificada nem numero de pagina solto.
function linhaLegivel(linha) {
  const l = String(linha || '').trim();
  if (!l) return false;
  if (/^\d{1,4}$/.test(l)) return false;
  const letras = (l.match(/[A-Za-zÀ-ú]/g) || []).length;
  return letras >= 3 && letras / l.length >= 0.45;
}

// Prepara o texto do livro: pula linha ilegivel e conta quantas.
function prepararTextoLivro(texto) {
  const linhas = String(texto || '').split('\n');
  const boas = [];
  let puladas = 0;
  for (const linha of linhas) {
    if (!linha.trim()) { boas.push(''); continue; }
    if (linhaLegivel(linha)) boas.push(linha.trim());
    else puladas++;
  }
  return { texto: boas.join('\n').replace(/\n{3,}/g, '\n\n').trim(), linhasPuladas: puladas };
}

// Quebra em partes falaveis na fronteira de paragrafo/frase, nunca
// no meio da palavra. Parte gigante sem pontuacao quebra no espaco.
function quebrarEmPartes(texto, teto = TETO_PARTE_CHARS) {
  const limpo = limparParaFala(texto);
  if (!limpo) return [];
  const unidades = [];
  for (const paragrafo of limpo.split(/\n\s*\n/)) {
    const p = paragrafo.replace(/\s+/g, ' ').trim();
    if (!p) continue;
    if (p.length <= teto) { unidades.push(p); continue; }
    const frases = p.split(/(?<=[.!?…])\s+/).filter(Boolean);
    for (const frase of frases) {
      if (frase.length <= teto) { unidades.push(frase); continue; }
      let resto = frase;
      while (resto.length > teto) {
        let corte = resto.lastIndexOf(' ', teto);
        if (corte <= teto * 0.5) corte = teto;
        unidades.push(resto.slice(0, corte).trim());
        resto = resto.slice(corte).trim();
      }
      if (resto) unidades.push(resto);
    }
  }
  const partes = [];
  let atual = '';
  for (const unidade of unidades) {
    const candidato = atual ? atual + '\n\n' + unidade : unidade;
    if (candidato.length <= teto) { atual = candidato; continue; }
    if (atual) partes.push(atual);
    atual = unidade;
  }
  if (atual) partes.push(atual);
  return partes;
}

// Uma parte -> um MP3 (sub-trechos concatenados). sintetizar e
// injetavel pra teste; padrao e a voz do Edge.
async function gerarAudioDaParte(parte, opcoes = {}) {
  const sintetizar = opcoes.sintetizar || vozApi.sintetizar;
  const subTrechos = quebrarEmPartes(parte, TETO_PEDIDO_VOZ);
  const audios = [];
  for (const trecho of subTrechos) {
    audios.push(await sintetizar(trecho, opcoes));
  }
  if (!audios.length) throw new Error('parte sem texto falavel');
  return Buffer.concat(audios);
}

function contarPalavras(texto) {
  return String(texto || '').trim().split(/\s+/).filter(Boolean).length;
}

// Sem quebra de pagina real: estima paginas pelo total conhecido
// (ou ~450 palavras/pagina), cortando em paragrafo/frase perto do
// alvo. Marcado estimada pra legenda nao fingir precisao.
function estimarPaginas(texto, totalPaginas) {
  const palavras = contarPalavras(texto);
  const total = Math.max(1, totalPaginas || 0, Math.ceil(palavras / 450));
  if (total === 1) return [{ numero: 1, texto }];
  const alvo = texto.length / total;
  const paginas = [];
  let resto = texto;
  for (let numero = 1; numero < total && resto.length > alvo * 0.5; numero++) {
    let corte = resto.lastIndexOf('\n', Math.floor(alvo * 1.15));
    if (corte < alvo * 0.5) corte = resto.indexOf('\n', Math.floor(alvo * 0.85));
    if (corte < 0) corte = Math.floor(alvo);
    paginas.push({ numero, texto: resto.slice(0, corte).trim() });
    resto = resto.slice(corte).trim();
  }
  if (resto) paginas.push({ numero: paginas.length + 1, texto: resto });
  return paginas;
}

// PDF/documento -> livro guardavel: paginas (reais quando a
// extracao acha a arvore de paginas, estimadas marcadas quando
// nao), titulo e outline. Reusa a extracao de leitura-link.
function extrairLivro(buffer, opcoes = {}) {
  let buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (!buf.length) return { ok: false, motivo: 'vazio' };
  if (buf.length > (opcoes.limiteBytes || LIMITE_BYTES_LIVRO)) return { ok: false, motivo: 'arquivo_grande_demais' };
  const leitura = interpretarConteudo(buf, opcoes.mimetype || 'application/pdf', opcoes.nomeArquivo || 'livro.pdf');
  buf = null;
  if (!leitura.ok || !leitura.texto) return { ok: false, motivo: leitura.motivo || 'sem_texto' };
  const preparado = prepararTextoLivro(leitura.texto);
  if (preparado.texto.length < 200) return { ok: false, motivo: 'sem_texto_legivel' };
  let paginasTexto = [];
  let linhasPuladas = preparado.linhasPuladas;
  if (leitura.paginasReais && Array.isArray(leitura.paginasTexto) && leitura.paginasTexto.length) {
    linhasPuladas = 0;
    paginasTexto = leitura.paginasTexto.map((pagina) => {
      const prep = prepararTextoLivro(pagina.texto);
      linhasPuladas += prep.linhasPuladas;
      return { numero: pagina.numero, texto: prep.texto };
    });
  }
  const totalPaginas = (leitura.metricas && leitura.metricas.paginas) || paginasTexto.length || 0;
  if (!paginasTexto.length) paginasTexto = estimarPaginas(preparado.texto, totalPaginas);
  const texto = paginasTexto.map((p) => p.texto).join('\n').slice(0, TETO_LIVRO_CHARS);
  return {
    ok: true,
    nome: (leitura.titulo || '').trim() ||
      String(opcoes.nomeArquivo || 'livro').replace(/\.[^.]+$/, '').trim() || 'livro',
    formato: leitura.tipo || 'pdf',
    capitulos: Array.isArray(leitura.capitulos) ? leitura.capitulos : [],
    texto,
    truncado: preparado.texto.length > TETO_LIVRO_CHARS,
    linhasPuladas,
    outline: Array.isArray(leitura.outline) ? leitura.outline : [],
    paginas: totalPaginas || paginasTexto.length,
    paginasTexto,
    paginasReais: Boolean(leitura.paginasReais)
  };
}

// Livro antigo guardado (sem paginasTexto) ganha paginas estimadas
// na hora de usar, sem perder o marcador.
function garantirPaginas(livro) {
  if (livro && Array.isArray(livro.paginasTexto) && livro.paginasTexto.length) return livro;
  if (!livro || !livro.texto) return livro;
  livro.paginasTexto = estimarPaginas(livro.texto, livro.paginas);
  livro.paginasReais = false;
  livro.paginas = livro.paginas || livro.paginasTexto.length;
  return livro;
}

// Fatia do capitulo pedido no texto guardado, reusando o localizador
// do resumo de capitulo (mesma regra, sem duplicar). Sem capitulo
// pedido: livro inteiro. Capitulo pedido nao localizado:
// naoLocalizado com o rotulo (quem chama avisa honesto e NAO le o
// documento inteiro fingindo que e o capitulo).
function fatiaParaLeitura(livro, pedido) {
  const secao = detectarPedidoSecao(pedido);
  if (!secao) return { titulo: '', rotulo: '', trecho: livro.texto, inicio: 0, fim: livro.texto.length };
  const titulos = livro.outline && livro.outline.length >= 3
    ? livro.outline : extrairTitulosDoTexto(livro.texto);
  const localizada = localizarSecao(livro.texto, titulos, secao);
  if (!localizada || !localizada.trecho) {
    return { naoLocalizado: true, titulo: '', rotulo: secao.rotulo, trecho: '', inicio: 0 };
  }
  const inicio = Math.max(0, livro.texto.indexOf(localizada.trecho));
  return {
    titulo: localizada.titulo || '', rotulo: secao.rotulo,
    trecho: localizada.trecho,
    inicio, fim: inicio + localizada.trecho.length
  };
}

// Inicio do corpo sem titulos: pula paginas curtas de capa/rosto/
// sumario/dedicatoria e para no capitulo 2 quando ele aparece.
function fatiaInicioLivro(livro) {
  garantirPaginas(livro);
  const paginas = livro.paginasTexto || [];
  let offset = 0;
  let inicio = 0;
  for (const pagina of paginas.slice(0, 30)) {
    const texto = String(pagina.texto || '');
    const frente = texto.length < 600 ||
      /\b(sumario|copyright|direitos autorais|dedicatoria|agradecimentos|ficha catalografica|isbn)\b/i
        .test(textoUtil.normalizar(texto));
    if (!frente) { inicio = offset; break; }
    offset += texto.length + 1;
    inicio = offset;
  }
  const cap2 = fatiaParaLeitura(livro, 'capitulo 2');
  const fim = (!cap2.naoLocalizado && cap2.inicio > inicio) ? cap2.inicio : livro.texto.length;
  return { titulo: '', rotulo: 'capítulo 1', trecho: livro.texto.slice(inicio, fim),
    inicio, fim };
}

// Divide texto gigante em pedacos de ate 1400 palavras na fronteira
// de frase (so pagina >2800 palavras passa por aqui).
function dividirPorPalavras(texto, teto = PALAVRAS_POR_AUDIO) {
  const limpo = limparParaFala(texto);
  const frases = limpo.split(/(?<=[.!?…])\s+/).filter(Boolean);
  const pedacos = [];
  let atual = '';
  const empurrar = () => { if (atual.trim()) pedacos.push(atual.trim()); atual = ''; };
  for (const frase of frases) {
    if (contarPalavras(frase) > teto) {
      empurrar();
      const palavras = frase.split(/\s+/);
      for (let i = 0; i < palavras.length; i += teto) {
        pedacos.push(palavras.slice(i, i + teto).join(' '));
      }
      continue;
    }
    if (atual && contarPalavras(atual) + contarPalavras(frase) > teto) empurrar();
    atual = atual ? atual + ' ' + frase : frase;
  }
  empurrar();
  return pedacos;
}

// Agrupa paginas inteiras por audio ate 1400 palavras: se a proxima
// pagina nao cabe inteira, fecha o audio. Pagina >2800 palavras e
// a unica excecao (divide). Fatia de capitulo: primeira/ultima
// pagina entram so com o trecho do capitulo, sem cortar o miolo.
function agruparPaginasParaAudio(livro, inicio = 0, fim = Infinity) {
  garantirPaginas(livro);
  const unidades = [];
  let offset = 0;
  for (const pagina of livro.paginasTexto || []) {
    const iniPagina = offset;
    const fimPagina = offset + pagina.texto.length;
    offset = fimPagina + 1; // '\n' da juncao
    const ini = Math.max(inicio, iniPagina);
    const fimTrecho = Math.min(fim, fimPagina);
    if (fimTrecho <= ini) continue;
    const texto = pagina.texto.slice(ini - iniPagina, fimTrecho - iniPagina).trim();
    if (texto) unidades.push({ texto, pagina: pagina.numero });
  }
  const partes = [];
  let atual = null;
  const fechar = () => { if (atual) partes.push(atual); atual = null; };
  for (const unidade of unidades) {
    const palavras = contarPalavras(limparParaFala(unidade.texto));
    if (palavras > PALAVRAS_PAGINA_GIGANTE) {
      fechar();
      for (const pedaco of dividirPorPalavras(unidade.texto)) {
        partes.push({
          texto: pedaco, paginaInicio: unidade.pagina, paginaFim: unidade.pagina,
          estimada: !livro.paginasReais, palavras: contarPalavras(pedaco)
        });
      }
      continue;
    }
    if (atual && atual.palavras + palavras > PALAVRAS_POR_AUDIO) fechar();
    if (!atual) {
      atual = {
        texto: unidade.texto, paginaInicio: unidade.pagina,
        paginaFim: unidade.pagina, estimada: !livro.paginasReais, palavras
      };
    } else {
      atual.texto += '\n\n' + unidade.texto;
      atual.paginaFim = unidade.pagina;
      atual.palavras += palavras;
    }
  }
  fechar();
  return partes;
}

// Pagina estimada pelo deslocamento no texto (extracao nao guarda
// quebra de pagina): chars por pagina = texto total / paginas.
function paginaDoDeslocamento(livro, deslocamento) {
  if (!livro || !livro.paginas || !livro.texto) return 1;
  const porPagina = Math.max(200, livro.texto.length / livro.paginas);
  return Math.min(livro.paginas, 1 + Math.floor(Math.max(0, deslocamento) / porPagina));
}

module.exports = {
  TETO_PARTE_CHARS, TETO_PEDIDO_VOZ, LIMITE_BYTES_LIVRO, PALAVRAS_POR_AUDIO, PALAVRAS_PAGINA_GIGANTE,
  limparParaFala, linhaLegivel, prepararTextoLivro, contarPalavras,
  quebrarEmPartes, gerarAudioDaParte, extrairLivro, fatiaParaLeitura, fatiaInicioLivro,
  agruparPaginasParaAudio, garantirPaginas, paginaDoDeslocamento
};
