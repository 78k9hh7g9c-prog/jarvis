// core/intencao.js
// Quadro unico de intencao atual, deterministico e anterior aos
// modulos. Ele decide ato/alvo/entidade/atributo/relacao com o
// contexto/modulo/fonte/orcamento uma vez; pistas, contrato, pastas
// e fluxos consomem o quadro em vez de reinterpretar a mensagem.
// Contexto antigo so entra quando relacaoContexto autoriza:
// continuacao, citada-alvo ou meta-citada. Entidade explicita nova
// transforma citada/ultima obra/assunto ativo em fundo.
//
// Precedencia do arbitro:
// seguranca > provocacao/correcao/meta > comando explicito >
// pendente (so se a mensagem responde a ele) > continuacao >
// contexto ativo. O log de decisao so leva metadados seguros.

const { normalizar, normalizarFrase, semVocativo, temNomeBot } = require('./texto');

const RELACOES_AUTORIZAM_CONTEXTO = new Set([
  'continuacao', 'citada-alvo', 'meta-citada'
]);

const PALAVRAS_PEDIDO = new Set([
  'sinopse', 'resumo', 'resenha', 'historia', 'trama', 'enredo', 'serie',
  'filme', 'livro', 'anime', 'manga', 'novela', 'temporada', 'temporadas',
  'episodio', 'episodios', 'obra', 'da', 'do', 'de', 'dessa', 'desse',
  'disso', 'dela', 'dele', 'essa', 'esse', 'isso', 'me', 'manda', 'conta',
  'fala', 'quero', 'saber', 'sobre', 'o', 'a', 'e', 'que', 'qual', 'quais',
  'pra', 'para', 'mim', 'ai', 'por', 'favor', 'elenco', 'ator', 'atriz',
  'personagem', 'quem', 'quantos', 'quantas', 'quando', 'onde', 'como',
  'assistir', 'nota', 'anos', 'ano', 'tem', 'ainda', 'foi', 'publicado',
  'publicada', 'publicacao', 'lancado', 'lancada', 'lancamento', 'estreia',
  'estreou', 'saiu', 'autor', 'autora', 'escreveu', 'editora', 'paginas',
  'agente', 'participante', 'pessoa', 'musica', 'video', 'primeira', 'primeiro', 'edicao',
  'traducao', 'volume', 'originalmente'
]);

function limparEntidade(texto) {
  return normalizar(String(texto || '')
    .replace(/@\d{7,}/g, ' ')
    .replace(/@[A-Za-zÀ-ÿ][\wÀ-ÿ-]*/g, ' '))
    .split(' ')
    .filter((p) => p && !PALAVRAS_PEDIDO.has(p))
    .join(' ')
    .trim();
}

function entidadeContexto(opcoes) {
  const ultima = opcoes.ultimaObra || null;
  if (ultima && ultima.titulo) return limparEntidade(ultima.titulo);
  const musica = opcoes.musicaAtiva || null;
  if (musica && musica.titulo) return limparEntidade(musica.titulo);
  if (opcoes.fioPV && opcoes.fioPV.assunto) return limparEntidade(opcoes.fioPV.assunto);
  const assunto = opcoes.assuntoAtivo && opcoes.assuntoAtivo.assunto;
  if (assunto) {
    // Assunto ativo de obra costuma ser a consulta guardada; o titulo
    // e o trecho antes dos termos de busca conhecidos.
    const bruto = String(assunto)
      .replace(/\b(livro|serie|filme|anime|manga|primeira publicacao|publicacao|ano|autor|editora|sinopse|elenco|temporadas)\b.*$/i, '')
      .trim();
    return limparEntidade(bruto);
  }
  return '';
}

// Entidade nomeada na mensagem ATUAL. Conservador: padroes de fato
// de obra, "quem foi X", "o que e X" e nome proprio capitalizado em
// pergunta. Palavra topica solta nao vira entidade nova.
function extrairEntidadeAtual(texto) {
  const bruto = String(texto || '').trim();
  const t = semVocativo(bruto);
  const padroes = [
    // Invertida: "Harry Potter foi publicado quando?" — entidade
    // antes do verbo, nao so a ultima palavra dela.
    /^(.+?)\s+(?:foi\s+)?(?:publicado|publicada|lancado|lancada|estreou)\b/,
    /\b(?:publicado|publicada|publicacao|lancado|lancada|lancamento|estreou|saiu)\s+(?:o\s+|a\s+)?(?:livro\s+|serie\s+|filme\s+|anime\s+|manga\s+|obra\s+)?(.+)$/,
    /\bquem\s+escreveu\s+(?:o\s+|a\s+)?(?:livro\s+)?(.+)$/,
    /\bletra\s+(?:de|da|do)\s+(.+)$/,
    /\b(?:baixa|baixar|download)\s+(?:a\s+musica\s+|o\s+video\s+)?(?:de\s+|da\s+|do\s+)?(.+)$/,
    /\b(?:resume|resumir|resumo)\s+(?:o\s+)?(?:video|filme|serie|livro)\s+(?:de\s+|da\s+|do\s+)?(.+)$/,
    /\b(?:autor|autora|editora|sinopse|elenco|trama|enredo)\s+(?:de|do|da)\s+(?:o\s+|a\s+)?(?:livro\s+|serie\s+|filme\s+|anime\s+|manga\s+|obra\s+)?(.+)$/,
    /\b(?:livro|serie|filme|anime|manga|obra)\s+(.+)$/,
    /\bquem\s+(?:foi|e|era)\s+(.+)$/,
    /\bo que\s+(?:e|sao|significa|foi)\s+(?:o\s+|a\s+|um\s+|uma\s+)?(.+)$/,
    /\bsobre\s+(.+)$/,
    /\berrou\s+(.+)$/,
    /\b(?:capital|historia|origem)\s+de\s+(.+)$/,
    /^(.+?)\s+e de quando$/,
    /^(?:me\s+)?(?:fala|fale|conta|conte)\s+(?:de|sobre)\s+(.+)$/
  ];
  for (const re of padroes) {
    const m = t.match(re);
    if (!m) continue;
    if (/^(que|esse|essa|desse|dessa|dele|dela|disso|antes)\b/.test(normalizar(m[1])) ||
        /\b(voce falou|voce disse|que voce|falou antes|disse antes)\b/.test(normalizar(m[1]))) continue;
    const entidade = limparEntidade(m[1]);
    if (entidade && entidade.split(' ').length <= 8 &&
        !/^(isso|essa|esse|ele|ela|dela|dele|disso)$/.test(entidade)) {
      return entidade;
    }
  }
  // Eliptica com entidade nomeada: "e Harry Potter?" troca de
  // entidade, nao continua a anterior. So quando o resto e nome
  // (sem palavra de pedido/atributo/referencial): "e o autor?" e
  // "e a versao atual dele?" continuam referencial.
  const eliptica = t.match(/^e\s+(.+?)\??$/);
  if (eliptica && !/\b(autor|autora|editora|versao|atual|hoje|agora|depois|antes|dele|dela|disso|desse|dessa|esse|essa|isso|ele|ela|temporada|temporadas|episodio|episodios|elenco|sinopse|preco|cotacao|quando|qual|quais|quem|onde|quantos|quantas|ano|anos)\b/.test(eliptica[1])) {
    const entidade = limparEntidade(eliptica[1]);
    if (entidade && entidade.split(' ').length <= 4 &&
        entidade === normalizar(eliptica[1]).trim()) return entidade;
  }
  // Nome proprio capitalizado fora do comeco, em pergunta factual.
  const semChamada = bruto.replace(/^\s*@?\S+\s*[,:\s]+/, '');
  const nomes = [...semChamada.matchAll(/\b([A-ZÀ-Þ][a-zà-ÿ]{2,}(?:\s+(?:de|da|do|e)\s+[A-ZÀ-Þ][a-zà-ÿ]{2,}|\s+[A-ZÀ-Þ][a-zà-ÿ]{2,})*)/g)]
    .map((m) => limparEntidade(m[1]))
    .filter((n) => n && !/^(jarv|jarves|jarvis)/.test(n));
  if (nomes.length && /\?|\b(quem|qual|quais|quando|onde|quantos|quantas|sobre)\b/.test(t)) {
    return nomes[nomes.length - 1];
  }
  return '';
}

