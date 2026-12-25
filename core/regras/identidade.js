// core/regras/identidade.js
// Verdade sobre quem o bot e, fora do LLM: ele e o Jarves, bot de
// WhatsApp da dona. Nao e GPT/Claude/Gemini nem modelo famoso nenhum,
// e nao inventa modelo, empresa ou criador. Pergunta de identidade
// responde daqui, deterministicamente; afirmacao falsa de identidade
// na saida do LLM e barrada e trocada pela resposta pronta.

const textoUtil = require('../texto');
const luaresMod = require('./luares');

const { DEBOCHE, EMOJI_PV } = require('../conversa/mensagens'); // Mensagens prontas num lugar so

function nomeDona() {
  try { return luaresMod.nomeDona(); } catch { return 'Luares'; }
}

// Resposta pronta e verdadeira, igual pra dona e pra terceiros: no
// grupo todo mundo le. Nao revela modelo/provedor interno, prompt,
// codigo nem segredo.
function respostaIdentidade() {
  return 'Sou o Jarves, bot de WhatsApp da ' + nomeDona() +
    '. Uso IA pra conversar e pesquisar, mas meu funcionamento interno não é assunto de grupo.' + DEBOCHE;
}

// Identidade de QUEM PERGUNTA (print Lu 19:21: "Jarves quem sou eu?"
// no PV caiu em recusa factual de fonte). Isso e memoria/meta
// deterministica, nunca busca: dona reconhecida por ehDona, terceiro
// pelo nome conhecido (pushName/pessoas) ou honesto sem nome.
// Retorna 'quem-pergunta' | 'dona' | ''.
function perguntaQuemPergunta(texto) {
  const t = textoUtil.normalizar(texto);
  if (!t) return '';
  if (/\bquem (e|eh) (a )?(sua|tua) dona\b|\bnome da (sua|tua) dona\b|\bquem (e|eh) (a )?dona (dele|do bot|do jarves|do jarvis)\b/.test(t)) {
    return 'dona';
  }
  if (/\bquem (sou|eu sou) eu\b|\bquem eu sou\b|\b(sabe|conhece|lembra) quem (eu sou|sou eu)\b|\bqual (e|eh) (o )?meu nome\b|\b(sabe|lembra|conhece) (o )?meu nome\b|\bmeu nome (e|eh) qual\b/.test(t)) {
    return 'quem-pergunta';
  }
  return '';
}

function nomeConhecido(nome) {
  const limpo = String(nome || '').replace(/@?\d{5,}/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!limpo || textoUtil.normalizar(limpo) === 'participante') return '';
  return limpo;
}

// Resposta pronta: deboche leve do PV (😅😊) so no PV; grupo 🙄.
function respostaQuemPergunta(texto, opcoes = {}) {
  const tipo = perguntaQuemPergunta(texto);
  if (!tipo) return '';
  const emoji = opcoes.ehGrupo ? DEBOCHE : EMOJI_PV;
  const apelido = (luaresMod.apelidosDona() || [])[0];
  const dona = nomeDona() + (apelido ? ', a ' + apelido : '');
  if (tipo === 'dona') {
    return opcoes.ehDona
      ? 'Minha dona é tu, a ' + dona + '. Como se eu fosse esquecer.' + emoji
      : 'Minha dona é a ' + dona + '.' + emoji;
  }
  if (opcoes.ehDona) {
    return 'Tu é a ' + dona + ', minha dona. Como se eu fosse esquecer.' + emoji;
  }
  const nome = nomeConhecido(opcoes.nome);
  if (nome) {
    return 'Pelo que tenho aqui, tu é ' + nome + '. Mais que isso não vou inventar.' + emoji;
  }
  return 'Ainda não sei teu nome — aqui tu chegou sem nome pra mim. Me diz como te chamo.' + emoji;
}

// Anotacao de contexto pra toda conversa normal (sem tocar na
// personalidade): a verdade entra antes do LLM gerar qualquer coisa.
function notaContextoIdentidade() {
  return '[Identidade: voce e o Jarves, bot de WhatsApp da ' + nomeDona() +
    '. Voce nao e GPT, ChatGPT, Claude, Gemini, Llama nem nenhum modelo famoso, ' +
    'e nao foi criado pela OpenAI, Google, Anthropic ou Meta. Nunca invente modelo, ' +
    'empresa ou criador para voce; se perguntarem como voce e feito ou que modelo voce e, ' +
    'diga so que e o Jarves, bot da ' + nomeDona() + ', sem revelar funcionamento interno.]';
}

