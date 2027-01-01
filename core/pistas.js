// core/pistas.js
// Tres pistas decididas por codigo ANTES de gastar token:
// 1) generico: papo obvio (oi/valeu/tchau) -> resposta pronta, zero token.
// 2) leve: opiniao/conselho/criativo -> prompt enxuto, saida curta,
//    sem afirmar fato novo.
// 3) factual: assunto verificavel ou continuacao de assunto factual
//    ativo -> busca primeiro, responde so com base.
// Classificacao incerta nunca chuta sozinha: com assunto factual ativo
// cai na pista factual; sem assunto, leve com trava de fato novo.
// Porta de saida factual: confere so o dado NOVO que o modelo
// adicionou (nome/data/numero fora de pergunta+citada+base), com
// normalizacao de datas, abreviacoes e traducoes conhecidas.

const { normalizarFrase, semVocativo, NOME_BOT_COM_DIGITOS, palavrasChave, ehPerguntaClassificacao } = require('./texto'); // Familia normalizar + nome do bot moram em core/texto.js
const { ehIdentidadePropria } = require('./regras/identidade'); // Predicado de identidade mora em regras/identidade.js
const { DEBOCHE, EMOJI_PV, RECUSA_FONTE } = require('./conversa/mensagens'); // Mensagens prontas num lugar so
const intencao = require('./intencao'); // Quadro unico: pistas consomem, nao reinterpretam

const GENERICO = [
  /^(oi|ola|opa|eai|e ai|hey|alo|salve|fala ai|fala)( tudo bem| blz| beleza| de boa)?$/,
  /^(bom dia|boa tarde|boa noite|boa madrugada)( pra (voce|vc|ti))?$/,
  /^(tudo bem|tudo certo|como (voce|vc) (ta|esta)|como vai|beleza|de boa|suave|tranquilo)( e (voce|vc|ai))?$/,
  /^(valeu|obrigad[oa]|brigad[oa]|muito obrigad[oa]|thanks|vlw|tmj|agradeco)$/,
  /^(tchau|ate mais|ate logo|fui|falou|boa noite pra (voce|vc)|se cuida)$/,
  /^(kkk+|haha+|rsrs+|engracado|muito bom|boa|otimo|perfeito|show|massa|legal|entendi|aham|uhum|ok|beleza entao|ta bom|ta certo|sim|nao|pois e|verdade|concordo)$/,
  /^(parabens|feliz aniversario|feliz natal|feliz ano novo|boas festas)$/
];

const LEVE = [
  /\b(o que (voce|vc|tu) acha|na sua opiniao|sua opiniao|voce prefere|qual (voce|vc) prefere|me aconselha|me da um conselho|o que (eu )?faco|devo|vale a pena eu)\b/,
  /\b(inventa|cria|escreve|faz) (uma? )?(historia|poema|poesia|piada|texto|frase|musica|conto)\b/,
  /\b(me ajuda a (escrever|pensar|decidir|escolher)|estou (triste|cansad|feliz|ansios|estressad)|to (triste|cansad|feliz|ansios))\b/,
  /\b(conta uma piada|me faz rir|zoeira|brinca comigo)\b/
];

const FACTUAL = [
  /\b(quem (e|foi|era|sao|criou|inventou|descobriu|escreveu|dirigiu|fundou)|quando (foi|e|aconteceu|nasceu|morreu|comecou|terminou)|onde (fica|e|foi|nasceu|aconteceu)|quant[oa]s?|qual (e|foi|era) (o|a|os|as)|quais (sao|foram))\b/,
  /\b(o que (e|sao|significa|foi)|como funciona|como se faz|por que|porque|historia de|origem de|definicao de|conceito de|diferenca entre|compar(a|e|acao) entre)\b/,
  /\b(noticia|aconteceu hoje|ultimas|atualidade|e verdade que|isso e verdade|confere|fonte|pesquisa|busca|procura|descobre)\b/,
  /\b(elenco|temporada|episodio|sinopse|diretor|autor|fundador|presidente|capital de|populacao|temperatura|previsao do tempo)\b/,
  /\b(conscienciologia|projeciologia|tenepes|holossoma|psicossoma|mentalsoma|bioenergia|parapsiquismo)\b/,
  /\b(explica|explicar|detalha|detalhad\w*|aprofund\w*|tudo sobre|passo a passo)\b/,
  /\b(fisica|quimica|biologia|matematica|astronomia|geografia|historia|filosofia|psicologia|economia|politica|tecnologia|programacao|algoritmo|servidor|banco de dados|inteligencia artificial)\b/
];