function detectarAtributo(t) {
  if (/\b(fontes?|datas?)\b[^?]*\b(dessa|desta|da|de|do)\b[^?]*\b(pesquisa|pesquisas|resposta|mensagem|citada|consulta)\b/.test(t) ||
      /\bde onde\b[^?]*\b(veio|tirou|pesquisou)\b/.test(t)) return 'fontes';
  if (/\b(primeiro volume|primeiro livro|volume um|livro um)\b/.test(t)) return 'primeiroVolume';
  if (/\b(traducao|traduzid[oa]|versao brasileira|edicao brasileira)\b/.test(t) &&
      /\b(ano|quando|publicad|traducao)\b/.test(t)) return 'anoTraducao';
  if (/\b(edicao|reimpressao)\b/.test(t) && /\b(ano|quando|qual|de que)\b/.test(t)) return 'anoEdicao';
  if (/\b(publicado|publicada|publicacao|primeira publicacao|primeira edicao)\b/.test(t)) return 'primeiraPublicacao';
  if (/\b(estreia|estreou)\b/.test(t)) return 'estreia';
  if (/\b(temporadas?|episodios?|periodo|anos da serie|de que ano a que ano)\b/.test(t)) return 'periodoSerie';
  if (/\b(autor|autora|escreveu|criador|criadora|diretor|diretora)\b/.test(t)) return 'autor';
  if (/\beditora\b/.test(t)) return 'editora';
  if (/\b(paginas|quantas paginas)\b/.test(t)) return 'paginasEdicao';
  if (/\b(elenco|ator|atriz|atores|personagens?)\b/.test(t)) return 'elenco';
  // "historia de Roma" e historia factual, nao sinopse: sinopse so
  // com marcador de obra ou referencial a obra citada.
  if (/\b(sinopse|resenha|trama|enredo)\b/.test(t) ||
      /\bhistoria\s+(desse|dessa|disso|do filme|da serie|do livro|do anime|do manga|da novela|da obra)\b/.test(t)) return 'sinopse';
  if (/\b(manda a letra|traduz a letra|letra (de|da|do|dessa|desse))\b/.test(t)) return 'letra';
  if (/\b(versao|atualizou|atualizacao)\b/.test(t)) return 'versao';
  if (/\b(preco|cotacao|quanto custa|quanto vale|quanto esta)\b/.test(t)) return 'preco';
  if (/\b(o que e|o que sao|significa|definicao|conceito)\b/.test(t)) return 'definicao';
  if (/\b(quando|ano|lancamento|lancou|saiu)\b/.test(t)) return 'data';
  return '';
}

const RE_TAREFA_EXPLICITA = /\b(resume|resumir|traduz|traduzir|transcreve|transcrever|baixa|baixar|download|letra|explica|explicar|pesquisa|pesquisar|busca|buscar|agenda|agendar|gera|gerar|manda|envia|leia|ler|desenha|cria|faz|corrige|conserta)\b/;
const RE_CORRECAO = /\b(voce|vc|tu)\s+(mentiu|errou|falou errado|disse errado|inventou|alucinou)\b|\b(mentiu|isso ta errado|isso esta errado|ta errado|esta errado|voce esta errado|nao foi isso|nao era isso|entendeu errado|voce entendeu errado|corrigindo|na verdade nao)\b/;
const RE_META_FONTES = /\b(fontes?|datas?)\b[^?]*\b(dessa|desta|da|de|do)\b[^?]*\b(pesquisa|pesquisas|resposta|mensagem|citada|consulta)\b|\bquando\b[^?]*\b(consultou|pesquisou|atualizou)\b|\bde onde\b[^?]*\b(veio|tirou|pesquisou)\b/;
const RE_META_MEMORIA = /\b(lembra|lembrar|recorda|recordar)\b[^?]*\b(conversa|falamos|falei|falou|disse|assunto|ontem|antes|de mim|da gente)\b|\bo que (a gente|nos|eu|voce|vc|tu) (falou|falamos|conversou|conversamos|disse)\b|\b(sua|tua) memoria\b|\blembra de mim\b/;
const RE_META_COMENTARIO = /^(olha|opa|eita|boa|boa essa|boa demais|mandou bem|gostei|adorei|verdade|pois e|exatamente|isso ai|isso mesmo|kkk+|haha+|rsrs+|sem textao|textao hein|respondeu sem textao|respondeu curto|respondeu rapido|agora sim|ai sim|perfeito|show|top|massa|legal)\b/;

