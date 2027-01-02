// core/contrato.js
// Contrato unico de entrada/saida da conversa. E AQUI que se decide,
// num lugar so: tipo de conteudo, formato e orcamento (tokens de saida,
// caracteres, contexto). Nenhum modulo decide isso por conta propria.
//
// Regra de precedencia (a raiz dos sequestros de contexto):
// intencao explicita da mensagem ATUAL vence qualquer contexto ativo
// (financeiro, obra, assunto factual). Contexto so entra em
// continuacao ambigua ("fala mais", "e o elenco?", "e ainda tem...?").
//
// Tipos: generico | leve | conceito | factual | codigo | matematica | modulo | memoria | continuacao
// - continuacao: continuar a propria explicacao dele (citada antiga,
//   encaminhada da explicacao, fio grupo->PV): citada/fio dizem o
//   assunto; assunto com pasta (assuntos/) confere a fonte principal
//   oficial e corrige detalhe desatualizado, sem recusa de fonte.
// - memoria: meta-conversa sobre a propria memoria/conversa dele
//   ("lembra da conversa de ontem?"): a fonte e a memoria interna
//   (curta/janela das 10/fatos/temas), nunca busca web nem recusa
//   de fonte. Comentario curto citando fala dele e leve/meta.
// - generico: papo obvio, resposta pronta, zero token.
// - leve: opiniao/conselho/criativo, sem fato novo.
// - conceito: conceito estavel (promise, fotossintese, buraco negro):
//   explica sem fonte; nome/data/numero ATUAL nao entra aqui, isso e
//   factual e exige fonte.
// - factual: fato verificavel/atual ou continuacao de assunto ativo:
//   busca primeiro, responde so com base, porta de saida confere.
// - codigo: escrever/corrigir/explicar codigo, teto folgado, bloco
//   protegido de qualquer pos-ajuste.
// - matematica: conta pura e deterministica no codigo (zero token);
//   conta com passo a passo (integral, bhaskara) vai pro modelo com
//   formato de matematica/LaTeX legivel.
// - modulo: financeiro/obra/download/letra/resumo/audio com dono
//   proprio; o contrato so reconhece e nao deixa outro contexto roubar.

const pistas = require('./pistas');
const intencao = require('./intencao'); // Quadro unico anterior aos modulos
const assuntos = require('../assuntos'); // Pastas de assuntos: fonte oficial/precisao por tema

const { semVocativo } = pistas;
const { ehIdentidadePropria, perguntaQuemPergunta } = require('./regras/identidade'); // Predicado de identidade mora em regras/identidade.js
const { normalizarFrase } = require('./texto');
const {
  extrairContaPura, avaliarExpressao, respostaConta,
  extrairCalculoDeterministico, respostaMatematica,
  normalizarPedidoMatematica, parsePolinomio, formatarNumero, FORMULAS_CONHECIDAS
} = require('./calculadora');
const {
  validarCompletude, mesclarContinuacao, apararIncompleto, aplicarContratoSaida
} = require('./completude');

// Orcamento unico por tipo. Leve normal em faixa confortavel (550),
// codigo/detalhado maior; nada volta a ser textao padrao.
const ORCAMENTOS = {
  generico: { maxTokens: 0, contextoChars: 0 },
  matematica: { maxTokens: 0, contextoChars: 0 },
  'matematica-modelo': { maxTokens: 350, contextoChars: 600 },
  'matematica-detalhado': { maxTokens: 700, contextoChars: 900 },
  leve: { maxTokens: 550, contextoChars: 600 },
  'leve-detalhado': { maxTokens: 900, contextoChars: 900 },
  conceito: { maxTokens: 550, contextoChars: 800 },
  'conceito-detalhado': { maxTokens: 1200, contextoChars: 1000 },
  codigo: { maxTokens: 900, contextoChars: 1000 },
  'codigo-detalhado': { maxTokens: 1400, contextoChars: 1200 },
  continuacao: { maxTokens: 700, contextoChars: 3000 },
  'continuacao-detalhado': { maxTokens: 1200, contextoChars: 3500 },
  memoria: { maxTokens: 550, contextoChars: 3500 },
  'memoria-detalhado': { maxTokens: 900, contextoChars: 3500 },
  factual: { maxTokens: 450, contextoChars: 3500 },
  'factual-detalhado': { maxTokens: 1200, contextoChars: 3500 },
  modulo: { maxTokens: 0, contextoChars: 0 }
};

function orcamentoPara(tipo, detalhado, matematicaDeterministica, detalhadoExtra) {
  if (tipo === 'matematica') {
    // Passo a passo sozinho e CURTO (passos + resultado); orcamento
    // grande so com detalhado explicito alem do passo a passo.
    return matematicaDeterministica ? ORCAMENTOS.matematica
      : detalhadoExtra ? ORCAMENTOS['matematica-detalhado'] : ORCAMENTOS['matematica-modelo'];
  }
  const chave = detalhado && ORCAMENTOS[tipo + '-detalhado'] ? tipo + '-detalhado' : tipo;
  return ORCAMENTOS[chave] || ORCAMENTOS.leve;
}