// Definicao UNICA de pedido detalhado (regra da Lu, 2026-12-25):
// "explica" sozinho e pergunta comum sao NORMAIS. Detalhado so com
// pedido explicito de continuar/aprofundar ("detalhado", "completo",
// "fala mais", "continua", "explica bem"...) OU explicar uma frase
// que ele ja falou, citando a fala dele (respondeuBot + explica).
// Orcamento de tokens (contrato) e teto do grupo (leitor/responder)
// consultam esta mesma decisao; nenhum modulo tem regex propria.
// Pergunta hipotetica/conceitual/de raciocinio (print Lu 2026-12-27:
// "para solucionar a teoria do Everett poderiamos usar uma
// explicacao que isso so funciona em certas escalas?" recusou por
// fonte). Hipotese nao e fato verificavel: raciocina marcando
// hipotese x fato estabelecido, sem busca e sem recusa de fonte.
// Fato atual/especifico nomeado (quem/quando/preco/noticia/confere)
// continua factual com fonte, mesmo com "poderia" na frase.
const RE_HIPOTESE = /\b(poderiamos|poderia|podemos|daria pra|seria possivel)\b[^.?!]{0,50}\b(usar|explicar|explicacao|pensar|considerar|resolver|solucionar|dizer|imaginar|supor|aplicar|funcionar|que)\b|\b(hipotese|hipoteticamente|supondo|suponha|imagine|imaginando|cenario hipotetico|aconteceria se|o que aconteceria|em teoria|faz sentido|faria sentido|funcionaria)\b|\be se\b|\bse (a gente|nos|eu|voce|vc)? ?(usar|usasse|considerar|considerasse|supor|imaginar|assumir|aplicar|pensar|explicar)\b|\busar uma explicacao que\b|\bso funciona(ria)? em certas escalas\b|\bpara (solucionar|resolver) (a |o |esse |essa )?(teoria|problema|paradoxo)\b/;
const RE_FACTUAL_ESPECIFICO = /\b(quem (e|foi|era|sao|criou|inventou|descobriu|escreveu|dirigiu|fundou|ganhou)|quando (foi|aconteceu|nasceu|morreu|comecou|terminou|estreou|lancou)|onde (fica|foi|nasceu|aconteceu)|quant[oa]s?|capital de|populacao|temperatura|previsao do tempo|preco|cotacao|quanto (custa|vale|esta)|noticia|aconteceu hoje|ultimas noticias|elenco|temporada|episodio|estreia|lancamento|presidente|governador|prefeito|e verdade que|isso e verdade|confere|pesquisa|busca|procura|na fonte|qual (e|foi|era) (o|a|os|as) (capital|presidente|nome|ano|data))\b/;

function ehHipoteseConceitual(texto) {
  const t = semVocativo(texto);
  if (!t || RE_FACTUAL_ESPECIFICO.test(t)) return false;
  return RE_HIPOTESE.test(t);
}

const RE_DETALHADO_EXPLICITO = new RegExp(String.raw`\b(detalha|detalhad\w*|aprofund\w*|completo|completa|tudo sobre|passo a passo|bem explicado|explica bem)\b|\b(fala|fale|conta|conte) mais\b|\b(queria|quero|manda|me manda) (a )?continuacao\b|\bcontinuando (isso|disso|o assunto)\b|\bmais (disso|desse assunto|dessa explicacao)\b|^\s*(${NOME_BOT_COM_DIGITOS}[,! ]*)?(continua|continuar)\b|\bcontinua (isso|disso|dai|daqui|a explicacao|o assunto)\b`);
const RE_PEDIDO_EXPLICAR = /\b(explica|explicar|explicacao)\b/;

function ehDetalhado(texto, opcoes = {}) {
  const t = normalizarFrase(texto);
  if (RE_DETALHADO_EXPLICITO.test(t)) return true;
  // Explicar frase que ele ja falou: citada DELE + pedido de explicar.
  if (opcoes.respondeuBot && RE_PEDIDO_EXPLICAR.test(t)) return true;
  return false;
}