const RE_PROVOCACAO = [
  /^(aham|uhum|sei|claro|obvio|logico)(,?\s+(sei|claro|genio|ne))?[.!…]*$/,
  /\b(que|muito|tao)\s+(inteligente|esperto|genio|sabio)\b[^?]*\b(voce|vc|tu)\b/,
  /\b(voce|vc|tu)\b[^?]*\b(genio|inteligente|esperto)\b[^?]*\b(kkk+|haha+|ne)\b/,
  /\b(voce|vc|tu)\s+(e|esta|ta)\s+(muito\s+|tao\s+)?(inteligente|esperto|genio|burro|idiota|otario|lento|devagar)\b/,
  /\bpor que\s+(voce\s+|vc\s+|tu\s+)?(e\s+|ta\s+|esta\s+)?(tao\s+|muito\s+)?(burro|idiota|otario|lento|devagar)\b/,
  /^(seu|sua)\s+(burro|idiota|otario|imbecil|palhaco)\b/,
  /^(ta|esta|to achando voce|voce ta|vc ta)\s+(lento|devagar|demorando)( hoje| agora)?\b/,
  /^sabe\s+(muito|tudo|demais)\b/,
  /\b(voce|vc|tu)\s+sabe\s+(muito|tudo|demais)\b/,
  /^grande coisa[.!…]*$/,
  /\bparabens\b[^?]*\b(acertou uma|finalmente|ate que enfim|conseguiu uma)\b/,
  /^(fdp|filho da puta|vai se foder|cala a boca|idiota|otario|imbecil|palhaco)[.!…]*$/,
  /^genio\b[^?]*\b(kkk+|haha+|ne)\b/
];

// Provocacao dirigida ao bot. Negativos: correcao ("por que voce
// errou Harry Potter?"), animal ("por que o burro e teimoso?"),
// terceira pessoa sem vocativo e tarefa explicita na mesma frase.
function ehProvocacaoDirigida(texto, opcoes = {}) {
  const bruto = String(texto || '').trim();
  const t = semVocativo(bruto);
  if (!t || t.split(/\s+/).length > 12) return false;
  if (RE_CORRECAO.test(t)) return false;
  // Nome como sujeito, sem virgula de vocativo, e terceira pessoa:
  // "Jarves sabe muito kkk" fala DELE, nao com ele.
  const primeiraPalavra = bruto.split(/\s+/)[0] || '';
  const segundaPalavra = normalizar(bruto).split(' ')[1] || '';
  if (temNomeBot(primeiraPalavra) && !/[,!:]$/.test(primeiraPalavra) &&
      ['sabe', 'ta', 'esta', 'e', 'genio'].includes(segundaPalavra) &&
      !bruto.includes('?')) return false;
  // Confirmacao de pendente aberta (leitura/download) nao e ironia.
  if (/^(aham|uhum|claro|sei|obvio|logico)\b/.test(t) &&
      (opcoes.leituraPendente || opcoes.pendenteAberto || opcoes.agendaIncompleta ||
       opcoes.pendente || opcoes.pendenteDownload)) return false;
  // Terceira pessoa com sujeito nomeado, sem vocativo/segunda pessoa,
  // nao e provocacao dirigida (PV chamado nao basta).
  if (/^(meu|minha|ele|ela|eles|elas|o|a|esse|essa|aquele|aquela)\b/.test(t) &&
      !temNomeBot(bruto) && !/\b(voce|vc|tu|seu|sua)\b/.test(t)) return false;
  if (/\bo burro\b[^?]*\b(teimoso|animal|come|vive|morre|nasce)\b/.test(t)) return false;
  // Tarefa explicita vence: insulto + pedido e pedido.
  if (RE_TAREFA_EXPLICITA.test(t)) return false;
  if (/\b(quando|qual|quais|quem|onde|quantos|quantas)\b/.test(t) &&
      extrairEntidadeAtual(bruto)) return false;
  // Terceira pessoa sem vocativo/chamada nao e dirigida a ele.
  const dirigida = temNomeBot(bruto) || opcoes.respondeuBot ||
    /\b(voce|vc|tu|seu|sua)\b/.test(t) ||
    /^(por que|ta|esta|aham|uhum|claro|grande coisa|fdp|cala a boca)/.test(t) ||
    RE_PROVOCACAO.some((re) => re.test(t));
  if (!dirigida) return false;
  if (/^(ele|ela|eles|elas)\b/.test(t) && !temNomeBot(bruto)) return false;
  return RE_PROVOCACAO.some((re) => re.test(t));
}

function detectarModulo(t, atributo, entidade, opcoes) {
  if (/\b(bem[- ]vind[oa]s?|boas[- ]vindas|cartinha de boas)\b/.test(t)) return 'boas-vindas';
  if (/\b(manda|continua|continuar|segue|fala) (no|pelo) pv\b|\b(no|pelo) pv\b/.test(t)) return 'pv';
  if (/\bque musica e essa\b|\bidentifica (essa|a) musica\b/.test(t)) return 'identificar-musica';
  if (/\b(transcreve|resume|traduz) (esse|o) audio\b/.test(t)) return 'audio';
  if (/\b(manda a letra|traduz a letra|letra (de|da|do|dessa|desse)|traduz ela|traduz essa musica)\b/.test(t)) return 'letra';
  if (/\b(baixa|baixar|download)\b/.test(t)) return 'download';
  const atributoObraPrevio = ['primeiraPublicacao', 'anoEdicao', 'anoTraducao',
    'estreia', 'periodoSerie', 'primeiroVolume', 'autor', 'editora',
    'paginasEdicao', 'elenco', 'sinopse'].includes(atributo);
  if (atributoObraPrevio || /\b(sinopse|elenco|temporadas?|episodios?|onde assistir|livro|serie|filme|anime|manga|novela)\b/.test(t)) return 'obra';
  if (/\b(dolar|euro|cambio|cotacao|bitcoin|cripto|selic|ipca|cdi|ibovespa|bolsa de valores)\b/.test(t)) return 'financeiro';
  if (/\b(agenda|agendar|agende|lembrete|postagem programada)\b/.test(t)) return 'agenda';
  if (/\b(menu|funcoes)\b/.test(t) && t.split(' ').length <= 5) return 'menu';
  if (/\b(desenha|gera uma imagem|cria uma imagem|refaz a foto)\b/.test(t)) return 'imagem';
  if (/\b(leia|ler em audio|le em audio|capitulo \d+ em audio)\b/.test(t)) return 'leitura';
  if (/\b(resume|resumir|resumo)\b/.test(t) && /\b(video|reels|shorts|tiktok|youtube|instagram)\b/.test(t)) return 'video';
  if (/\b(resume|resumir|resumo|transcreve|traduz)\b/.test(t) && /\b(audio|mp3|pdf|epub|documento|link)\b/.test(t)) return 'resumo';
  if (/\bque musica e essa\b/.test(t)) return 'audio';
  if (opcoes.ultimaObra && entidade && entidade === entidadeContexto(opcoes)) return 'obra';
  return '';
}


const PRECEDENCIA_MODULOS = {
  seguranca: 100, 'boas-vindas': 95, menu: 94, codigo: 93, agenda: 92,
  leitura: 90, pv: 88, letra: 86, download: 84, imagem: 82,
  'resumo-video': 80, video: 79, resumo: 78, audio: 76,
  'identificar-musica': 75, financeiro: 70, obra: 68
};