// Pedido detalhado: definicao unica em core/pistas.js (regra da Lu:
// "explica" sozinho/pergunta comum = normal; detalhado so explicito
// de continuar/aprofundar ou explicar frase dele citada). O contrato
// so consulta; orcamento e teto do grupo decidem pela mesma funcao.
const ehDetalhado = pistas.ehDetalhado;

// --- Sinais de intencao explicita ---

const RE_MATEMATICA_MODELO = /\b(integral|derivada|bhaskara|equacao|inequacao|logaritmo|fatoracao|simplifica|matriz|determinante|sistema linear|media|mediana|desvio padrao|variancia|probabilidade|geometria|trigonometria|seno|cosseno|tangente|limite|teorema|demonstra|algebra|calculo)\b|[∫∑√]|\bx\s*[²³^]\s*[-+−]|\bresolve\b[^.?!]*=/;
const RE_CODIGO_PEDIDO = /\b(faz|faca|cria|crie|escreve|escreva|monta|implementa|gera|corrige|corrija|conserta|debug|refatora)\b[^.?!]{0,60}\b(funcao|function|codigo|script|programa|classe|metodo|algoritmo|query|sql|regex|componente|api|endpoint)\b|\b(corrige|conserta|o que (ta|esta) errado|erro (de|nesse|neste|no))\b[^.?!]{0,40}\b(codigo|script|funcao)\b|```/;
const RE_CODIGO_TRECHO = /\b(const|let|var|function|return|console\.log|require\(|module\.exports|def\s+\w+\s*\(|class\s+\w+|import\s+\w+\s+from)\b|=>|===|!==/;
const RE_CONCEITO_CODIGO = /\b(promise|async|await|closure|callback|hoisting|escopo|variavel|array|objeto|loop|recursao|pilha|fila|arvore|grafo|hash|cache|api|http|json|banco de dados|servidor|framework|biblioteca)\b/;
const RE_ATUAL = /\b(hoje|agora|atual|atualmente|ultimas?|noticia|aconteceu|preco|cotacao|quanto (custa|vale|esta)|presidente|governador|prefeito|elenco|temporada|episodio|estreia|lancamento|onde assistir|nota|imdb|ranking|populacao|temperatura|previsao)\b/;
const RE_FACTUAL_EXPLICITO = /\b(quem (e|foi|era|sao|criou|inventou|descobriu|escreveu|dirigiu|fundou|ganhou)|quando (foi|aconteceu|nasceu|morreu|comecou|terminou|estreou|lancou)|onde (fica|foi|nasceu|aconteceu)|qual (e|foi|era) (o|a|os|as) (capital|presidente|nome|ano|data)|capital de|historia de|origem de|e verdade que|isso e verdade|confere (isso|pra mim)|pesquisa|busca|procura)\b/;
const RE_CONCEITO = /\b(o que (e|sao|significa)|como funciona|como se faz|para que serve|pra que serve|explica|explicar|definicao de|conceito de|diferenca entre|por que|porque)\b/;
const RE_MODULO = [
  ['financeiro', /\b(dolar|euro|real frente|cambio|moeda|cotacao|bitcoin|cripto|selic|ipca|cdi|ibovespa|bolsa de valores|acao|acoes|petr4|vale3|itub4)\b|\b[A-Z]{4}\d{1,2}\b/],
  ['obra', /\b(sinopse|elenco|temporadas?|episodios?|onde assistir)\b[^.?!]{0,50}\b(serie|filme|anime|manga|livro|novela)\b|\b(sinopse|resenha) (de|do|da|desse|dessa|disso)\b/],
  ['download', /\b(baixa|baixar|download|baixa ai)\b/],
  ['letra', /\b(letra (de|da|do)|manda a letra|traduz a letra)\b/],
  ['resumo', /\b(resume|resumir|resumo) (esse|este|o|a|isso|esse link|o link|o pdf|esse pdf|o epub|esse epub|o livro|esse livro|o documento)\b/],
  ['audio', /\b(transcreve|transcrever|traduz|resume) (esse|este|o) (audio|mp3)\b|que musica e essa\b/],
  ['video', /\b(resume|resumir|resumo|do que se trata|sobre o que (e|eh))\b[^.?!]{0,40}\b(video|reels|shorts|tiktok|youtube|instagram)\b/]
];
const RE_CONTINUACAO = /^(e|e ai|ainda|mas|entao|fala mais|conta mais|continua|segue|mais|e o|e a|e os|e as|tem|quem|qual|quais|quantos|quantas|quando|onde|como|por que|porque)\b/;
const RE_MEMORIA = /\b(lembra|lembrar|recorda|recordar)\b[^.?!]{0,40}\b(conversa|falamos|falei|falou|disse|dito|assunto|ontem|antes|de mim|da gente)\b|\b(consegue|conseguiria|voce|vc)\s+(lembrar|recordar)\b|\bo que (a gente|nos|eu|voce|vc|tu) (falou|falamos|conversou|conversamos|disse|discutiu|discutimos)\b|\bdo que (a gente|nos) (falou|falamos|conversou|conversamos)\b|\bconversa (de|do|da) (ontem|antes|outro dia)\b|\bqual (foi|era) o assunto\b|\b(sua|tua) memoria\b|\bo que voce (guarda|lembra|recorda)\b|\blembra de mim\b/;
// Comentario avaliativo curto sobre a resposta dele (meta-conversa):
// sem pergunta e sem sinal factual/referencial, e papo leve.
const RE_META_COMENTARIO = /^(olha|opa|eita|boa|boa essa|boa demais|mandou bem|gostei|adorei|verdade|pois e|exatamente|isso ai|isso mesmo|kkk+|haha+|rsrs+|sem textao|textao hein|respondeu sem textao|respondeu curto|respondeu rapido|agora sim|ai sim|perfeito|show|top|massa|legal)\b/;
const RE_REFERENCIAL = /\b(isso|disso|nisso|dele|dela|deles|delas|aquilo|daquilo|nele|nela)\b/;
// Continuacao da propria explicacao: "fale mais do que gostei",
// "queria a continuacao disso", "era um assunto sobre X".
const RE_CONTINUACAO_BASE = /\b(fala|fale|conta|conte) mais\b|\b(queria|quero|manda|me manda) (a )?continuacao\b|\bcontinua (isso|disso|dai|daqui|a explicacao|o assunto)\b|\bcontinuando (isso|disso|o assunto)\b|\bmais (disso|desse assunto|dessa explicacao)\b|\bdo que (eu )?gostei\b|\bera (um )?assunto (sobre|de)\b|\bo assunto era\b|\bera sobre\b/;
const RE_ASSUNTO_NOMEADO = /\bera (um )?assunto (sobre|de)\s+\S|\bo assunto era\s+\S/;
const RE_LEVE = /\b(o que (voce|vc|tu) acha|na sua opiniao|sua opiniao|voce prefere|me aconselha|conselho|o que (eu )?faco|devo|vale a pena eu|inventa|cria (uma? )?(historia|poema|piada|texto|frase|conto)|conta uma piada|me faz rir|estou (triste|cansad|feliz|ansios)|to (triste|cansad|feliz|ansios))\b/;
// Recomendacao/ranking aberto ("melhores praias do Brasil", "me
// indica um restaurante"): pergunta comum respondível, nao fato
// duro. Pesquisa nas fontes gerais e responde com base atribuindo
// o ranking as fontes; sem base, conversa leve por criterios, sem
// inventar ranking como fato e sem recusa seca de fonte.
const RE_RECOMENDACAO = /\b(melhores|mais bonit\w+|mais famos\w+|mais bem avaliados?)\b|\b(me )?(indica|recomenda|sugere|indique|recomende|sugira)\b|\bvale a pena (visitar|conhecer|ir|comer|ficar)\b|\bonde (ir|comer|ficar|passear|viajar)\b|\bqual (e|eh) (o|a) melhor\b/;
// Fio de recomendacao na janela recente: ele perguntou o estilo/
// regiao pra indicar direito, ou a pessoa pediu recomendacao ha
// pouco. Resposta curta depois disso e continuacao do fio.
const RE_PERGUNTA_CRITERIOS = /\b(prefere|preferencia|estilo|regiao|agitada|tranquila|calma)\b/;
function fioRecomendacao(janela) {
  const recentes = (Array.isArray(janela) ? janela : []).slice(-6);
  return recentes.some((msg) => {
    const texto = normalizarFrase(String((msg && msg.texto) || ''));
    if (!texto) return false;
    if (msg.quem === 'bot') {
      return /\?/.test(String(msg.texto || '')) && RE_PERGUNTA_CRITERIOS.test(texto) &&
        /\b(praia|indicar|recomend|ranking|escolher|prefere)\b/.test(texto);
    }
    return RE_RECOMENDACAO.test(texto);
  });
}

function montarContrato(tipo, extras = {}) {
  const detalhado = Boolean(extras.detalhado);
  const orcamento = orcamentoPara(tipo, detalhado, extras.matematicaDeterministica, extras.detalhadoExtra);
  return {
    tipo,
    // Compatibilidade com a camada de pistas/memoria (com/sem base).
    pista: tipo === 'factual' || tipo === 'modulo' ? 'factual'
      : tipo === 'generico' ? 'generico' : 'leve',
    formato: extras.formato || 'texto',
    modulo: extras.modulo || null,
    explicito: Boolean(extras.explicito),
    recomendacao: Boolean(extras.recomendacao),
    hipotese: Boolean(extras.hipotese),
    continuacao: Boolean(extras.continuacao),
    incerto: Boolean(extras.incerto),
    detalhado,
    detalhadoExtra: Boolean(extras.detalhadoExtra),
    exigeFonte: tipo === 'factual' || (tipo === 'modulo' && ['financeiro', 'obra'].includes(extras.modulo)),
    matematicaDeterministica: Boolean(extras.matematicaDeterministica),
    conta: extras.conta || null,
    respostaPronta: extras.respostaPronta || '',
    motivo: extras.motivo || tipo,
    quadro: extras.quadro || null,
    orcamento
  };
}

// Classifica a mensagem atual. assuntoAtivo/textoCitado so pesam em
// continuacao ambigua; intencao explicita atual sempre vence.
// A pasta do assunto (assuntos/) e detectada a parte e anexada ao
// contrato: tecnico/conscienciologia conferem a fonte principal
// oficial mesmo em conceito/continuacao (citada antiga so diz o
// assunto, nao e verdade; pacote/termo desatualizado se corrige).
function classificarContrato(texto, opcoes = {}) {
  // Quadro unico: quem chama (orquestrador) ja montou com todo o
  // estado; sem ele, monta aqui com o contexto recebido. Contrato
  // consome o quadro, nao reinterpreta provocacao/meta/entidade.
  const quadro = opcoes.quadro || intencao.montarQuadroIntencao(texto, opcoes);
  const opcoesQuadro = { ...opcoes, quadro };
  const contrato = classificarContratoInterno(texto, opcoesQuadro);
  contrato.quadro = quadro;
  const fio = opcoes.fioPV || null;
  // Roteamento por codigo na entrada: mensagem atual + citada + fio
  // PV (continuacao herda a pasta do fio) + foto/contexto decidem a
  // pasta antes de busca generica/modelo. Sem pasta: factual geral.
  const contextoAutorizado = quadro.contextoAutorizado;
  const fonteOficial = assuntos.detectarAssunto(texto, {
    citada: contextoAutorizado
      ? [opcoes.textoCitado || (fio && fio.citada) || '',
        opcoes.contextoFoto || ''].filter(Boolean).join('\n')
      : (opcoes.contextoFoto || ''),
    assunto: contextoAutorizado
      ? ((fio && fio.assunto) ||
        (opcoes.assuntoAtivo && opcoes.assuntoAtivo.assunto) || '')
      : '',
    fotoAtual: opcoes.contextoFoto || '',
    quadro
  });
  // Generico/matematica/modulo com dono proprio nao consultam pasta.
  // Hipotese conceitual tambem nao: raciocinio sem busca, sem fonte
  // oficial e sem recusa (print Everett/escalas, 2026-12-27).
  if (fonteOficial && !contrato.hipotese && !['generico', 'matematica', 'modulo', 'memoria'].includes(contrato.tipo)) {
    contrato.fonteOficial = fonteOficial;
  } else {
    contrato.fonteOficial = null;
  }
  return contrato;
}

function classificarContratoInterno(texto, opcoes = {}) {
  const bruto = String(texto || '').trim();
  const t = semVocativo(bruto);
  const detalhado = ehDetalhado(bruto, opcoes);
  // Detalhado ALEM do passo a passo ("detalhado/completo/aprofunda/
  // explica bem/fala mais"): so esse libera textao na conta.
  const detalhadoExtra = /\b(detalha|detalhad\w*|aprofund\w*|completo|completa|tudo sobre|bem explicado|explica bem)\b|\b(fala|fale|conta|conte) mais\b/.test(normalizarFrase(bruto));
  // Janela das 10 e lida sempre (RAM) pra contextualizar/classificar;
  // ela so decide em continuacao ambigua, nunca sequestra explicito.
  const janela = Array.isArray(opcoes.janela) ? opcoes.janela : [];
  const contextoForte = Boolean((opcoes.assuntoAtivo && opcoes.assuntoAtivo.assunto) ||
    String(opcoes.textoCitado || '').trim());
  const temContexto = contextoForte || janela.length > 0;
  const quadro = opcoes.quadro || null;
  // Provocacao/meta do quadro vencem modulo/contexto: leve curto,
  // sem fonte e sem herdar citada/musica/obra.
  if (quadro && quadro.ato === 'provocacao') {
    const c = montarContrato('leve', {
      explicito: true, detalhado: false, motivo: 'provocacao-dirigida', quadro,
      respostaPronta: pistas.respostaProvocacaoIronica(bruto, { ehGrupo: opcoes.ehGrupo, quadro })
    });
    c.orcamento = quadro.orcamento;
    c.exigeFonte = false;
    return c;
  }
  if (quadro && quadro.ato === 'meta') {
    const c = montarContrato(quadro.motivo === 'meta-memoria' ? 'memoria' : 'leve', {
      explicito: true, detalhado: false,
      motivo: quadro.motivo === 'meta-comentario-citado' ? 'meta-conversa' : quadro.motivo, quadro
    });
    c.orcamento = quadro.orcamento;
    c.exigeFonte = false;
    return c;
  }
  if (quadro && quadro.ato === 'correcao' && quadro.exigeFonte) {
    return montarContrato('factual', {
      explicito: true, detalhado, motivo: quadro.motivo, quadro
    });
  }

  // 1) Matematica deterministica (motor local, sem eval): zero token,
  // vence qualquer contexto. Integral polinomial, equacao simples,
  // fracao/simplificacao e aritmetica saem conferidas do codigo.
  const calculo = extrairCalculoDeterministico(bruto);
  if (calculo) {
    // Pediu passo a passo/detalhado: modelo explica, mas o resultado
    // conferido da calculadora vai junto na instrucao (nao inventa numero).
    return montarContrato('matematica', {
      explicito: true, detalhado, detalhadoExtra, matematicaDeterministica: !detalhado,
      conta: calculo, formato: 'matematica', motivo: 'calculo-' + calculo.tipoCalculo
    });
  }
  // 1b) Formula estavel conhecida (Einstein): conceito, sem fonte.
  const formula = FORMULAS_CONHECIDAS.find((f) => f.re.test(bruto) || f.re.test(t));
  if (formula) {
    return montarContrato('conceito', {
      explicito: true, detalhado, formato: 'latex', motivo: 'formula-conhecida',
      respostaPronta: formula.texto
    });
  }
  // 2) Codigo explicito (escrever/corrigir/trecho colado).
  if (RE_CODIGO_PEDIDO.test(t) || (RE_CODIGO_TRECHO.test(bruto) &&
      /\b(corrige|conserta|erro|errado|funciona|explica|o que faz)\b/.test(t))) {
    return montarContrato('codigo', { explicito: true, detalhado, formato: 'codigo', motivo: 'pedido-codigo' });
  }
  // 3) Matematica com passo a passo (integral, bhaskara, equacao).
  if (RE_MATEMATICA_MODELO.test(t) || RE_MATEMATICA_MODELO.test(bruto)) {
    return montarContrato('matematica', { explicito: true, detalhado, detalhadoExtra, formato: 'latex', motivo: 'matematica-modelo' });
  }
  // 4) Vencedor do quadro (arbitro de candidatos) manda no modulo:
  // contrato consome, nao reinterpreta com regex concorrente.
  if (quadro && quadro.vencedor && quadro.ato !== 'correcao') {
    if (quadro.vencedor === 'obra' && quadro.ato === 'continuacao') {
      return montarContrato('factual', {
        explicito: false, detalhado, continuacao: true, incerto: false,
        modulo: 'obra', motivo: quadro.motivo, quadro
      });
    }
    if (quadro.vencedor === 'codigo') {
      return montarContrato('codigo', { explicito: true, detalhado, formato: 'codigo', motivo: 'quadro-codigo', quadro });
    }
    if (['agenda', 'boas-vindas', 'pv', 'letra', 'download', 'imagem', 'leitura',
      'menu', 'video', 'resumo-video', 'resumo', 'audio', 'identificar-musica',
      'financeiro', 'obra'].includes(quadro.vencedor) &&
      ['comando', 'pergunta', 'continuacao'].includes(quadro.ato)) {
      return montarContrato('modulo', {
        explicito: true, detalhado, modulo: quadro.vencedor,
        continuacao: quadro.relacaoContexto === 'continuacao',
        motivo: quadro.motivo, quadro
      });
    }
  }
  // 4b) Modulo com dono proprio, nomeado na mensagem atual.
  for (const [modulo, re] of RE_MODULO) {
    if (re.test(t) || re.test(bruto)) {
      return montarContrato('modulo', { explicito: true, detalhado, modulo, motivo: 'modulo-' + modulo });
    }
  }
  // 4b) Memoria/meta-conversa: pergunta sobre a propria conversa/
  // memoria dele. A fonte e a memoria interna, nao a web; nunca
  // recusa de fonte. Antes do fallback factual e da continuacao.
  if (RE_MEMORIA.test(t)) {
    return montarContrato('memoria', { explicito: true, detalhado, motivo: 'memoria-interna' });
  }
  // 4c) Citada DELE + comentario curto avaliativo ("Olha respondeu
  // sem textao", "boa essa"): meta-conversa leve, sem fonte. So
  // vale sem sinal factual/referencial/pergunta de continuacao.
  const palavrasMeta = t.split(/\s+/).filter(Boolean);
  if (opcoes.respondeuBot && palavrasMeta.length <= 8 &&
      !t.includes('?') && !RE_ATUAL.test(t) && !RE_FACTUAL_EXPLICITO.test(t) &&
      !RE_REFERENCIAL.test(t) &&
      !/^(e|e ai|ainda|mas|entao|fala mais|conta mais|continua|tem|e o|e a|e os|e as)\b/.test(t) &&
      RE_META_COMENTARIO.test(t)) {
    return montarContrato('leve', { explicito: true, detalhado: false, motivo: 'meta-conversa' });
  }
  // 5) Papo generico obvio.
  const pistaBase = pistas.classificarPista(bruto, opcoes);
  if (pistaBase.pista === 'generico') {
    return montarContrato('generico', { explicito: true, motivo: 'papo-obvio' });
  }
  // 5b0) Identidade de quem pergunta ("quem sou eu?", "qual meu
  // nome?", "quem e sua dona"): memoria/meta deterministica (resposta
  // pronta na porta de autoridade), nunca factual/busca/recusa.
  if (perguntaQuemPergunta(bruto)) {
    return montarContrato('memoria', { explicito: true, detalhado: false, motivo: 'identidade-quem-pergunta' });
  }
  // 5b) Identidade dele: verdade do codigo, nao busca.
  if (ehIdentidadePropria(t, { acusacao: true })) {
    return montarContrato('leve', { explicito: true, detalhado, motivo: 'identidade-propria' });
  }
  // 5b2) Continuacao com base: citada antiga DELE, fio grupo->PV ou
  // encaminhada longa da explicacao dele no PV. A base e a citada/fio/
  // material trazido; nomear o assunto nao e pedir fato novo. Fato
  // atual explicito (preco/hoje/noticia) continua factual abaixo.
  const fioPV = opcoes.fioPV && (opcoes.fioPV.assunto || opcoes.fioPV.citada) ? opcoes.fioPV : null;
  const citadaDele = Boolean(opcoes.respondeuBot && String(opcoes.textoCitado || '').trim());
  const encaminhadaLongaPV = Boolean(opcoes.encaminhada && !opcoes.ehGrupo &&
    bruto.length >= 300);
  // Audio citado ja transcrito e material trazido pela pessoa, igual
  // a encaminhada longa: a base e o que ela ouviu/mandou, "poderia
  // falar sobre?" nao e fato novo sem assunto. Fato atual explicito
  // continua factual com a transcricao como contexto.
  const audioCitadoBase = Boolean(opcoes.audioCitadoTranscrito &&
    String(opcoes.textoCitado || '').trim());
  const pedeContinuacao = RE_CONTINUACAO_BASE.test(t);
  if (!RE_ATUAL.test(t) && !RE_FACTUAL_EXPLICITO.test(t) && !RE_LEVE.test(t) &&
      ((pedeContinuacao && (citadaDele || fioPV)) ||
       (fioPV && (RE_CONTINUACAO.test(t) || RE_REFERENCIAL.test(t))) ||
       encaminhadaLongaPV || audioCitadoBase)) {
    return montarContrato('continuacao', {
      explicito: true, detalhado, continuacao: true,
      motivo: audioCitadoBase && !pedeContinuacao ? 'audio-citado-base'
        : encaminhadaLongaPV && !pedeContinuacao ? 'encaminhada-base' : 'continuacao-base'
    });
  }
  // Nomear o assunto sem base ("era um assunto sobre Baileys"): e
  // conceito estavel, explica sem fonte em vez de recusar.
  if (RE_ASSUNTO_NOMEADO.test(t) && !RE_ATUAL.test(t)) {
    return montarContrato('conceito', {
      explicito: true, detalhado, formato: 'texto', motivo: 'assunto-nomeado'
    });
  }
  // 5b3) Quadro: continuacao autorizada de obra e factual com fonte;
  // comando de modulo conhecido nao e roubado por contexto ativo.
  if (quadro && quadro.ato === 'continuacao' && quadro.modulo === 'obra') {
    return montarContrato('factual', {
      explicito: false, detalhado, continuacao: true, incerto: false,
      motivo: quadro.motivo, quadro
    });
  }
  if (quadro && quadro.ato === 'comando' &&
      ['financeiro', 'obra', 'download', 'letra', 'resumo', 'audio', 'video'].includes(quadro.modulo)) {
    return montarContrato('modulo', {
      explicito: true, detalhado, modulo: quadro.modulo,
      continuacao: quadro.relacaoContexto === 'continuacao',
      motivo: quadro.motivo, quadro
    });
  }
  // 5c) Continuacao referencial com contexto forte herda o assunto
  // (Happy!: "e o elenco?"), mesmo citando termo factual.
  if (contextoForte && /^(e|e ai|ainda|mas|entao|fala mais|conta mais|continua|tem|e o|e a|e os|e as)\b/.test(t)) {
    return montarContrato('factual', {
      explicito: false, detalhado, continuacao: true, incerto: true,
      motivo: 'continuacao-contexto'
    });
  }
  // 5d) Recomendacao/ranking aberto: factual com busca, mas marcado
  // pra nunca virar recusa seca se a busca nao trouxer base.
  if (RE_RECOMENDACAO.test(t) && !RE_ATUAL.test(t)) {
    return montarContrato('factual', {
      explicito: true, detalhado, recomendacao: true, motivo: 'recomendacao'
    });
  }
  // 5d2) Resposta curta a pergunta de criterios que ELE fez na
  // recomendacao sem base ("tu prefere praia agitada ou tranquila?")
  // herda o fio de recomendacao: pesquisa/atribui ou ajuda por
  // criterios, nunca factual duro com recusa seca. O fio sobrevive
  // as recusas intermediarias (janela recente), mas intencao
  // explicita atual (modulo/fato atual acima) continua vencendo.
  const palavrasAtual = t.split(/\s+/).filter(Boolean);
  if (palavrasAtual.length <= 12 && !RE_ATUAL.test(t) &&
      !RE_FACTUAL_EXPLICITO.test(t) && fioRecomendacao(janela)) {
    return montarContrato('factual', {
      explicito: false, detalhado, recomendacao: true, continuacao: true,
      incerto: true, motivo: 'recomendacao-continuacao'
    });
  }
  // 6) Fato atual/verificavel nomeado: exige fonte.
  if (RE_ATUAL.test(t) || RE_FACTUAL_EXPLICITO.test(t)) {
    return montarContrato('factual', { explicito: true, detalhado, motivo: 'fato-atual' });
  }
  // 6b) Hipotese/conceitual/raciocinio ("poderiamos usar uma
  // explicacao que so funciona em certas escalas?"): conceito sem
  // busca, marcando hipotese x fato; nunca recusa de fonte. Fato
  // atual/especifico ja caiu no passo 6 acima e segue com fonte.
  if (!RE_LEVE.test(t) && pistas.ehHipoteseConceitual(bruto)) {
    return montarContrato('conceito', {
      explicito: true, detalhado, hipotese: true, formato: 'texto',
      motivo: 'hipotese-conceitual'
    });
  }
  // 7) Conceito estavel: explica sem fonte (promise, fotossintese...).
  if (RE_CONCEITO.test(t) || detalhado) {
    const formato = RE_CONCEITO_CODIGO.test(t) ? 'codigo' : 'texto';
    return montarContrato('conceito', { explicito: true, detalhado, formato, motivo: 'conceito-estavel' });
  }
  // 8) Opiniao/criativo/conselho.
  if (RE_LEVE.test(t) || pistaBase.motivo === 'identidade-propria') {
    return montarContrato('leve', { explicito: true, detalhado, motivo: 'opiniao-criativo' });
  }
  // 9) Continuacao ambigua: so aqui o contexto ativo decide.
  // Citada sozinha NAO torna texto curto continuacao factual: exige
  // sinal de continuacao/referencial ou assunto ativo de verdade.
  if ((temContexto && RE_CONTINUACAO.test(t)) ||
      (opcoes.assuntoAtivo && opcoes.assuntoAtivo.assunto && RE_REFERENCIAL.test(t))) {
    return montarContrato('factual', {
      explicito: false, continuacao: true, incerto: true, detalhado,
      motivo: 'continuacao-contexto'
    });
  }
  // 10) Fallback da camada de pistas (incerto nunca chuta sozinho).
  if (pistaBase.pista === 'factual') {
    return montarContrato('factual', { explicito: false, incerto: pistaBase.incerto, detalhado, motivo: pistaBase.motivo });
  }
  return montarContrato('leve', { explicito: false, incerto: true, detalhado, motivo: pistaBase.motivo });
}

// Trava deterministica do passo a passo de conta (print 18:44):
// texto para no paragrafo do Resultado; extrapolacao (derivada
// seguinte, generalizacao, oferta de continuar) nao sai, salvo
// detalhado explicito alem do passo a passo.
function apararPassoAPasso(texto, contrato) {
  const bruto = String(texto || '');
  if (!contrato || contrato.tipo !== 'matematica' || contrato.detalhadoExtra ||
      contrato.matematicaDeterministica) return bruto;
  const paragrafos = bruto.split(/\n\s*\n/);
  const idxResultado = paragrafos.findIndex((p) => /\bresultado\b\s*:/i.test(p));
  let mantidos = idxResultado >= 0 ? paragrafos.slice(0, idxResultado + 1) : paragrafos;
  mantidos = mantidos.filter((p, i) => i === idxResultado ||
    !/\b(segunda|terceira|quarta) derivada\b|quer que eu continue|boa pr[aá]tica/i.test(p));
  let saida = mantidos.join('\n\n').trim();
  // Teto duro sem cortar o resultado: apara paragrafos do meio.
  while (saida.length > 1400 && mantidos.length > 2) {
    mantidos.splice(mantidos.length - 2, 1);
    saida = mantidos.join('\n\n').trim();
  }
  return saida;
}

// Scaffold de raciocinio (pedido da Lu: logica geral, nao remendo
// factual): ~285 caracteres (~70 tokens de entrada), so nos tipos
// que raciocinam. Invisivel: nao vira textao nem segunda passagem
// (segunda chamada custaria outra resposta inteira; scaffold na
// mesma chamada e o custo aceitavel).
const RACIOCINIO = ' Raciocinio invisivel (nao narre): confira a definicao de cada termo e o que foi pedido; derive sem pular elo; teste um caso simples ou limite; simbolos, unidades e nomes coerentes do inicio ao fim; separe definicao, exemplo e conclusao; incerto, admita em vez de afirmar.';

// Instrucao curta por contrato (prompt enxuto: so o que o tipo pede).
function instrucaoContrato(contrato) {
  switch (contrato.tipo) {
    case 'codigo':
      // Entendimento de codigo (pedido da Lu): instrucao enxuta so
      // neste tipo (~150 tokens de entrada), saida no mesmo teto.
      return '\n[Codigo]: antes de mandar, confira mentalmente sintaxe, nomes e fluxo executando um caso simples na cabeca. ' +
        'Codigo completo em bloco ``` (sem linguagem apos as crases), explicacao curta fora do bloco, nenhum emoji dentro, sem parar no meio. ' +
        'Explicar: conceito direto + exemplo curto que roda. Corrigir: devolva o trecho inteiro corrigido e diga em 1 linha o que mudou e por que, erro logico inclusive, nao so sintaxe. ' +
        'Nao invente API, funcao ou pacote: nome exato so com base na fonte oficial do assunto; sem base, diga que nao confirmou. ' +
        'Se o trecho nao bastar pra corrigir com seguranca, admita e peca o resto (erro completo/contexto), sem chutar.' + RACIOCINIO;
    case 'conceito':
      return '\n[Conceito]: explique o conceito de forma direta' +
        (contrato.detalhado ? ' e detalhada' : ' e curta') +
        ', sem afirmar fato atual (preco, data recente, elenco, noticia) de cabeca; se a pergunta pedir fato atual, diga que nao confirmou.' +
        (contrato.hipotese
          ? ' Pergunta hipotetica/de raciocinio: responda raciocinando sobre a hipotese proposta, separando o que e fato estabelecido do que e hipotese/interpretacao ainda nao comprovada; teste onde a ideia funciona e onde quebra (escala, limite, caso simples); nao recuse por falta de fonte e nao apresente a hipotese como verdade confirmada.'
          : '') +
        ' Precisao matematica/tecnica: nao confunda objeto, dominio, contradominio e representacao em coordenadas; carta e o par (aberto, mapa), parametrizacao e o mapa inverso no dominio de parametros (com restricoes de injetividade/periodo), transicao e entre cartas da MESMA variedade, representacao de funcao entre variedades e composicao carta-inversa o funcao o parametrizacao; abertos de espacos diferentes nao se sobrepoem, correspondem pela funcao (encolhendo o dominio se preciso); nao chame vetor de unitario nem afirmacao de norma sem conferir a conta.' +
        (contrato.formato === 'codigo'
          ? ' Exemplo curto em bloco ``` que roda de verdade: confira sintaxe e nomes mentalmente com um caso simples, nenhum emoji dentro do codigo, e nao invente API ou pacote sem base oficial.'
          : '') + RACIOCINIO;
    case 'matematica':
      return '\n[Matematica]: mostre a conta passo a passo CURTO: no maximo 4 passos curtos e o resultado, e PARE no resultado. Sem derivada seguinte, sem generalizacao longa, sem "quer que eu continue?"' +
        (contrato.detalhadoExtra ? ' (pediram detalhado: pode aprofundar, sem enrolar).' : ' (so aprofunde se pedirem detalhado).') +
        ' Precisao matematica/tecnica: nao confunda objeto, dominio, contradominio e representacao em coordenadas; carta e o par (aberto, mapa), parametrizacao e o mapa inverso no dominio de parametros (com restricoes de injetividade/periodo), transicao e entre cartas da MESMA variedade, representacao de funcao entre variedades e composicao carta-inversa o funcao o parametrizacao; abertos de espacos diferentes nao se sobrepoem, correspondem pela funcao (encolhendo o dominio se preciso); nao chame vetor de unitario nem afirmacao de norma sem conferir a conta.' +
        ' Formula complicada vai sozinha em bloco $$...$$ (vira imagem desenhada), o resto em notacao legivel no WhatsApp sem LaTeX cru, resultado claro no fim. Voce mesmo manda a imagem da formula: nunca sugira Canva, Photoshop ou app de texto-para-imagem.' +
        (contrato.conta ? ' Resultado ja conferido pela calculadora dele: ' +
          respostaMatematica(contrato.conta) + ' Explique o caminho ate ele sem trocar nenhum numero.' : '') + RACIOCINIO;
    case 'leve':
      return '\n[Conversa leve]: responda curto e direto, sem afirmar fato novo verificavel (nome, data, numero, preco) de cabeca.';
    case 'memoria':
      return '\n[Memoria]: responda SO com a memoria interna acima (trocas guardadas, janela das 10, fatos e temas). ' +
        'Se o periodo/assunto pedido nao estiver nela, diga honestamente que nao tem essa conversa guardada: ' +
        'voce so guarda as trocas em que participou nas ultimas 24h (ate 10 trocas) e le as 10 ultimas mensagens pra se situar. ' +
        'Nunca invente lembranca e nunca responda que nao confirmou na fonte.';
    case 'continuacao':
      return '\n[Continuacao]: continue a explicacao a partir do assunto da base acima (citada antiga, fio do PV ou material encaminhado), ' +
        'sem repetir o que ja foi dito e sem perguntar sobre o que e. ' +
        'A citada antiga pode estar desatualizada: detalhe tecnico/termo exato so vale conferido na fonte oficial do assunto (material acima, se houver). ' +
        'Nao afirme fato atual novo (preco, data recente, noticia) de cabeca; se pedirem fato atual, diga que nao confirmou.';
    case 'factual':
      return contrato.recomendacao
        ? '\n[Recomendacao]: responda com o material da busca, atribuindo o ranking/escolha as fontes (ranking e opiniao de quem listou, nao fato absoluto); nome, lugar, data ou numero fora do material nao entra.' + RACIOCINIO
        : '\n[Factual]: responda somente com o material da busca; nome, data ou numero fora do material nao entra. Lista/classificacao (racas, tipos, grupos, exemplos): cada item so entra se estiver literalmente no material; item sem suporte corta, nao complete a lista de memoria.' + RACIOCINIO;
    default:
      return '';
  }
}

const RESPOSTA_MEMORIA_VAZIA = 'Não tenho essa conversa guardada aqui. Só guardo as trocas comigo das últimas 24h (até 10 trocas) e leio as 10 últimas mensagens pra me situar; conversa em que não participei não fica. 🙄';

module.exports = {
  ORCAMENTOS,
  RESPOSTA_MEMORIA_VAZIA,
  classificarContrato,
  instrucaoContrato,
  apararPassoAPasso,
  extrairContaPura,
  avaliarExpressao,
  respostaConta,
  extrairCalculoDeterministico,
  respostaMatematica,
  normalizarPedidoMatematica,
  parsePolinomio,
  formatarNumero,
  validarCompletude,
  mesclarContinuacao,
  apararIncompleto,
  aplicarContratoSaida,
  ehDetalhado
};