// assuntoAtivo: { assunto } guardado por chat+remetente quando a ultima
// troca foi factual com base. Continuacao curta/referencial herda.
function classificarPista(texto, opcoes = {}) {
  const bruto = String(texto || '').trim();
  const t = semVocativo(bruto);
  const detalhado = ehDetalhado(bruto, opcoes);
  const citadaNorm = normalizarFrase(opcoes.textoCitado || '');
  // Quadro unico manda: provocacao/meta nao herdam citada/assunto;
  // entidade atual nova e factual; continuacao autorizada herda.
  const quadro = opcoes.quadro || null;
  if (quadro) {
    if (quadro.ato === 'provocacao') {
      return { pista: 'leve', incerto: false, detalhado: false, motivo: 'provocacao-dirigida' };
    }
    if (quadro.ato === 'meta') {
      return { pista: 'leve', incerto: false, detalhado: false, motivo: quadro.motivo || 'meta' };
    }
    if (quadro.ato === 'correcao') {
      return { pista: quadro.exigeFonte ? 'factual' : 'leve', incerto: false, detalhado, motivo: quadro.motivo || 'correcao' };
    }
    if (quadro.relacaoContexto === 'citada-fundo' || quadro.relacaoContexto === 'nova') {
      if (quadro.exigeFonte) return { pista: 'factual', incerto: false, detalhado, motivo: quadro.motivo || 'entidade-atual' };
    }
    if (quadro.ato === 'continuacao' && quadro.exigeFonte) {
      return { pista: 'factual', incerto: false, detalhado, motivo: 'continuacao-autorizada' };
    }
  }
  if (citadaNorm && t.split(/\s+/).filter(Boolean).length <= 4 &&
      FACTUAL.some((re) => re.test(citadaNorm))) {
    return { pista: 'factual', incerto: false, detalhado, motivo: 'citada-factual' };
  }
  if (!t) return { pista: 'leve', incerto: true, detalhado, motivo: 'vazio' };

  if (GENERICO.some((re) => re.test(t))) {
    return { pista: 'generico', incerto: false, detalhado: false, motivo: 'papo-obvio' };
  }
  const palavras = t.split(/\s+/).filter(Boolean);
  const temAssuntoAtivo = Boolean(opcoes.assuntoAtivo && opcoes.assuntoAtivo.assunto);
  const referencial = palavras.length <= 8 &&
    /\b(e|isso|disso|esse|essa|ele|ela|eles|elas|ainda|mais|tambem|ne|entao|mas|e o|e a)\b/.test(t);

  // Identidade dele mesmo nao e busca factual: verdade do codigo.
  if (ehIdentidadePropria(t, { porTrasDisso: true })) {
    return { pista: 'leve', incerto: false, detalhado, motivo: 'identidade-propria' };
  }
  // Hipotese/raciocinio conceitual antes do sinal factual generico
  // ("explicacao", "teoria"): nao e fato a confirmar na fonte.
  if (ehHipoteseConceitual(bruto)) {
    return { pista: 'leve', incerto: false, detalhado, motivo: 'hipotese-conceitual' };
  }
  if (FACTUAL.some((re) => re.test(t))) {
    return { pista: 'factual', incerto: false, detalhado, motivo: 'sinal-factual' };
  }
  // Nome proprio no meio da frase (capitalizado, nao no comeco) sugere
  // entidade verificavel: pessoa, obra, empresa, lugar.
  const nomeProprio = /(^|\s)[a-zà-ÿ]{2,}\s+([A-ZÀ-Þ][a-zà-ÿ]{2,})/.test(bruto.replace(new RegExp('^\\s*(' + NOME_BOT_COM_DIGITOS + '|jarvis|jarves)[,:]?\\s+', 'i'), ''));
  if (nomeProprio && /\?|\b(sobre|de|do|da|quem|qual|quando|onde)\b/.test(t)) {
    return { pista: 'factual', incerto: false, detalhado, motivo: 'entidade-nomeada' };
  }
  if (LEVE.some((re) => re.test(t))) {
    return { pista: 'leve', incerto: false, detalhado, motivo: 'opiniao-criativo' };
  }
  // Incerto: metafora/ambiguo. Com assunto factual ativo, factual;
  // sem assunto, leve com trava de nao afirmar fato novo.
  if (temAssuntoAtivo && (referencial || palavras.length <= 10)) {
    return { pista: 'factual', incerto: true, detalhado, motivo: 'continuacao-assunto-ativo' };
  }
  if (palavras.length <= 6 && (referencial || !/\?/.test(bruto))) {
    return { pista: 'leve', incerto: true, detalhado, motivo: 'curto-ambiguo' };
  }
  // Pergunta longa sem sinal claro: trata como factual (pesquisar e
  // mais seguro que responder de cabeca), salvo opiniao ja capturada.
  if (/\?/.test(bruto) || palavras.length > 10) {
    return { pista: 'factual', incerto: true, detalhado, motivo: 'pergunta-sem-sinal' };
  }
  return { pista: 'leve', incerto: true, detalhado, motivo: 'padrao-leve' };
}