// Candidatos de intencao composta com precedencia unica: a ordem
// de aparicao desempata dentro da mesma faixa (financeiro x obra),
// modulo de estado (agenda/leitura) vence midia, codigo/menu sao
// pedidos fechados. So o vencedor executa; perdedor nao sequestra.
function detectarCandidatos(t, atributo, entidade, opcoes = {}) {
  const achados = [];
  const add = (modulo, re, motivo) => {
    const m = t.match(re);
    if (m) achados.push({ modulo, motivo, posicao: m.index || 0,
      forca: PRECEDENCIA_MODULOS[modulo] || 50 });
  };
  add('boas-vindas', /\b(bem[- ]vind[oa]s?|boas[- ]vindas|cartinha de boas)\b/, 'boas-vindas-explicita');
  add('menu', /\b(menu|funcoes)\b/, 'menu-explicito');
  add('codigo', /\b(corrige|conserta|escreve|cria|explica)\b[^?]*\b(codigo|script|programa)\b|\b(codigo|funcao\s*\([^)]*\))\b[^?]*\b(erro|errado|funciona)\b/, 'codigo-explicito');
  add('agenda', /\b(agenda|agendar|agende|lembrete|postagem programada|o que tem agendado|quais agendas)\b/, 'agenda-explicita');
  add('leitura', /\b(leia|ler em audio|le em audio|capitulo \d+ em audio|le o capitulo|ler o capitulo)\b/, 'leitura-explicita');
  add('pv', /\b(manda|continua|continuar|segue|fala) (no|pelo) pv\b/, 'pv-explicito');
  add('letra', /\b(manda a letra|traduz a letra|letra (de|da|do|dessa|desse)|traduz ela|traduz essa musica)\b/, 'letra-explicita');
  add('download', /\b(baixa|baixar|download)\b/, 'download-explicito');
  add('imagem', /\b(desenha|gera uma imagem|cria uma imagem|refaz a foto)\b/, 'imagem-explicita');
  add('resumo-video', /\b(resume|resumir|resumo)\b[^?]*\b(video|reels|shorts|tiktok|youtube|instagram)\b/, 'resumo-video-explicito');
  add('resumo', /\b(resume|resumir|resumo|traduz)\b[^?]*\b(pdf|epub|documento|link)\b/, 'resumo-explicito');
  add('identificar-musica', /\bque musica e essa\b|\bidentifica (essa|a) musica\b/, 'identificar-explicito');
  add('audio', /\b(transcreve|transcrever|resume|resumir|traduz|traduzir)\b[^?]*\b(audio|mp3)\b/, 'audio-explicito');
  add('financeiro', /\b(dolar|euro|cambio|cotacao|bitcoin|cripto|selic|ipca|cdi|ibovespa|bolsa de valores)\b/, 'financeiro-explicito');
  const atributoObra = ['primeiraPublicacao', 'anoEdicao', 'anoTraducao',
    'estreia', 'periodoSerie', 'primeiroVolume', 'autor', 'editora',
    'paginasEdicao', 'elenco', 'sinopse'].includes(atributo);
  if (atributoObra || /\b(sinopse|elenco|temporadas?|episodios?|onde assistir|livro|serie|filme|anime|manga|novela)\b/.test(t)) {
    const m = t.match(/\b(sinopse|elenco|temporadas?|episodios?|onde assistir|livro|serie|filme|anime|manga|novela|publicado|publicada|autor|editora|estreia)\b/);
    achados.push({ modulo: 'obra', motivo: 'obra-atributo', posicao: m ? m.index : 0,
      forca: PRECEDENCIA_MODULOS.obra });
  }
  // Financeiro x obra: quem foi pedido primeiro vence.
  const fin = achados.find((c) => c.modulo === 'financeiro');
  const obra = achados.find((c) => c.modulo === 'obra');
  if (fin && obra) {
    if (fin.posicao < obra.posicao) fin.forca = 72; else obra.forca = 72;
  }
  const vistos = new Set();
  return achados
    .sort((a, b) => b.forca - a.forca || a.posicao - b.posicao)
    .filter((c) => !vistos.has(c.modulo) && vistos.add(c.modulo));
}

function envelopeContexto(item, agora = Date.now(), ttlMs = 5 * 60 * 60 * 1000) {
  if (!item || typeof item !== 'object') return { valido: false, motivo: 'sem-item', idadeMs: null };
  if (item.invalidaComoFato || item.corrigida) {
    return { valido: false, motivo: 'corrigido-invalidado', idadeMs: null };
  }
  let ts = Number(item.timestamp || item.criadoEm || 0);
  if (ts && ts < 1000000000000) ts *= 1000;
  if (!ts) return { valido: false, motivo: 'sem-timestamp', idadeMs: null };
  const idadeMs = Math.max(0, agora - ts);
  return idadeMs <= ttlMs
    ? { valido: true, motivo: 'dentro-do-ttl', idadeMs, expiraEm: ts + ttlMs }
    : { valido: false, motivo: 'ttl-expirado', idadeMs, expiraEm: ts + ttlMs };
}

