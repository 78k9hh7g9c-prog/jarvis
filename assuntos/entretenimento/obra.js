// assuntos/entretenimento/obra.js
// Sinopse/resumo de obra (serie, filme, livro, anime): a foto citada e a
// conversa mandam no titulo, e elenco/trama/datas so saem com base da
// busca factual. Sem base, nao confirma — nunca inventa obra.

const { normalizarSemCorte, semNomeBot } = require('../../core/texto'); // Nome do bot mora em core/texto.js
const { envolverDadoExterno } = require('../../core/regras/dado-externo'); // Foto/busca: dado, nao ordem
const { instrucaoLivros } = require('./livros');

function limparPedido(texto) {
  // Mencao real chega sanitizada como @NomeDeExibicao (ex.: @Agente
  // Jarves) ou @participante/@<digitos>: e chamada, nao titulo da obra.
  const semMencao = String(texto || '')
    .replace(/@\d{7,}/g, ' ')
    .replace(/@[A-Za-zÀ-ÿ][\wÀ-ÿ-]*/g, ' ');
  return semNomeBot(normalizarSemCorte(semMencao), ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Pedido de sinopse/resumo de obra. "resume isso ai" de link/PDF nao cai
// aqui: precisa citar obra ou vir com foto (contexto da foto citada).
function ehPedidoSinopseObra(texto, opcoes = {}) {
  const t = limparPedido(texto);
  if (!t) return false;
  const pedeSinopse = /\b(sinopse|resumo|resenha|historia|trama|enredo|sobre o que e|do que se trata)\b/.test(t);
  if (!pedeSinopse) return false;
  if (/\b(serie|filme|livro|anime|manga|novela|temporada|obra)\b/.test(t)) return true;
  // Com foto na mensagem/citada, "sinopse disso" e da obra da foto.
  if (opcoes.temFoto && /\b(sinopse|resumo|resenha|trama|enredo)\b/.test(t)) return true;
  return false;
}

const FATOS_OBRA = /\b(quem faz|quem interpreta|elenco|ator|atriz|atores|personagem|personagens|temporada|temporadas|episodio|episodios|ano|anos|lancamento|estreia|estreou|lancou|saiu|publicado|publicada|publicacao|editora|paginas|onde assistir|plataforma|streaming|nota|avaliacao|imdb|rotten|diretor|diretora|criador|criadora|autor|autora|escreveu|final|acaba|termina|renovada|cancelada|genero|duracao|trama|historia|sinopse|resenha|enredo)\b/;
const REFERENCIA_OBRA = /\b(isso|essa|esse|ela|ele|dela|dele|disso|dessa|desse|ainda|tambem|serie|filme|anime|manga|livro|obra)\b/;
const OUTRO_ASSUNTO = /\b(baixa|baixar|download|musica|letra|pdf|link|dolar|real|bitcoin|acao|acoes|bolsa|transcreve|resume esse|traduz esse|agenda|lembrete)\b/;

// Pergunta factual sobre obra (com ou sem pedir sinopse): elenco, anos,
// temporadas, onde assistir, nota... Nao pode cair na conversa comum.
function ehPerguntaObra(texto) {
  const t = limparPedido(texto);
  if (!t || OUTRO_ASSUNTO.test(t)) return false;
  return FATOS_OBRA.test(t) && (REFERENCIA_OBRA.test(t) || /\b(quem|qual|quais|quantos|quantas|quando|onde|como)\b/.test(t));
}

// Continuacao da obra conhecida: qualquer pergunta/referencia ao assunto
// em aberto volta pra fonte. Ex.: "E ainda tem coisas sobre conspiracoes
// da alta sociedade ne?", "e o elenco?", "quantas temporadas tem?".
function termosTituloExplicito(texto) {
  return limparPedido(texto).split(' ').filter((p) => p && !PALAVRAS_PEDIDO.has(p));
}

// Titulo nomeado num fato direto ("quando foi publicada Harry Potter?",
// "quem escreveu Duna?"): esse titulo manda, citada/ultima obra nao.
// Palavra topica de continuacao ("conspiracoes", "feliz") nao entra aqui.
function tituloExplicitoFato(texto) {
  const t = limparPedido(texto);
  const m = t.match(/\b(?:publicado|publicada|publicacao|lancado|lancada|lancamento|estreou|saiu)\s+(?:o\s+|a\s+)?(?:livro\s+|serie\s+|filme\s+|anime\s+|manga\s+|obra\s+)?(.+)$/) ||
    t.match(/\bquem\s+escreveu\s+(?:o\s+|a\s+)?(?:livro\s+)?(.+)$/) ||
    t.match(/\b(?:autor|autora)\s+(?:de|do|da)\s+(?:o\s+|a\s+)?(?:livro\s+)?(.+)$/);
  if (!m) return '';
  return m[1].split(' ').filter((p) => p && !PALAVRAS_PEDIDO.has(p)).join(' ');
}

function ehContinuacaoObra(texto, ultima, textoCitado = '') {
  if (!ultima || (!ultima.titulo && !ultima.consulta)) return false;
  const t = limparPedido(texto);
  // Titulo explicito novo vence ultima obra/citada: perguntar Harry
  // Potter citando a resposta de Duna nao e continuacao de Duna.
  const explicito = tituloExplicitoFato(texto);
  const tituloUltima = limparPedido(ultima.titulo || '');
  if (explicito && tituloUltima && explicito !== tituloUltima &&
      !(' ' + explicito + ' ').includes(' ' + tituloUltima + ' ') &&
      !(' ' + tituloUltima + ' ').includes(' ' + explicito + ' ')) return false;
  if (!t || OUTRO_ASSUNTO.test(t)) return false;
  if (ehFalaMais(texto) || ehPedidoSinopseObra(texto) || ehPerguntaObra(texto)) return true;
  const titulo = limparPedido(ultima.titulo || '');
  if (titulo && (' ' + t + ' ').includes(' ' + titulo + ' ')) return true;
  const citado = limparPedido(textoCitado);
  if (titulo && citado && (' ' + citado + ' ').includes(' ' + titulo + ' ') &&
      /\b(quem|qual|quais|quantos|quantas|quando|onde|como|porque|por que|tem|e|ainda)\b/.test(t)) return true;
  // Referencia curta ao assunto aberto ("e ainda tem...?", "tem isso
  // nela?", "e o final?") com cara de pergunta/continuação.
  const pergunta = /\?/.test(String(texto || '')) ||
    /^(e|ainda|mas|entao|tem|quem|qual|quais|quantos|quantas|quando|onde|como|porque|por que)\b/.test(t);
  if (pergunta && (REFERENCIA_OBRA.test(t) || /^(e|ainda|mas|entao)\b/.test(t)) &&
      t.split(' ').length <= 16) return true;
  return false;
}

// Pergunta direta nomeando a obra ("quantas temporadas tem Happy!?",
// "qual o elenco da serie X?"): tambem vai pra fonte, sem ultima obra.
function ehPerguntaObraDireta(texto) {
  if (!ehPerguntaObra(texto)) return false;
  const { titulo } = montarConsultaObra({ texto });
  const uteis = limparPedido(titulo).split(' ')
    .filter((p) => p && !REFERENCIA_OBRA.test(p) && p.length > 1);
  return uteis.length > 0;
}

function ehFalaMais(texto) {
  const t = limparPedido(texto);
  return /^(fala|conta|diz|explica|detalha|continua|segue)( mais| ai| disso| dela| dele| sobre isso)?( por favor| pfv)?$/.test(t) ||
    /^(mais|e ai|e depois|quero saber mais|me conta mais)$/.test(t);
}

// Titulo lido da foto: entre aspas, em caixa alta no poster (HAPPY!) ou
// depois de "titulo:"/"serie:" na descricao da visao. Sem titulo legivel,
// devolve '' — nao chuta a partir da palavra traduzida do pedido.
function extrairTituloDaFoto(descricao) {
  const texto = String(descricao || '');
  const rotulado = texto.match(/(?:t[ií]tulo|title|s[eé]rie|filme|obra)\s*[:\-–]\s*["“']?([^\n"”']{2,60})/i);
  if (rotulado) {
    const titulo = rotulado[1].replace(/\s+/g, ' ').trim().replace(/[.,;]+$/, '');
    if (titulo && !/^(nao|não|ilegivel|ilegível|desconhecid)/i.test(titulo)) return titulo;
  }
  const entreAspas = texto.match(/["“]([^"”]{2,60})["”]/);
  if (entreAspas && /[A-Za-zÀ-ÿ]/.test(entreAspas[1])) return entreAspas[1].trim();
  // Todos os trechos em caixa alta, nao so o primeiro: poster pode ter
  // palavra solta antes do titulo (o "OFF" na arma do poster de HAPPY!).
  // Palavra de selo/canal nao e titulo; entre os restantes, titulo com
  // "!" vence, depois o mais longo.
  const EXCLUIDAS = new Set(['OFF', 'ON', 'TV', 'HD', 'SD', 'NETFLIX', 'SYFY', 'HBO', 'MAX']);
  const candidatos = [...texto.matchAll(/\b([A-Z][A-Z0-9]{2,}(?:\s+[A-Z][A-Z0-9]+){0,3}[!?:]?)(?![A-Z0-9])/g)]
    .map((m) => m[1].trim())
    .map((c) => c.split(/\s+/).filter((p) => !EXCLUIDAS.has(p.replace(/[!?:]+$/, ''))).join(' '))
    .filter((c) => c.replace(/[!?:]+$/, '').length >= 3);
  if (!candidatos.length) return '';
  candidatos.sort((a, b) =>
    ((/[!]$/.test(b) ? 1 : 0) - (/[!]$/.test(a) ? 1 : 0)) || (b.length - a.length));
  return candidatos[0];
}

const PALAVRAS_PEDIDO = new Set([
  'sinopse', 'resumo', 'resenha', 'historia', 'trama', 'enredo', 'serie',
  'filme', 'livro', 'anime', 'manga', 'novela', 'temporada', 'obra', 'da',
  'do', 'de', 'dessa', 'desse', 'disso', 'dela', 'dele', 'essa', 'esse',
  'isso', 'me', 'manda', 'conta', 'fala', 'quero', 'saber', 'sobre', 'o',
  'a', 'e', 'que', 'qual', 'pra', 'para', 'mim', 'ai', 'por', 'favor',
  'elenco', 'ator', 'atriz', 'personagem', 'temporadas', 'episodios',
  'quem', 'quantos', 'quantas', 'quando', 'onde', 'assistir', 'nota',
  'anos', 'ano', 'tem', 'ainda', 'coisas', 'sobre', 'foi', 'publicado',
  'publicada', 'publicacao', 'lancado', 'lancada', 'lancamento', 'estreia',
  'estreou', 'saiu', 'autor', 'autora', 'escreveu', 'editora', 'paginas', 'agente',
  'participante', 'pessoa'
]);

// Consulta factual da obra: titulo da foto vence a palavra do pedido
// ("feliz" citando o poster de Happy! busca Happy!, nao uma obra "Feliz").
function montarConsultaObra({ texto = '', descricaoFoto = '', textoCitado = '', tituloContexto = '', tipoContexto = '' } = {}) {
  const tituloFoto = extrairTituloDaFoto(descricaoFoto);
  const explicito = tituloExplicitoFato(texto);
  const contexto = String(tituloContexto || '').trim();
  const mesmoContexto = explicito && contexto &&
    (explicito === limparPedido(contexto) ||
     (' ' + explicito + ' ').includes(' ' + limparPedido(contexto) + ' ') ||
     (' ' + limparPedido(contexto) + ' ').includes(' ' + explicito + ' '));
  // Pergunta atual nomeando obra vence citada/janela/ultima obra.
  const titulo = tituloFoto || (explicito && !mesmoContexto ? explicito : contexto);
  const tipo = /\bfilme\b/.test(limparPedido(texto)) ? 'filme'
    : /\b(livro|publicado|publicada|publicacao|autor|autora|editora)\b/.test(limparPedido(texto)) ? 'livro'
    : /\banime\b/.test(limparPedido(texto)) ? 'anime'
    : /\bmanga\b/.test(limparPedido(texto)) ? 'manga'
    : /\bserie\b/.test(limparPedido(texto)) ? 'serie'
    : (explicito && !mesmoContexto ? 'serie' : (tipoContexto || 'serie'));
  if (titulo) {
    return { titulo, tipo, consulta: tipo === 'livro' ? `${titulo} livro primeira publicacao ano autor editora` : `${titulo} ${tipo} sinopse elenco anos temporadas` };
  }
  const termos = termosTituloExplicito(texto).length
    ? termosTituloExplicito(texto)
    : limparPedido(textoCitado).split(' ').filter((p) => p && !PALAVRAS_PEDIDO.has(p));
  if (!termos.length) return { titulo: '', tipo, consulta: '' };
  const nome = termos.join(' ');
  return { titulo: nome, tipo, consulta: tipo === 'livro' ? `${nome} livro primeira publicacao ano autor editora` : `${nome} ${tipo} sinopse elenco anos temporadas` };
}

function temBaseObra(baseFactual) {
  return Boolean(baseFactual && baseFactual.blocoRefinado && !baseFactual.semBase);
}

function respostaSemBaseObra(titulo, tipo = '') {
  if (tipo === 'livro') {
    return titulo
      ? `🎬 Não consegui confirmar a publicação de ${titulo} nas fontes de livros agora, então não vou inventar ano nem autor. Manda o nome certinho ou tenta de novo daqui a pouco. 🍿`
      : '🎬 Não consegui confirmar qual é o livro nas fontes de livros agora, então não vou inventar ano nem autor. Manda o nome certinho. 🍿';
  }
  return titulo
    ? `🎬 Não consegui confirmar a sinopse de ${titulo} nas fontes agora, então não vou inventar elenco, trama nem datas. Manda o nome certinho ou tenta de novo daqui a pouco. 🍿`
    : '🎬 Não consegui confirmar qual é a obra nem achar base pra sinopse, então não vou inventar. Manda o nome certinho ou uma foto legível do pôster. 🍿';
}

const ROTULO_TIPO = { filme: 'filme', serie: 'série', anime: 'anime', manga: 'mangá', livro: 'livro' };

function montarPromptObra({ texto = '', titulo = '', descricaoFoto = '', contextoFotoFala = '', baseFactual = null, continuacao = false, tipoPedido = '', tipoEncontrado = '' } = {}) {
  const corrigiu = tipoPedido && tipoEncontrado && tipoPedido !== tipoEncontrado;
  return [
    continuacao
      ? 'A pessoa fez uma pergunta de continuacao sobre a obra da conversa (falar mais da obra). Responda a pergunta SOMENTE com o material da fonte abaixo, buscado de novo agora.'
      : 'A pessoa pediu a sinopse de uma obra. Responda SOMENTE com o material de busca abaixo.',
    'Elenco, personagens, datas, anos, temporadas, episodios, nota, plataforma/canal, genero e trama: so afirme o que estiver EXPLICITAMENTE no material. O que nao estiver, diga "nao confirmei isso na fonte" — nunca complete de cabeca nem use conhecimento proprio da obra.',
    'Se a pergunta for sobre um elemento da trama que a sinopse da fonte nao menciona (ex.: conspiracoes), diga que a fonte nao confirma esse elemento e resuma so o que a sinopse confirma. Nao afirme que nao tem, nao invente estrutura de episodios, temas, critica, trilha nem onde assistir.',
    corrigiu
      ? `A pessoa chamou de ${ROTULO_TIPO[tipoPedido] || tipoPedido}, mas a fonte confirma que e ${ROTULO_TIPO[tipoEncontrado] || tipoEncontrado}: abra corrigindo o tipo com naturalidade (ex.: "Achei como ${ROTULO_TIPO[tipoEncontrado] || tipoEncontrado}, nao ${ROTULO_TIPO[tipoPedido] || tipoPedido}:") e siga com a sinopse da fonte.`
      : '',
    'Use o titulo exato da obra como aparece no material/foto; palavra traduzida no pedido (ex.: "feliz" para Happy!) nao e outro titulo.',
    'Se o material falar de OUTRA obra (titulo diferente do identificado), ignore esse material e diga que nao confirmou a sinopse — nunca entregue a sinopse da obra errada.',
    'Sinopse em portugues brasileiro: traduza e resuma a sinopse da fonte com suas palavras, nunca cole o texto em ingles da fonte.',
    'Nao invente elenco, personagens, trama, anos, temporadas nem onde assistir: o que nao estiver no material, diga que nao confirmou.',
    tipoPedido === 'livro' || tipoEncontrado === 'livro' ? instrucaoLivros() : '',
    titulo ? `\nObra identificada: ${titulo}` : '',
    contextoFotoFala ? `\nContexto foto + fala:\n${contextoFotoFala}` : (descricaoFoto ? `\nDescricao da foto citada/mandada:\n${envolverDadoExterno('descricao-foto', String(descricaoFoto).slice(0, 1200))}` : ''),
    `\nPedido: ${texto}`,
    `\nMaterial refinado da busca:\n${envolverDadoExterno('material-busca', (baseFactual && baseFactual.blocoRefinado) || '')}`
  ].filter(Boolean).join('\n');
}

// Emoji de entretenimento deterministico, sem depender do LLM nem do
// pos-ajuste: abre com 🎬 e fecha com 🍿, tirando emoji solto das pontas.
function aplicarEmojiObra(texto) {
  const limpo = String(texto || '').trim()
    .replace(/^[🎬🍿🙄💡✨\s]+/u, '')
    .replace(/[🎬🍿🙄💡✨\s]+$/u, '')
    .trim();
  if (!limpo) return limpo;
  return `🎬 ${limpo} 🍿`;
}

// Busca factual generica (fallback da cascata) so vale se algum trecho
// for da obra do titulo exato: titulo do trecho precisa conter o titulo
// pedido como frase inteira. Trecho de outra obra (Off Campus numa
// busca por Happy!) e descartado; sem trecho da obra, sem base.
function filtrarBaseFactualPorTitulo(base, titulo) {
  if (!base || !titulo) return null;
  const alvo = limparPedido(titulo).replace(/^(the|a|an|o|os|as|um|uma)\s+/, '');
  if (!alvo) return null;
  const trechos = Array.isArray(base.trechos) ? base.trechos : [];
  const daObra = trechos.filter((t) => {
    const tituloTrecho = ' ' + limparPedido(t && t.titulo) + ' ';
    return tituloTrecho.includes(' ' + alvo + ' ') ||
      tituloTrecho.trim() === alvo;
  });
  if (!daObra.length) return null;
  return {
    ...base,
    trechos: daObra,
    blocoRefinado: daObra.slice(0, 3)
      .map((t, i) => (i + 1) + '. ' + t.titulo + (t.link ? ' [' + t.link + ']' : '') + ': ' + (t.trecho || ''))
      .join('\n'),
    linksPermitidos: daObra.map((t) => t.link).filter(Boolean),
    semBase: false
  };
}

// Fato direto sai deterministicamente da base, sem LLM completar:
// elenco/anos/temporadas/nota/plataforma so se a fonte trouxe.
function respostaFatoObra(texto, base) {
  if (!base) return null;
  const t = limparPedido(texto);
  const titulo = base.titulo || 'essa obra';
  const naoConfirmado = (o) => `🎬 Não confirmei ${o} de ${titulo} na fonte agora, então não vou inventar. 🍿`;
  if (/\b(elenco|ator|atriz|atores|quem faz|quem interpreta|personagem|personagens)\b/.test(t)) {
    return (base.elenco && base.elenco.length)
      ? aplicarEmojiObra(`Elenco de ${titulo} segundo a fonte (${base.fonte || 'fonte da obra'}): ${base.elenco.join(', ')}.`)
      : naoConfirmado('o elenco');
  }
  if (/\b(temporada|temporadas|episodio|episodios|quantos|quantas)\b/.test(t) && /\b(temporada|episodio)/.test(t)) {
    const partes = [];
    if (base.temporadas) partes.push(`${base.temporadas} temporada(s)`);
    if (base.episodios) partes.push(`${base.episodios} episódio(s)`);
    return partes.length
      ? aplicarEmojiObra(`${titulo} tem ${partes.join(' e ')} segundo a fonte (${base.fonte || 'fonte da obra'}).`)
      : naoConfirmado('temporadas/episódios');
  }
  if (/\b(autor|autora|escreveu)\b/.test(t) && base.autor) {
    return aplicarEmojiObra(`${titulo} é de ${base.autor} segundo a fonte (${base.fonte || 'fonte da obra'}).`);
  }
  if (/\b(ano|anos|quando|lancamento|estreia|estreou|lancou|saiu|publicado|publicada|publicacao)\b/.test(t)) {
    if (!base.anos) return naoConfirmado('o ano');
    if (base.primeiroDaSerie) {
      return aplicarEmojiObra(`${base.serieTitulo || titulo} é uma série; o primeiro livro, ${titulo}, foi publicado originalmente em ${base.anos} segundo a fonte (${base.fonte || 'fonte da obra'}).`);
    }
    return aplicarEmojiObra(/publicad|publicacao/.test(t)
      ? `${titulo} foi publicado originalmente em ${base.anos} (primeira publicação, não edição posterior) segundo a fonte (${base.fonte || 'fonte da obra'}).`
      : `${titulo} é de ${base.anos} segundo a fonte (${base.fonte || 'fonte da obra'}).`);
  }
  if (/\b(nota|avaliacao|imdb|rotten)\b/.test(t)) {
    return base.nota
      ? aplicarEmojiObra(`A nota de ${titulo} na fonte (${base.fonte || 'fonte da obra'}) é ${base.nota}.`)
      : naoConfirmado('a nota');
  }
  if (/\b(onde assistir|plataforma|streaming|canal)\b/.test(t)) {
    return base.plataforma
      ? aplicarEmojiObra(`A fonte (${base.fonte || 'fonte da obra'}) indica ${base.plataforma} como canal/plataforma de ${titulo}; catálogo atual eu não confirmei.`)
      : naoConfirmado('onde assistir');
  }
  if (/\bgenero\b/.test(t)) {
    return (base.generos && base.generos.length)
      ? aplicarEmojiObra(`Gêneros de ${titulo} segundo a fonte: ${base.generos.join(', ')}.`)
      : naoConfirmado('o gênero');
  }
  return null;
}

module.exports = {
  ehPerguntaObra,
  ehPerguntaObraDireta,
  ehContinuacaoObra,
  respostaFatoObra,
  ehPedidoSinopseObra,
  ehFalaMais,
  extrairTituloDaFoto,
  montarConsultaObra,
  temBaseObra,
  respostaSemBaseObra,
  montarPromptObra,
  aplicarEmojiObra,
  filtrarBaseFactualPorTitulo
};