const RESPOSTAS_GENERICAS = {
  saudacao: ['Oi. Manda a boa.', 'Opa. Fala aí.', 'Oi, oi. Que manda?', 'Salve. Tô por aqui.'],
  tudoBem: ['Tudo certo por aqui. E aí?', 'De boa. Que manda?', 'Tranquilo. Manda a pergunta.'],
  agradecimento: ['De nada.', 'Tamo junto.', 'Por nada, manda a próxima.'],
  despedida: ['Falou. Qualquer coisa, chama.', 'Até mais.', 'Fui. Chama quando precisar.'],
  riso: ['Pois é.', 'Haha, essa foi boa.', 'É isso aí.'],
  parabens: ['Valeu demais!', 'Obrigado! 🎉', 'Aí sim, valeu!']
};

// Ironia/provocacao na mensagem ATUAL vence musica/contexto/citada:
// resposta curta de deboche, zero token, sem textao e sem prefixo de
// audio falho. Tarefa explicita na mesma frase nao e provocacao.
const RE_TAREFA_EXPLICITA = /\b(resume|resumir|traduz|traduzir|transcreve|transcrever|baixa|baixar|download|letra|explica|explicar|pesquisa|pesquisar|busca|buscar|quando|qual|quais|quem|onde|quant[oa]s?|agenda|agendar|gera|gerar|manda|envia|leia|ler)\b/;
function ehProvocacaoIronica(texto, opcoes = {}) {
  if (opcoes.quadro) return opcoes.quadro.ato === 'provocacao';
  const t = semVocativo(texto);
  if (!t || t.split(/\s+/).length > 12) return false;
  if (RE_TAREFA_EXPLICITA.test(t)) return false;
  // Fonte unica: intencao.ehProvocacaoDirigida (direcao real, sem
  // tautologia de terceira pessoa, confirmacao pendente nao e ironia).
  return intencao.ehProvocacaoDirigida(texto, opcoes);
}
function respostaProvocacaoIronica(texto, opcoes = {}) {
  const t = semVocativo(texto);
  const base = /parabens/.test(t) ? 'Obrigado, foi difícil.'
    : /lento|devagar|demorando/.test(t) ? 'Lento eu? Tá, essa doeu.'
    : /por que.*burro/.test(t) ? 'Porque hoje eu acordei inspirado.'
    : /fdp|filho da puta|vai se foder|cala a boca|burro|idiota|otario|imbecil|palhaco/.test(t)
      ? 'Calma, respira.'
      : /grande coisa/.test(t) ? 'Pois é, enorme.'
      : /inteligente|esperto|genio|sabe muito|sabe tudo/.test(t) ? 'Eu tento.'
      : 'Aham, sei.';
  return base + (opcoes.ehGrupo ? DEBOCHE : EMOJI_PV);
}

function categoriaGenerica(t) {
  if (/^(bom dia|boa tarde|boa noite|oi|ola|opa|eai|e ai|hey|alo|salve|fala)/.test(t)) return 'saudacao';
  if (/tudo bem|como (voce|vc)|beleza|de boa|suave|tranquilo/.test(t)) return 'tudoBem';
  if (/valeu|obrigad|brigad|thanks|vlw|tmj|agradeco/.test(t)) return 'agradecimento';
  if (/tchau|ate mais|ate logo|fui|falou|se cuida/.test(t)) return 'despedida';
  if (/parabens|feliz/.test(t)) return 'parabens';
  return 'riso';
}