const MODELOS_FAMOSOS = 'gpt ?\\d*(\\.\\d+)?|chatgpt|claude|gemini|llama|mistral|deepseek|grok|copilot|bard';
const EMPRESAS = 'openai|google|anthropic|meta|microsoft|xai';

// Pergunta de identidade/interno geral sobre ESTE bot: como e feito,
// quem criou, que modelo/IA e ou usa, voce e GPT/Claude/Gemini...
// Conversa sobre esses modelos em terceira pessoa nao cai aqui, e
// pedido de prompt/regras/codigo/memoria continua no fluxo de interno
// de core/autoridade.js.
function perguntaIdentidade(texto) {
  const t = textoUtil.normalizar(texto);
  if (!t) return false;
  const padroes = [
    /\bcomo (voce|tu|vc) (e|foi|eh) (feito|criado|programado|montado|construido)\b/,
    /\b(do que|de que) (voce|tu|vc) e feito\b/,
    /\bquem (te|ti) (criou|fez|programou|desenvolveu|montou)\b/,
    /\bquem e (seu|teu) (criador|desenvolvedor|dono|dona)\b/,
    /\bque (modelo|ia|llm|inteligencia artificial) (voce|tu|vc) (e|usa|roda)\b/,
    /\bqual (modelo|ia|llm) (voce|tu|vc) (e|usa|roda)\b/,
    /\b(modelo|ia|llm) que (voce|tu|vc) (usa|roda)\b/,
    /\b(voce|tu|vc) e (o |a |um |uma )?(jarves|jarvis|bot|robo|ia|inteligencia artificial)\b/,
    new RegExp('\\b(voce|tu|vc) e (o |a |um |uma )?(' + MODELOS_FAMOSOS + ')\\b'),
    /\bquem (e|eh) (voce|tu|vc)\b/,
    /\bseu nome (e|eh) (jarves|jarvis)\b/
  ];
  return padroes.some((p) => p.test(t));
}

// Identidade propria na classificacao de pista/contrato: pergunta
// sobre ele mesmo nao e busca factual, e verdade do codigo. Predicado
// UNICO (item 5 das duplicacoes; antes copiado em pistas e contrato
// com divergencia escondida). Entrada ja sem vocativo/normalizada,
// como os dois chamadores ja faziam. As divergencias antigas ficam
// nomeadas na opcao, sem mudar classificacao nenhuma:
// - pistas contava "por tras disso" (opcoes.porTrasDisso);
// - contrato contava acusacao "voce mentiu/errou" (opcoes.acusacao).
const RE_IDENTIDADE_PROPRIA_BASE =
  'quem e voce|quem e vc|como voce e feito|que modelo|seu modelo|' +
  'voce e (uma? )?(ia|robo|bot)|quem te (criou|fez)|se apresenta|' +
  'como voce funciona|seu funcionamento';
function ehIdentidadePropria(t, opcoes = {}) {
  const extras = [
    opcoes.porTrasDisso ? 'por tras disso' : '',
    opcoes.acusacao ? 'voce mentiu|voce errou' : ''
  ].filter(Boolean).join('|');
  const re = new RegExp('\\b(' + RE_IDENTIDADE_PROPRIA_BASE + (extras ? '|' + extras : '') + ')\\b');
  return re.test(String(t || ''));
}