function respostaPendente(t, pendenteDownload, pendente, opcoes = {}) {
  const palavras = t.split(/\s+/).filter(Boolean);
  if (opcoes.agendaIncompleta &&
      /^(claro|aham|uhum|sim|ok|beleza|pode|isso)[.! ]*$/.test(t)) return true;
  if (opcoes.leituraPendente &&
      /^(sim|ok|beleza|pode|pode mandar|manda|comeca|vai|confirmo|quero|continua|continue|isso|aham|uhum|nao|agora nao|deixa|depois|chega|para)[.! ]*$/.test(t)) return true;
  if (pendenteDownload) {
    if (pendenteDownload.aguardandoTraducaoLetra &&
        (/^(sim|quero|manda|pode|traduz|nao|deixa)$/.test(t) || /\btraduz\b/.test(t))) return true;
    // interpretarEscolhaFormato interno: token de formato em frase curta.
    if (pendenteDownload.aguardandoFormato && palavras.length <= 6 &&
        /\b(musica|mp3|audio|som|video|mp4|clipe|reel|reels|shorts|resumo|resumir|explica|explicar)\b/.test(t)) return true;
    // escolherOpcao interno: numero/ordinal/nenhuma em ate 4 palavras.
    if (Array.isArray(pendenteDownload.opcoes) && pendenteDownload.opcoes.length &&
        palavras.length <= 4 &&
        (/\b[123]\b/.test(t) || /\b(primeir[oa]|segund[oa]|terceir[oa])\b/.test(t) ||
         /\b(nenhum|nenhuma|nenhumas|outra|outro)\b/.test(t) ||
         /\b(nao e essa|nenhuma dessas|nao e nenhuma)\b/.test(t))) return true;
    if (/^[123]$/.test(t)) return true;
  }
  // querContinuar/mandaNoPV do leitor + parar: predicado interno largo.
  if (pendente && (opcoes.querContinuar || opcoes.mandaNoPV || t === '' ||
      (palavras.length <= 5 && /\b(continua|continuar|proxima pagina)\b/.test(t)) ||
      /^(manda no pv|manda no privado|ler mais|para|pode parar|chega|ja deu)$/.test(t))) return true;
  return false;
}
function montarQuadroIntencao(texto, opcoes = {}) {
  const bruto = String(texto || '').trim();
  const t = semVocativo(bruto);
  const citada = String(opcoes.textoCitado || '').trim();
  const entidadeExplicita = extrairEntidadeAtual(bruto);
  const entidadeCtx = entidadeContexto(opcoes);
  const atributoPedido = detectarAtributo(t);
  const palavras = t.split(/\s+/).filter(Boolean);
  const referencial = /\b(isso|disso|nisso|dele|dela|deles|delas|esse|essa|desse|dessa|desses|dessas|nesse|nessa|ele|ela|aquilo|daquilo|nele|nela)\b/.test(t) ||
    /\b(que voce falou|que voce disse|voce falou antes|falou antes|assunto mesmo|era o assunto|qual era o assunto|do que (a gente|nos) (tava|estava|falou|falamos))\b/.test(t) ||
    /^(e|e ai|ainda|mas|entao|fala mais|fale mais|conta mais|conte mais|continua|tem|e o|e a|e os|e as)\b/.test(t) ||
    /\b(fala|fale|conta|conte) mais\b|\b(queria|quero|manda|me manda) (a )?continuacao\b|\bdo que (eu )?gostei\b|\bera (um )?assunto (sobre|de)\b/.test(t);
  const entidadeNova = Boolean(entidadeExplicita && entidadeCtx &&
    entidadeExplicita !== entidadeCtx &&
    !(' ' + entidadeExplicita + ' ').includes(' ' + entidadeCtx + ' ') &&
    !(' ' + entidadeCtx + ' ').includes(' ' + entidadeExplicita + ' '));
  const janela = Array.isArray(opcoes.janela) ? opcoes.janela.slice(-6) : [];
  const fioRecomendacao = janela.some((m) => /\b(melhores|indica|recomenda|ranking)\b/.test(normalizar((m && m.texto) || ''))) &&
    janela.some((m) => m && m.quem === 'bot' &&
      /\b(prefere|preferencia|estilo|regiao|agitada|tranquila|calma)\b/.test(normalizar(m.texto || '')));
  const temContexto = Boolean(citada || entidadeCtx || opcoes.assuntoAtivo ||
    opcoes.ultimaObra || opcoes.musicaAtiva || opcoes.fioPV || fioRecomendacao);

  let ato = 'pergunta';
  let alvo = entidadeExplicita ? 'assunto' : 'assunto';
  const candidatos = detectarCandidatos(t, atributoPedido, entidadeExplicita, opcoes);
  let modulo = (candidatos[0] && candidatos[0].modulo) ||
    detectarModulo(t, atributoPedido, entidadeExplicita, opcoes);
  let relacaoContexto = 'nova';
  let motivo = 'pergunta-atual';
  let rota = modulo || 'factual';
  let exigeFonte = false;
  let orcamento = { maxTokens: 450, contextoChars: 3500 };
  let pendenteAutorizado = false;
  let invalidaContexto = false;

  const comandoExplicitoPrevio =
    /\b(resume|resumir|traduz|traduzir|transcreve|transcrever|baixa|baixar|download|explica|explicar|pesquisa|pesquisar|busca|buscar|agenda|agendar|gera|gerar|manda|envia|leia|ler|desenha|cria|faz|corrige|conserta)\b/.test(t) ||
    /\b(manda|traduz|quero) a letra\b|\bletra (de|da|do)\b/.test(t);
  const comandoModuloForte = comandoExplicitoPrevio &&
    ['agenda', 'letra', 'download', 'imagem', 'leitura', 'menu', 'video', 'resumo'].includes(modulo);
  // Meta-fontes so sobre a pesquisa citada/resposta do bot.
  const ehMetaFontes = RE_META_FONTES.test(t) && palavras.length <= 12 && !entidadeNova &&
    Boolean(citada && opcoes.respondeuBot);
  const ehMetaMemoria = RE_META_MEMORIA.test(t) && !comandoModuloForte;
  const ehMetaComentario = Boolean(opcoes.respondeuBot && citada && palavras.length <= 8 &&
    !bruto.includes('?') && RE_META_COMENTARIO.test(t) && !referencial &&
    !comandoExplicitoPrevio);
  const ehEsclarecimento = /\b(eu quis dizer|quis dizer|eu queria dizer|queria dizer)\b/.test(t);
  const ehCorrecao = RE_CORRECAO.test(t) && !ehEsclarecimento && !comandoModuloForte;
  const ehProvocacao = ehProvocacaoDirigida(bruto, opcoes);
  const comandoExplicito =
    /\b(resume|resumir|traduz|traduzir|transcreve|transcrever|baixa|baixar|download|explica|explicar|pesquisa|pesquisar|busca|buscar|agenda|agendar|gera|gerar|manda|envia|leia|ler|desenha|cria|faz|corrige|conserta)\b/.test(t) ||
    /\b(manda|traduz|quero) a letra\b|\bletra (de|da|do)\b/.test(t);
  const respondePendente = respostaPendente(t, opcoes.pendenteDownload, opcoes.pendente, opcoes);
  const entidadeCompativel = Boolean(entidadeExplicita && entidadeCtx &&
    entidadeExplicita === entidadeCtx);
  const contextoFinanceiro = /\b(dolar|euro|cambio|cotacao|bitcoin|cripto|selic|ipca|cdi|ibovespa|bolsa)\b/
    .test(normalizar((opcoes.assuntoAtivo && opcoes.assuntoAtivo.assunto) || '') + ' ' + normalizar(citada));
  const financeiroCurto = Boolean(contextoFinanceiro && palavras.length <= 6 &&
    /\b(subiu|caiu|desceu|aumentou|baixou|fechou|abriu|hoje|agora|e ai)\b/.test(t) &&
    !entidadeNova);
  const fioAssunto = Boolean(opcoes.fioPV &&
    /\b(assunto mesmo|era o assunto|qual era o assunto|do que (a gente|nos))\b/.test(t));
  // Disputa: predicado interno eContinuacaoDaDisputa (citou o bot, ou
  // chamou com concordo/discordo/sim/nao/porque/exemplo/verdade/errado).
  const continuacaoDisputa = Boolean(opcoes.disputaAtiva && !entidadeNova &&
    ((opcoes.respondeuBot && citada) ||
     ((opcoes.chamouJarv || opcoes.foiChamado || temNomeBot(bruto)) &&
      (/\b(porque|exemplo|concordo|discordo|verdade|errado|tipo)\b/.test(t) ||
       /^(sim|nao)\b/.test(t)))));
  if (financeiroCurto && !modulo) modulo = 'financeiro';
  // Atributo sem assunto novo ("quantas temporadas tem?", "qual o
  // autor?"): so palavras do pedido, nenhuma entidade/assunto proprio.
  // Com citada do bot ou ultima obra, e continuacao dela. Pergunta
  // nova com assunto proprio ("quando nasceu santos dumont?") tem
  // residuo fora das palavras de pedido e continua resetando.
  const atributoSemAssuntoNovo = Boolean(atributoPedido && !entidadeExplicita &&
    !entidadeNova && limparEntidade(t) === '' &&
    ((citada && opcoes.respondeuBot) || opcoes.ultimaObra));

  if (opcoes.segurancaBarrar) {
    ato = 'comando'; alvo = 'bot'; modulo = 'seguranca'; rota = 'seguranca';
    relacaoContexto = 'nova'; motivo = 'seguranca-explicita';
    orcamento = { maxTokens: 0, contextoChars: 0 };
  } else if (ehCorrecao) {
    ato = 'correcao'; alvo = citada ? 'resposta-citada' : 'bot';
    modulo = modulo || 'correcao'; rota = 'correcao';
    relacaoContexto = citada ? 'citada-alvo' : 'nova';
    motivo = citada ? 'correcao-citada-alvo' : 'correcao-dirigida';
    exigeFonte = Boolean(entidadeExplicita || atributoPedido || citada);
    invalidaContexto = Boolean((citada && opcoes.respondeuBot) || entidadeExplicita);
    orcamento = { maxTokens: 350, contextoChars: 2000 };
  } else if (ehMetaFontes || ehMetaMemoria || ehMetaComentario) {
    ato = 'meta'; alvo = citada ? 'resposta-citada' : 'bot';
    modulo = 'meta'; rota = 'meta';
    relacaoContexto = citada ? 'meta-citada'
      : ehMetaMemoria ? 'continuacao' : 'nova';
    motivo = ehMetaFontes ? 'meta-fontes-citada'
      : ehMetaMemoria ? 'meta-memoria' : 'meta-comentario-citado';
    exigeFonte = false;
    orcamento = ehMetaMemoria
      ? { maxTokens: 550, contextoChars: 3500 }
      : { maxTokens: 160, contextoChars: 1200 };
  } else if (ehProvocacao) {
    ato = 'provocacao'; alvo = 'bot'; modulo = 'leve'; rota = 'provocacao';
    relacaoContexto = 'nova'; motivo = 'provocacao-dirigida';
    exigeFonte = false;
    orcamento = { maxTokens: 0, contextoChars: 0 };
  } else if (comandoExplicito) {
    ato = 'comando';
    alvo = modulo === 'letra' || modulo === 'download' ? 'musica'
      : modulo === 'obra' ? 'obra' : 'assunto';
    rota = modulo || 'comando';
    // Comando generico sem referencial nao herda obra/musica/citada:
    // so continua com referencial, entidade compativel, atributo sem
    // assunto novo da obra citada ou modulo proprio do contexto ativo
    // (letra/download da musica ativa).
    const continuaContexto = Boolean(!entidadeNova &&
      (referencial || entidadeCompativel || atributoSemAssuntoNovo ||
       ((modulo === 'letra' || modulo === 'download') && opcoes.musicaAtiva)));
    relacaoContexto = continuaContexto ? 'continuacao'
      : citada && entidadeNova ? 'citada-fundo' : 'nova';
    motivo = continuaContexto ? 'comando-continuacao-contexto' : 'comando-explicito-atual';
    exigeFonte = modulo === 'obra' || modulo === 'financeiro';
    pendenteAutorizado = respondePendente;
    orcamento = modulo ? { maxTokens: 0, contextoChars: 0 } : { maxTokens: 550, contextoChars: 600 };
  } else if (respondePendente) {
    ato = 'comando'; alvo = 'pendente';
    modulo = opcoes.agendaIncompleta ? 'agenda' : 'download'; rota = 'pendente';
    relacaoContexto = 'continuacao'; motivo = 'resposta-pendente';
    pendenteAutorizado = true;
    orcamento = { maxTokens: 0, contextoChars: 0 };
  } else if ((temContexto && !entidadeNova &&
      (referencial || entidadeCompativel || financeiroCurto || fioAssunto ||
       atributoSemAssuntoNovo ||
       continuacaoDisputa || (ehEsclarecimento && (atributoPedido || referencial)))) ||
      (fioRecomendacao && !entidadeExplicita && palavras.length <= 12)) {
    ato = 'continuacao';
    alvo = modulo === 'obra' || opcoes.ultimaObra ? 'obra' : 'assunto';
    modulo = modulo || (financeiroCurto ? 'financeiro'
      : opcoes.ultimaObra ? 'obra' : 'factual');
    rota = 'continuacao';
    relacaoContexto = 'continuacao';
    motivo = atributoSemAssuntoNovo && !referencial ? 'continuacao-atributo-citada'
      : continuacaoDisputa ? 'continuacao-disputa'
      : financeiroCurto ? 'continuacao-financeiro'
      : fioAssunto ? 'continuacao-fio-pv'
      : ehEsclarecimento ? 'esclarecimento-continuacao'
      : fioRecomendacao && !referencial ? 'continuacao-recomendacao' : 'continuacao-referencial';
    exigeFonte = Boolean(atributoPedido || modulo === 'obra');
    orcamento = { maxTokens: 450, contextoChars: 3000 };
  } else {
    ato = /\?|\b(quem|qual|quais|quando|onde|como|por que|quantos|quantas|o que)\b/.test(t)
      ? 'pergunta' : 'pergunta';
    alvo = modulo === 'obra' ? 'obra' : 'assunto';
    rota = modulo || 'factual';
    relacaoContexto = citada && (entidadeNova || entidadeExplicita) ? 'citada-fundo' : 'nova';
    motivo = entidadeNova ? 'entidade-atual-reseta-contexto'
      : entidadeExplicita ? 'entidade-atual' : 'pergunta-atual';
    invalidaContexto = relacaoContexto === 'citada-fundo';
    exigeFonte = Boolean(modulo === 'obra' || modulo === 'financeiro' ||
      atributoPedido || entidadeExplicita ||
      /\b(quem|quando|onde|qual|quais|quantos|quantas|noticia|preco|cotacao)\b/.test(t));
    if (atributoPedido === 'definicao' && !modulo) {
      rota = 'conceito'; exigeFonte = false;
      orcamento = { maxTokens: 550, contextoChars: 800 };
    }
  }

  const contextoAutorizado = RELACOES_AUTORIZAM_CONTEXTO.has(relacaoContexto);
  const entidadeAtual = entidadeExplicita ||
    (contextoAutorizado ? entidadeCtx : '');
  if (!modulo) modulo = rota;
  if (ato === 'pergunta' && modulo === 'obra') alvo = 'obra';

  return {
    ato,
    alvo,
    entidadeAtual,
    atributoPedido,
    relacaoContexto,
    modulo,
    exigeFonte,
    orcamento,
    motivo,
    rota,
    contextoAutorizado,
    pendenteAutorizado,
    invalidaContexto,
    entidadeContexto: entidadeCtx,
    candidatos,
    vencedor: modulo,
    proveniencia: {
      origemEntidade: entidadeExplicita ? 'mensagem-atual'
        : contextoAutorizado && entidadeCtx ? 'contexto-autorizado' : 'nenhuma',
      contextoIgnorado: Boolean(temContexto && !contextoAutorizado),
      citadaPresente: Boolean(citada),
      pendentePresente: Boolean(opcoes.pendenteDownload || opcoes.pendente || opcoes.agendaIncompleta),
      validadeContextoMs: 5 * 60 * 60 * 1000,
      criadoEm: Date.now(),
      expiraEm: Date.now() + 5 * 60 * 60 * 1000,
      contextoExpiraEm: contextoAutorizado ? Date.now() + 5 * 60 * 60 * 1000 : null
    }
  };
}


