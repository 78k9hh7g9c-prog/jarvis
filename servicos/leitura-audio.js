// servicos/leitura-audio.js
// Leitura em audio: texto -> partes falaveis de ate 10 min -> MP3 por
// parte (apis/voz). Zero token de conversa: le o texto direto, sem o
// modelo no meio. Trecho ilegivel e pulado e contado, nunca inventa
// palavra. Voz fora do ar: quem chama avisa em texto honesto.

const vozApi = require('../apis/voz');
const { interpretarConteudo, LIMITE_BYTES } = require('./leitura-link');
const { localizarSecao, extrairTitulosDoTexto, detectarPedidoSecao } = require('./resumo-estudo');

// Modelo da Lu: parte de ate 10 min (~1400 palavras ~ 9000 chars).
const TETO_PARTE_CHARS = 9000;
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

// PDF/documento -> livro guardavel: texto legivel inteiro (com teto),
// titulo do arquivo e outline. Reusa a extracao de leitura-link.
function extrairLivro(buffer, opcoes = {}) {
  let buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (!buf.length) return { ok: false, motivo: 'vazio' };
  if (buf.length > (opcoes.limiteBytes || LIMITE_BYTES)) return { ok: false, motivo: 'arquivo_grande_demais' };
  const leitura = interpretarConteudo(buf, opcoes.mimetype || 'application/pdf', opcoes.nomeArquivo || 'livro.pdf');
  buf = null;
  if (!leitura.ok || !leitura.texto) return { ok: false, motivo: leitura.motivo || 'sem_texto' };
  const preparado = prepararTextoLivro(leitura.texto);
  if (preparado.texto.length < 200) return { ok: false, motivo: 'sem_texto_legivel' };
  return {
    ok: true,
    nome: String(opcoes.nomeArquivo || 'livro').replace(/\.[^.]+$/, '').trim() || 'livro',
    texto: preparado.texto.slice(0, TETO_LIVRO_CHARS),
    truncado: preparado.texto.length > TETO_LIVRO_CHARS,
    linhasPuladas: preparado.linhasPuladas,
    outline: Array.isArray(leitura.outline) ? leitura.outline : [],
    paginas: (leitura.metricas && leitura.metricas.paginas) || 0
  };
}

// Fatia do capitulo pedido no texto guardado, reusando o localizador
// do resumo de capitulo (mesma regra, sem duplicar). Sem capitulo
// pedido: livro inteiro. Capitulo pedido nao localizado:
// naoLocalizado com o rotulo (quem chama avisa honesto e NAO le o
// documento inteiro fingindo que e o capitulo).
function fatiaParaLeitura(livro, pedido) {
  const secao = detectarPedidoSecao(pedido);
  if (!secao) return { titulo: '', rotulo: '', trecho: livro.texto, inicio: 0 };
  const titulos = livro.outline && livro.outline.length >= 3
    ? livro.outline : extrairTitulosDoTexto(livro.texto);
  const localizada = localizarSecao(livro.texto, titulos, secao);
  if (!localizada || !localizada.trecho) {
    return { naoLocalizado: true, titulo: '', rotulo: secao.rotulo, trecho: '', inicio: 0 };
  }
  return {
    titulo: localizada.titulo || '', rotulo: secao.rotulo,
    trecho: localizada.trecho,
    inicio: Math.max(0, livro.texto.indexOf(localizada.trecho))
  };
}

// Pagina estimada pelo deslocamento no texto (extracao nao guarda
// quebra de pagina): chars por pagina = texto total / paginas.
function paginaDoDeslocamento(livro, deslocamento) {
  if (!livro || !livro.paginas || !livro.texto) return 1;
  const porPagina = Math.max(200, livro.texto.length / livro.paginas);
  return Math.min(livro.paginas, 1 + Math.floor(Math.max(0, deslocamento) / porPagina));
}

module.exports = {
  TETO_PARTE_CHARS, TETO_PEDIDO_VOZ,
  limparParaFala, linhaLegivel, prepararTextoLivro,
  quebrarEmPartes, gerarAudioDaParte, extrairLivro, fatiaParaLeitura, paginaDoDeslocamento
};