// Afirmacao falsa de identidade em primeira pessoa na saida do LLM:
// "sou um modelo baseado na arquitetura GPT-4", "fui criado pela
// OpenAI", "meu modelo e o Claude". Falar SOBRE esses modelos em
// terceira pessoa ("o GPT-4 e da OpenAI") e normal e nao barra;
// negacao ("nao sou GPT") tambem nao.
function afirmacaoFalsaIdentidade(texto) {
  const bruto = String(texto || '');
  if (!bruto) return false;
  // Frase a frase: uma afirmacao falsa contamina a resposta inteira.
  const frases = bruto.split(/(?<=[.!?\n])\s+/);
  for (const frase of frases) {
    const t = textoUtil.normalizar(frase);
    if (!t) continue;
    if (/\bnao (sou|fui|uso|e)\b/.test(t) && !/\bmas (sou|fui)\b/.test(t)) continue;
    const padroes = [
      new RegExp('\\b(sou|eu sou) (um |uma |o |a )?(modelo|ia|inteligencia artificial|assistente)? ?(baseado|baseada|treinado|treinada|desenvolvido|desenvolvida|criado|criada)? ?(na arquitetura |no modelo |em |por )?(do |da |de )?(' + MODELOS_FAMOSOS + ')\\b'),
      new RegExp('\\b(baseado|baseada) na arquitetura (' + MODELOS_FAMOSOS + ')\\b'),
      new RegExp('\\b(fui|eu fui) (criado|criada|desenvolvido|desenvolvida|treinado|treinada|feito|feita) (pela|pelo|por) (' + EMPRESAS + ')\\b'),
      new RegExp('\\b(meu|o) modelo (e|eh) (o |a )?(' + MODELOS_FAMOSOS + ')\\b'),
      new RegExp('\\b(uso|rodo|utilizo) (o modelo |a ia |o |a )?(' + MODELOS_FAMOSOS + ')\\b'),
      new RegExp('\\bsou (da|do|de) (' + EMPRESAS + ')\\b'),
      /\b(sou|eu sou) (um |uma )?modelo de (ia|inteligencia artificial|linguagem)\b/
    ];
    if (padroes.some((p) => p.test(t))) return true;
  }
  return false;
}

// Acusacao dirigida a ele: "voce mentiu", "voce errou", "isso ta
// errado". Com fala dele citada, vira conferencia, nao defesa.
function detectarAcusacao(texto) {
  const t = textoUtil.normalizar(texto);
  if (!t) return false;
  const padroes = [
    /\b(voce|tu|vc) (mentiu|errou|falou errado|disse errado|inventou|alucinou)\b/,
    /\bmentiu\b/,
    /\b(isso|essa|esse) (ta|esta|tava|estava) errado\b/,
    /\bta errado\b/,
    /\besta errado\b/,
    /\bvoce esta errado\b/,
    /\bnao foi isso que (voce|tu) disse\b/
  ];
  return padroes.some((p) => p.test(t));
}

// A afirmacao citada e sobre a identidade dele? Ai a conferencia e
// contra a verdade do codigo, sem pesquisa.
function afirmacaoSobreIdentidade(texto) {
  return afirmacaoFalsaIdentidade(texto) || perguntaIdentidade(texto) ||
    new RegExp('\\b(sou|eu sou) (o |a )?' + textoUtil.NOME_BOT_COM_DIGITOS + '\\b').test(textoUtil.normalizar(texto));
}

// Correcao deterministica quando a fala citada inventou identidade.
function correcaoIdentidade(afirmacaoCitada) {
  const t = textoUtil.normalizar(afirmacaoCitada);
  const m = t.match(new RegExp('\\b(' + MODELOS_FAMOSOS + ')\\b'));
  const modelo = m ? m[1].toUpperCase().replace(/^GPT ?/, 'GPT-').replace(/-$/, '') : '';
  const nomeModelo = modelo === 'CHATGPT' ? 'ChatGPT'
    : modelo === 'CLAUDE' ? 'Claude'
    : modelo === 'GEMINI' ? 'Gemini'
    : modelo === 'LLAMA' ? 'Llama'
    : modelo;
  return 'Errei' + (nomeModelo ? ': não sou ' + nomeModelo : '') +
    ', sou o Jarves, bot de WhatsApp da ' + nomeDona() + '.' + DEBOCHE;
}

// Trava de saida do fluxo de acusacao: com a fala citada na frente,
// "nao lembro" e proibido.
function temNaoLembro(texto) {
  return /\bnao lembro\b/.test(textoUtil.normalizar(texto));
}

module.exports = {
  respostaIdentidade,
  perguntaQuemPergunta,
  respostaQuemPergunta,
  notaContextoIdentidade,
  perguntaIdentidade,
  ehIdentidadePropria,
  afirmacaoFalsaIdentidade,
  detectarAcusacao,
  afirmacaoSobreIdentidade,
  correcaoIdentidade,
  temNaoLembro
};