const MODULOS_DONOS = new Set([
  'agenda', 'boas-vindas', 'pv', 'letra', 'download', 'imagem', 'leitura',
  'menu', 'video', 'resumo-video', 'resumo', 'audio', 'identificar-musica',
  'financeiro', 'obra', 'pendente-download', 'pendente', 'disputa'
]);
const ALIASES_ROTA = {
  video: ['resumo-video', 'resumo'],
  'resumo-video': ['video', 'resumo'],
  resumo: ['resumo-video', 'video'],
  audio: ['identificar-musica', 'letra'],
  'identificar-musica': ['audio'],
  letra: ['audio'],
  pendente: ['pendente-download'],
  'pendente-download': ['pendente']
};

// Arbitro completo: modulo candidato (regex propria) so executa se
// for dono da rota do quadro ou se o quadro for generico e o ato
// atual permitir comando/pergunta/continuacao. Meta/correcao/
// provocacao/seguranca e pendente nao autorizado nunca sao roubados.
function avaliarRota(quadro, modulo, opcoes = {}) {
  const nome = String(modulo || '');
  if (!quadro || !nome) return { autorizado: true, motivo: 'sem-quadro' };
  if (nome === 'conversa') {
    return ['seguranca', 'provocacao'].includes(quadro.ato)
      ? { autorizado: false, motivo: 'ato-sem-conversa' }
      : { autorizado: true, motivo: 'fallback-conversa' };
  }
  if (quadro.ato === 'seguranca') {
    return { autorizado: nome === 'seguranca', motivo: 'seguranca-dona' };
  }
  if (quadro.ato === 'provocacao') {
    return { autorizado: nome === 'provocacao' || nome === 'leve', motivo: 'provocacao-dona' };
  }
  if (quadro.ato === 'meta') {
    return { autorizado: nome === 'meta', motivo: 'meta-dona' };
  }
  if (nome === 'pendente-download' || nome === 'pendente') {
    return { autorizado: Boolean(quadro.pendenteAutorizado), motivo: 'pendente-so-se-responde' };
  }
  if (nome === 'disputa') {
    return {
      autorizado: Boolean(quadro.contextoAutorizado &&
        ['continuacao', 'comando', 'correcao'].includes(quadro.ato)),
      motivo: 'disputa-contexto-autorizado'
    };
  }
  if (quadro.ato === 'correcao') {
    return {
      autorizado: nome === quadro.modulo || nome === 'correcao',
      motivo: 'correcao-dona'
    };
  }
  if (Array.isArray(quadro.candidatos) && quadro.candidatos.length > 1 &&
      quadro.candidatos.some((c) => c.modulo === nome) && nome !== quadro.vencedor &&
      !(ALIASES_ROTA[nome] || []).includes(quadro.vencedor)) {
    return { autorizado: false, motivo: 'candidato-perdedor' };
  }
  if (nome === quadro.modulo || nome === quadro.rota ||
      (ALIASES_ROTA[nome] || []).includes(quadro.modulo)) {
    return { autorizado: true, motivo: 'modulo-dono' };
  }
  if (MODULOS_DONOS.has(quadro.modulo)) {
    return { autorizado: false, motivo: 'outro-modulo-dono' };
  }
  if (opcoes.candidato && ['comando', 'pergunta', 'continuacao'].includes(quadro.ato)) {
    return { autorizado: true, motivo: 'candidato-quadro-generico' };
  }
  return { autorizado: false, motivo: 'sem-candidatura' };
}