// Resposta pronta variada (deterministica por texto+seed pra nao repetir
// sempre a mesma), com o emoji das mensagens prontas: grupo 🙄, PV 😅😊.
function respostaGenerica(texto, opcoes = {}) {
  const t = semVocativo(texto);
  const lista = RESPOSTAS_GENERICAS[categoriaGenerica(t)] || RESPOSTAS_GENERICAS.riso;
  const seed = String(opcoes.seed || '') + '|' + t + '|' + Math.floor(Date.now() / 60000);
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  const base = lista[h % lista.length];
  if (/🎉/.test(base)) return base;
  return base + (opcoes.ehGrupo ? DEBOCHE : EMOJI_PV);
}

// --- Porta de saida factual ---

const ABREVIACOES = {
  eua: 'estados unidos', usa: 'estados unidos', onu: 'organizacao das nacoes unidas',
  oms: 'organizacao mundial da saude', ia: 'inteligencia artificial',
  tv: 'televisao', pc: 'computador', feliz: 'happy', happy: 'feliz'
};
const MESES = { janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12 };
const PALAVRAS_LIVRES = new Set(['jarves', 'jarvis', 'luares', 'lu', 'eu', 'deus', 'brasil', 'portugues', 'whatsapp', 'internet',
  ...Object.keys(MESES), 'pv', 'ia', 'tv', 'ok', 'cep', 'cpf', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado', 'domingo', 'natal', 'ano', 'novo']);

function normalizarNumero(n) {
  let s = String(n).trim().replace(/\s/g, '');
  // 1.234,56 -> 1234.56 ; 5,65 -> 5.65 ; 5.65 fica
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(',', '.');
  const v = parseFloat(s);
  return isNaN(v) ? s : String(v);
}

// Datas em qualquer formato viram AAAA-MM-DD (ou AAAA-MM / AAAA).
function extrairDatas(texto) {
  const t = normalizarFrase(texto);
  const datas = new Set();
  let m;
  const re1 = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g;
  while ((m = re1.exec(t))) datas.add(`${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`);
  const re2 = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g;
  while ((m = re2.exec(t))) datas.add(`${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`);
  const re3 = /\b(\d{1,2}) de (janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)(?: de (\d{4}))?\b/g;
  while ((m = re3.exec(t))) datas.add(`${m[3] || ''}-${String(MESES[m[2]]).padStart(2, '0')}-${m[1].padStart(2, '0')}`);
  const re4 = /\b(19|20)\d{2}\b/g;
  while ((m = re4.exec(t))) datas.add(m[0]);
  return datas;
}

function extrairNumeros(texto) {
  const semDatas = String(texto || '')
    .replace(/\b\d{1,2}\/\d{1,2}\/\d{4}\b/g, ' ')
    .replace(/\b\d{4}-\d{1,2}-\d{1,2}\b/g, ' ')
    .replace(/\b\d{1,2}\s+de\s+(janeiro|fevereiro|mar[cç]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)(\s+de\s+\d{4})?\b/gi, ' ')
    .replace(/\b(19|20)\d{2}\b/g, ' ');
  const nums = new Set();
  const re = /\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?/g;
  let m;
  while ((m = re.exec(semDatas))) nums.add(normalizarNumero(m[0]));
  return nums;
}

// Nomes proprios: sequencias capitalizadas (fora do comeco de frase,
// onde capitalizacao e so ortografia).
function extrairNomesProprios(texto) {
  const nomes = new Set();
  const frases = String(texto || '').split(/(?<=[.!?\n])\s+/);
  for (const frase of frases) {
    const palavras = frase.replace(/[*_~`]/g, '').split(/\s+/).filter(Boolean);
    let sequencia = [];
    const fechar = () => {
      if (sequencia.length) nomes.add(normalizarFrase(sequencia.join(' ')));
      sequencia = [];
    };
    palavras.forEach((palavra, i) => {
      const limpa = palavra.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
      const capitalizada = /^[A-ZÀ-Þ][a-zà-ÿ]+$/.test(limpa) || /^[A-ZÀ-Þ]{2,}$/.test(limpa);
      const ligacao = /^(de|da|do|das|dos|e|of|the|von|van)$/i.test(limpa);
      if (capitalizada && i > 0) sequencia.push(limpa);
      else if (ligacao && sequencia.length) sequencia.push(limpa);
      else fechar();
    });
    fechar();
  }
  return nomes;
}

function corpusPermitido(partes) {
  const texto = partes.filter(Boolean).join('\n');
  const norm = ' ' + normalizarFrase(texto).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ') + ' ';
  return { texto, norm, datas: extrairDatas(texto), numeros: extrairNumeros(texto) };
}

function nomeSuportado(nome, corpus) {
  if (PALAVRAS_LIVRES.has(nome)) return true;
  const variantes = [nome];
  if (ABREVIACOES[nome]) variantes.push(ABREVIACOES[nome]);
  for (const [abrev, extenso] of Object.entries(ABREVIACOES)) {
    if (extenso === nome) variantes.push(abrev);
  }
  // Nome composto: basta o sobrenome/ultima palavra forte estar no corpus
  // junto de outra parte, ou a sequencia inteira.
  return variantes.some((v) => corpus.norm.includes(' ' + v.replace(/[^a-z0-9\s]/g, ' ') + ' ') ||
    corpus.norm.includes(' ' + v + ' '));
}

function dataSuportada(data, corpus) {
  if (corpus.datas.has(data)) return true;
  // Ano solto suportado se alguma data do corpus e daquele ano, e vice-versa.
  if (/^\d{4}$/.test(data)) return [...corpus.datas].some((d) => d.startsWith(data));
  if (/^\d{4}-/.test(data)) return corpus.datas.has(data.slice(0, 4)) && corpus.datas.has(data);
  return false;
}

// Confere so o dado novo: frase com nome/data/numero sem suporte em
// pergunta+citada+base e cortada. Se sobrar pouco, recusa honesta.
const segmentos = require('../linguagens/segmentos');


// --- Lista/classificacao: item sem suporte corta ---
// Nome de raca/tipo em minuscula ("chow chow") nao e nome proprio
// capitalizado, entao passava da porta e entrava em grupo errado
// (chow chow e spitz, nao molosso). Em pergunta de lista/
// classificacao, cada item enumerado/bullet e o sujeito de
// "X e um Y" precisam aparecer literalmente na base/pergunta.
const PALAVRAS_ITEM_LIVRES = new Set(['cao','caes','cachorro','cachorros','raca','racas','grupo','grupos','tipo','tipos','exemplo','exemplos','animal','animais','ele','ela','eles','elas','isso','esse','essa','este','esta','molosso','molossos','spitz']);

function palavraSuportada(palavra, corpus) {
  const variantes = [palavra, palavra + 's', palavra.replace(/s$/, '')];
  return variantes.some((v) => v && corpus.norm.includes(' ' + v + ' '));
}

function itemSuportado(item, corpus) {
  const nome = String(item || '').split(/\s[-–—:]\s|\(/)[0];
  const palavras = palavrasChave(nome)
    .filter((p) => !PALAVRAS_ITEM_LIVRES.has(p));
  if (!palavras.length) return true;
  return palavras.every((p) => palavraSuportada(p, corpus));
}

// Devolve a frase com itens sem suporte cortados, null se a frase
// inteira cai, ou a frase intacta quando nao e lista/assertiva.
function cortarItensSemSuporte(frase, corpus) {
  const limpa = String(frase || '').trim();
  // Bullet numerado/marcado: item e o nome antes de -/:/(
  const bullet = limpa.match(/^(?:[•\-*]|\d+[.)])\s+(.+)$/);
  if (bullet) return itemSuportado(bullet[1], corpus) ? limpa : null;
  // Assertiva de pertencimento: "O chow chow e um cao chines..."
  const assertiva = limpa.match(/^(.{2,60}?)\s+(?:é|eh|são|sao|pertence|pertencem|faz parte)(?=\s|$)/i);
  if (assertiva && !/,/.test(assertiva[1]) &&
      !itemSuportado(assertiva[1], corpus)) return null;
  // Enumeracao depois de :/como/sao/inclui/exemplos, com virgulas.
  const corte = limpa.match(/^(.+?(?::|\bcomo\b|\bsão\b|\bsao\b|\binclui\w*\b))\s+(.+)$/i);
  if (!corte || !corte[2].includes(',')) return limpa;
  const prefixo = corte[1].trim();
  const resto = corte[2].replace(/\.+$/, '');
  const itens = resto.split(/\s*,\s*|\s+;\s*|\s+e\s+/i)
    .map((i) => i.trim()).filter(Boolean);
  if (itens.length < 2) return limpa;
  const suportados = itens.filter((i) => itemSuportado(i, corpus));
  // Nenhum item suportado: pode ser descricao, nao lista de nomes;
  // nao mangla a frase (assertiva/bullet acima ja cortam o nome).
  if (!suportados.length || suportados.length === itens.length) return limpa;
  const separador = prefixo.endsWith(':') ? ' ' : ' ';
  return prefixo + separador + suportados.join(', ') + '.';
}

function portaSaidaFactual(texto, opcoes = {}) {
  const original = String(texto || '').trim();
  if (!original) return { texto: original, cortou: false, recusou: false };
  // Codigo/LaTeX nao passa pela porta: nome/numero dentro de bloco
  // protegido nao e afirmacao factual solta.
  if (segmentos.temProtegido(original)) {
    let cortou = false;
    let recusou = false;
    const saida = segmentos.aplicarForaProtegidos(original, (parte) => {
      if (!parte.trim()) return parte;
      const r = portaSaidaFactual(parte, opcoes);
      cortou = cortou || r.cortou;
      recusou = recusou || r.recusou;
      if (r.recusou) return '';
      const antes = /^\s/.test(parte) ? ' ' : '';
      const depois = /\s$/.test(parte) ? ' ' : '';
      return antes + r.texto + depois;
    }).replace(/\n{3,}/g, '\n\n').trim();
    if (!saida) {
      return { texto: RECUSA_FONTE, cortou: true, recusou: true };
    }
    return { texto: saida, cortou, recusou: false };
  }
  const corpus = corpusPermitido([opcoes.base, opcoes.pergunta, opcoes.citada]);
  const classificacao = ehPerguntaClassificacao(opcoes.pergunta || '');
  const frases = original.split(/(?<=[.!?])\s+|\n+/).map((f) => f.trim()).filter(Boolean);
  const mantidas = [];
  let cortou = false;
  for (const fraseBruta of frases) {
    let frase = fraseBruta;
    if (classificacao) {
      const semItens = cortarItensSemSuporte(frase, corpus);
      if (semItens === null) { cortou = true; continue; }
      if (semItens !== frase) cortou = true;
      frase = semItens;
    }
    const nomes = [...extrairNomesProprios(frase)].filter((n) => !nomeSuportado(n, corpus));
    const datas = [...extrairDatas(frase)].filter((d) => !dataSuportada(d, corpus));
    const numeros = [...extrairNumeros(frase)].filter((n) => !corpus.numeros.has(n) && Number(n) > 3);
    if (nomes.length || datas.length || numeros.length) { cortou = true; continue; }
    mantidas.push(frase);
  }
  if (!cortou) return { texto: original, cortou: false, recusou: false };
  const restante = mantidas.join(' ').trim();
  if (restante.length < 40) {
    return {
      texto: RECUSA_FONTE,
      cortou: true, recusou: true
    };
  }
  return { texto: restante, cortou: true, recusou: false };
}

// Cache de assunto: base factual guardada por horas pra continuacao
// nao pesquisar do zero nem trocar de assunto.
function criarCacheAssunto(ttlMs = 3 * 60 * 60 * 1000) {
  const mapa = new Map();
  return {
    guardar(chave, assunto, base) {
      if (!chave || !base) return;
      mapa.set(chave, { assunto: String(assunto || '').slice(0, 200), base, expiraEm: Date.now() + ttlMs });
    },
    pegar(chave) {
      const item = mapa.get(chave);
      if (!item) return null;
      if (Date.now() > item.expiraEm) { mapa.delete(chave); return null; }
      return item;
    },
    limpar(chave) { mapa.delete(chave); },
    tamanho() { return mapa.size; }
  };
}

module.exports = {
  ehDetalhado,
  ehHipoteseConceitual,
  classificarPista,
  respostaGenerica,
  ehProvocacaoIronica,
  respostaProvocacaoIronica,
  portaSaidaFactual,
  criarCacheAssunto,
  normalizarFrase,
  semVocativo,
  extrairNomesProprios,
  extrairDatas,
  extrairNumeros,
  cortarItensSemSuporte
};