function instrucaoQuadro(quadro) {
  if (!quadro) return '';
  if (quadro.ato === 'provocacao') {
    return '\n[Quadro]: Provocacao dirigida: responda em uma ou duas frases, ironia curta, sem retomar o assunto anterior.';
  }
  const entidade = String(quadro.entidadeAtual || '').replace(/[\[\]\n\r]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  const atributo = String(quadro.atributoPedido || '').slice(0, 40);
  if (quadro.relacaoContexto === 'continuacao' && entidade) {
    return '\n[Quadro]: Continuacao referencial: entidade herdada e ' + entidade +
      (atributo ? '; atributo pedido: ' + atributo : '') +
      '. Use so o contexto autorizado.';
  }
  if (entidade) {
    return '\n[Quadro]: Entidade atual: ' + entidade +
      (atributo ? '. Atributo pedido: ' + atributo : '') +
      (quadro.contextoAutorizado
        ? '. Contexto autorizado so para essa entidade/atributo.'
        : '. Contexto antigo e fundo e nao deve ser retomado.');
  }
  return '\n[Quadro]: Ato atual: ' + String(quadro.ato || 'pergunta') +
    '; relacao com contexto: ' + String(quadro.relacaoContexto || 'nova') +
    (quadro.contextoAutorizado ? '.' : '; nao retome contexto antigo.');
}

// Evidencia tipada: cada campo guarda valor ou divergencia explicita.
// Divergencia no mesmo atributo nunca vira escolha silenciosa: valor
// fica vazio e os valores/fontes ficam registrados pra resposta
// dizer que divergem (regra deterministica de desempate, quando
// existir, e registrada a parte por quem consolida a obra).
function consolidarEvidencias(itens) {
  const campos = {};
  for (const item of Array.isArray(itens) ? itens : []) {
    if (!item || !item.campo || item.valor === '' || item.valor == null) continue;
    const campo = String(item.campo);
    const valor = String(item.valor);
    if (!campos[campo]) campos[campo] = { valor: '', valores: [], fontes: [] };
    if (!campos[campo].valores.includes(valor)) campos[campo].valores.push(valor);
    if (item.fonte && !campos[campo].fontes.includes(String(item.fonte))) {
      campos[campo].fontes.push(String(item.fonte));
    }
  }
  const divergencias = [];
  for (const [campo, info] of Object.entries(campos)) {
    if (info.valores.length === 1) info.valor = info.valores[0];
    else divergencias.push({ campo, valores: info.valores.slice(), fontes: info.fontes.slice() });
  }
  return { campos, divergencias };
}

function contemEntidade(textoNorm, entidade) {
  if (!entidade) return false;
  return (' ' + textoNorm + ' ').includes(' ' + normalizar(entidade) + ' ');
}

// Validador deterministico de saida contra o quadro: entidade atual
// nao pode ser trocada pela entidade de fundo, e ano de edicao nao
// pode ser afirmado como primeira publicacao.
function validarSaidaQuadro(resposta, quadro, opcoes = {}) {
  const texto = String(resposta || '');
  const norm = normalizar(texto);
  const motivos = [];
  if (!quadro) return { veredito: 'ok', motivos };
  if (quadro.ato === 'provocacao') {
    if (texto.length > 220) motivos.push('provocacao-longa');
    if (quadro.entidadeContexto && contemEntidade(norm, quadro.entidadeContexto)) {
      motivos.push('contexto-na-provocacao');
    }
  }
  const evidenciaPrevia = opcoes.evidencia || (opcoes.base && opcoes.base.evidencia) || {};
  const campoBate = Boolean(quadro.atributoPedido && evidenciaPrevia[quadro.atributoPedido] &&
    norm.includes(String(evidenciaPrevia[quadro.atributoPedido]).toLowerCase()));
  if (quadro.entidadeAtual && quadro.entidadeContexto &&
      quadro.entidadeAtual !== quadro.entidadeContexto &&
      !quadro.contextoAutorizado &&
      contemEntidade(norm, quadro.entidadeContexto) &&
      !contemEntidade(norm, quadro.entidadeAtual) && !campoBate) {
    motivos.push('entidade-divergente');
  }
  const evidencia = opcoes.evidencia || (opcoes.base && opcoes.base.evidencia) || {};
  if (quadro.atributoPedido === 'primeiraPublicacao') {
    const afirmaPrimeira = /\b(primeira publicacao|publicado originalmente|publicada originalmente|primeira edicao)\b/.test(norm);
    const anos = [...norm.matchAll(/\b(1[5-9]\d{2}|20\d{2})\b/g)].map((m) => m[1]);
    if (afirmaPrimeira && evidencia.anoEdicao && !evidencia.primeiraPublicacao &&
        anos.includes(String(evidencia.anoEdicao))) {
      motivos.push('campo-tipado-divergente');
    }
    if (afirmaPrimeira && evidencia.primeiraPublicacao && anos.length &&
        !anos.includes(String(evidencia.primeiraPublicacao))) {
      motivos.push('campo-tipado-divergente');
    }
  }
  if (quadro.atributoPedido && evidencia.divergencias &&
      evidencia.divergencias.some((d) => d.campo === quadro.atributoPedido) &&
      !/\b(diverg|fontes divergem|nao confirmei|conflito)\b/.test(norm)) {
    motivos.push('divergencia-omitida');
  }
  return { veredito: motivos.length ? 'invalida' : 'ok', motivos };
}

const VALORES_LOG_SEGUROS = /^[a-z0-9][a-z0-9._-]{0,40}$/i;
const FONTES_LOG_PERMITIDAS = new Set([
  'open-library', 'google-books', 'tvmaze', 'anilist', 'tmdb',
  'wikipedia', 'tavily', 'duckduckgo', 'fonte-oficial', 'gerais',
  'financeiro', 'memoria', 'citada', '-'
]);
function fonteLogSegura(valor) {
  const v = String(valor || '-').trim().toLowerCase().replace(/\s+/g, '-');
  return FONTES_LOG_PERMITIDAS.has(v) ? v : '-';
}
function valorLogSeguro(valor, padrao = '-') {
  const v = String(valor || '').trim();
  return VALORES_LOG_SEGUROS.test(v) ? v : padrao;
}

// Log de decisao sanitizado: ato/rota/motivo/relacao/fonte/campo/
// orcamento/veredito. Nunca texto, entidade, telefone, JID ou segredo.
function formatarLogDecisao(quadro, extras = {}) {
  const q = quadro || {};
  const orcamento = q.orcamento && Number.isFinite(q.orcamento.maxTokens)
    ? q.orcamento.maxTokens : 0;
  return '[intencao] ato=' + valorLogSeguro(q.ato) +
    ' rota=' + valorLogSeguro(q.rota || q.modulo) +
    ' modulo=' + valorLogSeguro(q.modulo) +
    ' motivo=' + valorLogSeguro(q.motivo) +
    ' relacaoContexto=' + valorLogSeguro(q.relacaoContexto) +
    ' atributo=' + valorLogSeguro(q.atributoPedido || '-') +
    ' exigeFonte=' + (q.exigeFonte ? 'sim' : 'nao') +
    ' contexto=' + (q.contextoAutorizado ? 'autorizado' : 'ignorado') +
    ' pendente=' + (q.pendenteAutorizado ? 'autorizado' : 'nao') +
    ' orcamento=' + orcamento +
    ' fonte=' + fonteLogSegura(extras.fonte) +
    ' campo=' + valorLogSeguro(extras.campo || q.atributoPedido || '-') +
    ' veredito=' + valorLogSeguro(extras.veredito || 'pendente');
}

module.exports = {
  montarQuadroIntencao,
  ehProvocacaoDirigida,
  extrairEntidadeAtual,
  detectarAtributo,
  consolidarEvidencias,
  validarSaidaQuadro,
  formatarLogDecisao,
  avaliarRota,
  instrucaoQuadro,
  detectarCandidatos,
  envelopeContexto,
  RELACOES_AUTORIZAM_CONTEXTO
};
