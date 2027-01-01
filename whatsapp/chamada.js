// whatsapp/chamada.js
// Tocar no nome do Jarves nao e o mesmo que chamar o Jarves.
// Classifica, de forma deterministica, a mensagem de grupo em tres
// niveis (regra discutida e aprovada pela dona):
//
// 1. "terceira-pessoa": falam DELE no texto atual, nao com ele
//    ("o Jarvis mentiu", "chamou o Jarvis de mentiroso"). Nao
//    responde texto; reage 🙂 na mensagem. So entra na janela das
//    10, nao salva troca na curta, nao vira fato. Nome so dentro do
//    texto citado NAO e terceira pessoa: citar mensagem que fala
//    dele nao e falar com ele nem dele — silencio total, sem reacao,
//    so janela das 10 (decisao da dona, 2026-12-25).
// 2. "nao-e-pra-ele": disseram explicitamente que nao e pra ele
//    ("a msg nao e pra vc", "nao te chamei"), mesmo com vocativo.
//    Silencio total: sem texto, sem reacao, sem oferecer ajuda.
// 3. Sem vocativo, sem @ real e sem citar fala dele com
//    pedido/pergunta/continuacao: nao foi chamado. Silencio total,
//    so janela das 10 — mesmo com o nome solto na frase, midia com
//    legenda curta ("Aqui."), contexto quente ou pendente aberto.
//    Ambiguidade nao ressuscita conversa que nao era com ele.
//
// "chamado" e o chamado de verdade: vocativo com pergunta/pedido,
// afirmacao dirigida a ele ("Jarvis, voce errou nisso" segue para o
// fluxo de pensamento critico que ja existe), marcacao @ com
// pergunta/pedido, resposta/citacao a fala dele e PV.

const { normalizarFrase, NOME_BOT, temNomeBot, semVocativo } = require('../core/texto'); // Nome do bot mora em core/texto.js
const { ehSaudacaoCartinha } = require('../core/conversa/boas-vindas'); // Saudacao curta da dona: "Bem vindo @pessoa (Jarv)"

const NOME = NOME_BOT;

// Limpeza da chamada = normalizarFrase (pontuacao fica, espacos colapsam).
const limpar = normalizarFrase;

// temNome canonico (core/texto.js): normaliza por dentro, entao
// texto ja limpo aqui dentro continua classificando igual.
const temNome = temNomeBot;

// "Nao e pra voce" explicito vence vocativo, mencao e citacao.
const NAO_E_PRA_ELE = [
  /\bnao (e|era|foi) (pra|para) (vc|voce|ti)\b/,
  /\b(mensagem|msg) nao (e|era|foi) (pra|para) (vc|voce|ti)\b/,
  /\bnao (e|era) com (vc|voce|ti)\b/,
  /\bnao te chamei\b/,
  /\bnao chamei (vc|voce)\b/,
  /\bninguem te chamou\b/,
  /\bnao (falei|estava falando|tava falando) com (vc|voce|ti)\b/,
  /\bnao te perguntei\b/,
  /\bso citei (seu nome|o nome dele|vc|voce|ele)\b/,
  /\bso mencionei (seu nome|o nome dele|vc|voce|ele)\b/,
  /\b(era|foi) so (um )?exemplo\b/,
  /\bso (um )?exemplo\b/,
  /\bnao precisa responder\b/,
  /\bnao era (pra|para) (vc|voce) responder\b/
];

function disseQueNaoEPraEle(t) {
  return NAO_E_PRA_ELE.some((re) => re.test(t));
}

// Verbos de pedido/comando dirigidos a ele logo apos o nome.
const PEDIDOS = [
  'baixa', 'baixar', 'manda', 'mandar', 'explica', 'explicar', 'faz', 'fazer',
  'cria', 'criar', 'resume', 'resumir', 'traduz', 'traduzir', 'procura',
  'procurar', 'busca', 'buscar', 'olha', 'olhar', 'vem', 'ajuda', 'ajudar',
  'responde', 'responder', 'conta', 'contar', 'mostra', 'mostrar', 'gera',
  'gerar', 'escreve', 'escrever', 'calcula', 'calcular', 'pesquisa',
  'pesquisar', 'toca', 'envia', 'enviar', 'continua', 'continuar', 'para',
  'espera', 'escuta', 've', 'diz', 'fala', 'falar', 'chama', 'chamar',
  'lembra', 'lembrar', 'apaga', 'apagar', 'salva', 'salvar', 'verifica',
  'confere', 'analisa', 'descreve', 'le', 'ler', 'ouve', 'pensa', 'decide',
  'da', 'dar', 'recebe', 'receber', 'acolhe', 'acolher',
  'apresenta', 'apresente', 'apresentar'
];
const RE_PEDIDO = new RegExp('^(' + PEDIDOS.join('|') + ')\\b');

const PERGUNTAS = /^(quanto|quantos|quantas|qual|quais|quem|onde|quando|como|por ?que|o que|que|cade|sera|pode|consegue|sabe|quer|vai|ta|esta|tem|foi|e verdade)\b/;
const SEGUNDA_PESSOA = /\b(voce|vc|tu|te|teu|tua|seu|sua|contigo)\b/;

// Falando DELE em terceira pessoa: artigo/preposicao antes do nome, nome
// como objeto de verbo de terceiro, ou nome + verbo em terceira pessoa
// sem vocativo ("Jarvis mentiu", "o Jarvis caiu", "pergunta pro Jarvis").
function terceiraPessoa(t) {
  if (new RegExp('\\b(o|a|esse|essa|este|esta|aquele|aquela|meu|minha|do|da|de|pro|pra o|pra a|para o|para a|ao|no|na|com o|com a)\\s+' + NOME + '\\b').test(t)) return true;
  if (new RegExp('\\b(chamou|chama|fala|falou|pergunta|perguntou|perguntar|pede|pediu|pedir|diz|disse|viu|conhece|usa|usou|testa|testou|queria|quer)\\s+(o\\s+|a\\s+|pro\\s+|pra\\s+|para\\s+)?' + NOME + '\\b').test(t)) return true;
  // Nome no inicio seguido de verbo/afirmacao em terceira pessoa, sem
  // virgula de vocativo e sem pergunta: "jarvis mentiu ontem".
  if (new RegExp('^' + NOME + '\\s+(mentiu|caiu|errou|falou|disse|fez|e|foi|era|ta|esta|tava|pode|consegue|sabe|quer|mora|trabalha|serve|funciona|respondeu|demorou|sumiu|voltou|chegou)\\b').test(t) && !t.includes('?')) return true;
  // Comparacao/opiniao sobre ele: "jarvis e melhor que..."
  if (new RegExp('\\b' + NOME + '\\s+(e|eh)\\s+(melhor|pior|mais|muito|bem|um|uma|o|a)\\b').test(t)) return true;
  return false;
}

// Vocativo de verdade: nome no inicio (com saudacao opcional) seguido de
// pontuacao, pedido, pergunta ou segunda pessoa; nome entre virgulas;
// nome no fim apos virgula; ou so o nome chamando.
function vocativo(t) {
  const semSaudacao = t.replace(/^(oi|ola|eai|e ai|opa|fala|bom dia|boa tarde|boa noite|hey|ei)[,!\s]+/, '');
  if (new RegExp('^@?' + NOME + '[?!.]*$').test(semSaudacao)) return true; // "Jarvis" / "Jarvis?"
  const inicio = semSaudacao.match(new RegExp('^@?' + NOME + '\\b\\s*([,!:?])?\\s*(.*)$'));
  if (inicio) {
    const resto = (inicio[2] || '').trim();
    if (inicio[1]) return true; // "Jarvis, ..." / "Jarvis! ..."
    if (!resto) return true;
    if (RE_PEDIDO.test(resto) || PERGUNTAS.test(resto)) return true; // "Jarves baixa isso"
    // Saudacao antes do pedido nao esconde o pedido:
    // "Jarvis bom dia, baixa isso" continua chamado de verdade.
    const restoSemSaudacao = resto.replace(/^(bom dia|boa tarde|boa noite|oi|ola|opa|e ai|eai|tudo bem)[,!?\s]+/, '');
    if (restoSemSaudacao !== resto &&
        (RE_PEDIDO.test(restoSemSaudacao) || PERGUNTAS.test(restoSemSaudacao))) return true;
    if (/^(sinopse|resumo|letra|traducao|preco|cotacao|musica|filme|serie|anime|manga|link|audio|foto|video)\b/.test(resto)) return true; // "Jarver sinopse da serie feliz"
    if (/^(menu|funcoes|comandos)( por favor)?[?!.]*$/.test(resto)) return true; // "Jarvis menu" sem virgula (print Lu 2026-12-26)
    if (/^(se apresenta|apresenta[- ]se|quem e (voce|vc|tu))( por favor)?[?!.]*$/.test(resto)) return true; // carta de apresentacao
    if (SEGUNDA_PESSOA.test(resto)) return true; // "Jarvis voce errou nisso"
    if (t.includes('?')) return true; // "Jarvis quanto e 2+2?"
    return false;
  }
  // "..., Jarvis, ..." / "..., Jarvis?" / "baixa isso, Jarvis"
  if (new RegExp(',\\s*@?' + NOME + '\\b\\s*([,?!.]|$)').test(t)) return true;
  if (new RegExp('^(menu|funcoes|comandos)\\s+@?' + NOME + '[?!.]*$').test(t)) return true; // "menu Jarvis"
  if (new RegExp('^(se apresenta|apresenta[- ]se|quem e (voce|vc|tu))\\s+@?' + NOME + '[?!.]*$').test(t)) return true; // "apresenta-se Jarvis"
  if (new RegExp('\\b' + NOME + '\\s*\\?\\s*$').test(t) && !terceiraPessoa(t)) return true;
  return false;
}

// Mensagem dirigida a outra pessoa pelo nome no inicio ("Fulano, ..."),
// sem vocativo ao Jarves. Palavras comuns de inicio de frase nao contam.
const INICIOS_COMUNS = new Set([
  'eu', 'voce', 'vc', 'ele', 'ela', 'isso', 'isto', 'ontem', 'hoje', 'amanha',
  'alguem', 'a', 'o', 'um', 'uma', 'nao', 'sim', 'mas', 'entao', 'bora',
  'vamos', 'ta', 'que', 'quem', 'como', 'quando', 'onde', 'por', 'pra',
  'para', 'se', 'ja', 'so', 'era', 'foi', 'tem', 'pode', 'quer', 'oi', 'ola',
  'opa', 'eai', 'ei', 'hey', 'bom', 'boa', 'essa', 'esse', 'aquele', 'aquela',
  'tambem', 'aqui', 'ali', 'depois', 'antes', 'agora', 'sempre', 'nunca',
  'entendi', 'verdade', 'certo', 'beleza', 'valeu', 'obrigado', 'obrigada',
  'concordo', 'discordo', 'calma', 'espera', 'olha', 'veja', 'fala', 'diz',
  'conta', 'explica', 'tipo', 'assim', 'ne', 'pois', 'porque', 'e'
]);

function dirigidoAOutro(textoOriginal, t, nomesConhecidos) {
  const m = String(textoOriginal || '').trim().match(/^@?([\p{L}][\p{L}'-]*)\s*(,|:)/u);
  if (!m) return false;
  const nome = limpar(m[1]);
  if (!nome || INICIOS_COMUNS.has(nome) || new RegExp('^' + NOME + '$').test(nome)) return false;
  // Nome de pessoa conhecida da conversa no inicio e sinal forte de
  // que a mensagem e para ela. Sem essa lista, so nome capitalizado
  // conta (palavra comum minuscula no inicio nao e vocativo a outro).
  const conhecidos = (nomesConhecidos || []).map((n) => limpar(n).split(' ')[0]).filter(Boolean);
  if (conhecidos.length && !conhecidos.includes(nome)) return false;
  if (!conhecidos.length && !/^[\p{Lu}]/u.test(m[1])) return false;
  return !vocativo(t);
}

// Saudacao leve dirigida a ele ("Jarvis, Jarvis bom dia", "Jarvis
// bom dia", "bom dia Jarvis", "oi Jarvis", "Jarvis, tudo bem?"):
// nao responde texto, so reage 🥰 (decisao da Lu, 2026-12-27).
// Vale so quando a mensagem inteira, fora o nome dele, e saudacao;
// saudacao + pedido/pergunta continua chamado de verdade. Nome com
// artigo/preposicao antes ("bom dia pro Jarvis", "o Jarvis...") e
// terceira pessoa, nao saudacao pra ele.
const SAUDACAO_LEVE = new RegExp(
  '^(' +
  '(oi|ola|opa|eai|e ai|hey|ei|alo|salve|fala ai|fala)' +
  '|(bom dia|boa tarde|boa noite|boa madrugada)' +
  '|(tudo bem|tudo certo|como (voce|vc|tu) (ta|esta)|como vai|beleza|de boa|suave|tranquilo)' +
  ')( (tudo bem|tudo certo|beleza|de boa|suave|tranquilo))?' +
  '( (pra|para) (voce|vc|ti))?( (pessoal|gente|galera))?$'
);

function ehSaudacaoLeve(t) {
  const resto = t
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(new RegExp('\\b' + NOME + '\\b', 'g'), ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!resto || !SAUDACAO_LEVE.test(resto)) return false;
  // Artigo/preposicao colado no nome: falando dele, nao com ele.
  if (new RegExp('\\b(o|a|esse|essa|este|esta|aquele|aquela|meu|minha|do|da|de|pro|pra|para|ao|no|na)\\s+@?' + NOME + '\\b').test(t)) return false;
  return true;
}

function resultado(nivel, motivo) {
  return {
    nivel,
    motivo,
    chamado: nivel === 'chamado',
    reagir: nivel === 'terceira-pessoa' || nivel === 'saudacao-leve',
    reagirCom: nivel === 'saudacao-leve' ? '🥰'
      : nivel === 'terceira-pessoa' ? '🙂' : ''
  };
}

// Pedido explicito de ler a citada em audio (Lu 2027-01-01):
// "le em audio", "fala isso em audio", "responde em audio"
// citando qualquer texto, de qualquer autor, chama ele no grupo.
function ehPedidoLeituraAudioCitada(texto) {
  const t = semVocativo(limpar(texto)).replace(/[.!]+$/, '').trim();
  return /^(me\s+)?(le|ler|leia|fala|falar|responde|responder|manda|mandar|diz|dizer)(\s+(isso|essa mensagem|o texto|a mensagem))?\s+(em|por)\s+audio(\s+(pra|para)\s+mim)?$/.test(t);
}

// "resume/explica em audio" citando video (ou link de video):
// pedido dirigido a ele, chama no grupo mesmo sem legenda citada.
function ehPedidoResumoAudioCitada(texto) {
  const t = semVocativo(limpar(texto)).replace(/[.!?]+$/, '').trim();
  return /^(me\s+)?(resume|resumir|resuma|resumo|explica|explicar)(\s+(esse|este|o|isso))?(\s+(video|reel|shorts))?\s+(em|por)\s+audio(\s+(pra|para)\s+mim)?$/.test(t) ||
    /^(me\s+)?(resume|resumir|resuma|explica|explicar)\s+(em|por)\s+audio\s+(esse|este|o)\s+(video|reel|shorts)$/.test(t);
}

function temVocativo(texto) {
  const t = limpar(texto);
  return temNome(t) && vocativo(t);
}

// Citar fala dele com pedido/pergunta/continuacao na encaminhada:
// "fala mais", "e o elenco?", "continua". Legenda solta ("Aqui.")
// citando ele nao e pedido.
function pedidoNaCitacao(t) {
  if (!t) return false;
  if (/^(se apresenta|apresenta[- ]se|quem e (voce|vc|tu))( por favor)?[?!.]*$/.test(t)) return true;
  if (t.includes('?')) return true;
  if (RE_PEDIDO.test(t) || PERGUNTAS.test(t)) return true;
  // Continuacao/resposta dirigida a fala dele: "sim" citando a oferta,
  // "voce mentiu" citando a afirmacao, "fala mais". Legenda solta
  // ("Aqui.", "entendi", "obrigado") nao e pedido nem continuacao.
  if (/^(sim|pode|pode mandar|manda|nao|nao precisa|continua aqui|primeira|segunda|terceira|nenhuma|nenhum|[123])\b/.test(t)) return true;
  if (SEGUNDA_PESSOA.test(t) && /\b(mentiu|errou|errado|errada|falou|disse|fez|acha|pensa|concorda|discorda)\b/.test(t)) return true;
  if (/\b(pediu|pediram|quer|querem) (pra|para) (voce|vc|tu)\b/.test(t)) return true; // recado dirigido a ele citando fala dele
  return /\b(fala mais|continua|continuar|e ai|e o|e a|mais sobre|detalha|explica melhor|bem[- ]vinda|bem[- ]vindo)\b/.test(t);
}

// Classifica a chamada. Entrada:
// { texto, textoCitado, ehGrupo, mencaoReal, respondeuBot, temMidia,
//   encaminhada, ehDona } — ehDona de quem enviou, so pra saudacao
// curta da cartinha, que so a dona comanda.
// mencaoReal = @ real ao bot (mentionedJid exato), sem o fallback de
// digitos (esse segue como estava, fora do escopo desta regra).
// Saida: { nivel, motivo, chamado, reagir }
function classificarChamada(entrada = {}) {
  const textoOriginal = String(entrada.texto || '');
  const t = limpar(textoOriginal);
  const citadoT = limpar(entrada.textoCitado || '');
  const nomeNoTexto = temNome(t);
  const nomeNoCitado = temNome(citadoT);
  const temContextoDele = nomeNoTexto || entrada.mencaoReal || entrada.respondeuBot;

  if (!entrada.ehGrupo) return resultado('chamado', 'pv');

  // "A msg nao e pra vc" e silencio total, mesmo com vocativo/mencao.
  if (temContextoDele && disseQueNaoEPraEle(t)) {
    return resultado('nao-e-pra-ele', 'nao-e-pra-ele');
  }

  // Saudacao curta da cartinha ("Bem vindo @pessoa (Jarv)"): so a
  // dona comanda. De terceiro e saudacao comum: silencio total, sem
  // reacao — nao vira conversa com ele. @ real nele ou citar fala
  // dele segue chamando pelas regras de sempre.
  const saudacaoCartinha = ehSaudacaoCartinha(textoOriginal);
  if (saudacaoCartinha && entrada.ehDona !== true &&
      !entrada.mencaoReal && !entrada.respondeuBot) {
    return resultado('sem-chamada', 'saudacao-sem-dona');
  }

  // Citada de qualquer autor + "le em audio": pedido dirigido a
  // ele, chama mesmo sem vocativo/@/citada dele.
  if (citadoT && ehPedidoLeituraAudioCitada(t)) {
    return resultado('chamado', 'citada-le-audio');
  }
  if ((entrada.temVideoCitada ||
      /(youtube\.com|youtu\.be|tiktok\.com|instagram\.com)/i.test(citadoT)) &&
      ehPedidoResumoAudioCitada(t)) {
    return resultado('chamado', 'citada-resumo-audio');
  }

  const voc = nomeNoTexto && (vocativo(t) ||
    (saudacaoCartinha && entrada.ehDona === true));
  const terceira = nomeNoTexto && !voc && terceiraPessoa(t);
  const outro = dirigidoAOutro(textoOriginal, t, entrada.nomesConhecidos);
  // Saudacao leve so e pra ele com nome no texto, @ real ou citando
  // fala dele; saudacao solta no grupo ("bom dia pessoal") e dos
  // outros: silencio. Dirigida a outra pessoa, nao e dele.
  const saudacaoLeve = !outro && ehSaudacaoLeve(t) &&
    (nomeNoTexto || entrada.mencaoReal || entrada.respondeuBot);

  // Encaminhada em grupo sem chamar ele: silencio total, so janela
  // das 10. Nem reacao 🙂, nem fail-open do ambiguo: quem encaminha
  // nao esta falando com ele. Excecoes: vocativo jarv*, @ real ao
  // bot e citar fala dele com pedido/pergunta/continuacao.
  if (entrada.encaminhada) {
    // Saudacao encaminhada nao e falar com ele: silencio, sem 🥰.
    if (saudacaoLeve) return resultado('encaminhada-sem-chamada', 'encaminhada-sem-chamada');
    if (voc) return resultado('chamado', 'encaminhada-vocativo');
    if (entrada.mencaoReal && !terceira) return resultado('chamado', 'encaminhada-mencao-real');
    if (entrada.respondeuBot && pedidoNaCitacao(t)) return resultado('chamado', 'encaminhada-citou-bot-pedido');
    return resultado('encaminhada-sem-chamada', 'encaminhada-sem-chamada');
  }

  // Citar fala dele so chama com pedido/pergunta/continuacao na
  // mensagem atual. Citar e soltar "Aqui."/"entendi" e conversa dos
  // outros: silencio. Dirigido a outra pessoa, so reage 🙂.
  if (entrada.respondeuBot) {
    if (outro && !voc) return resultado('terceira-pessoa', 'dirigido-a-outro');
    if (saudacaoLeve) return resultado('saudacao-leve', 'saudacao-leve');
    if (voc || pedidoNaCitacao(t)) return resultado('chamado', 'respondeu-bot-pedido');
    return resultado('sem-chamada', 'citou-bot-sem-pedido');
  }

  // Saudacao leve dirigida a ele: so reage 🥰, sem texto e sem
  // token — mesmo nas variacoes sem virgula que antes calavam
  // ("Jarvis bom dia", "Jarvis oi", "Jarvis tudo bem").
  if (saudacaoLeve) return resultado('saudacao-leve', 'saudacao-leve');

  if (voc) return resultado('chamado', 'vocativo');

  // Marcacao @ real: so fica no nivel 1 se for claramente falando dele
  // em terceira pessoa, sem pergunta nem segunda pessoa. No resto
  // (pergunta, pedido, midia, @ sozinho, afirmacao) erra falando,
  // como ja era.
  if (entrada.mencaoReal) {
    if (terceira && !t.includes('?') && !SEGUNDA_PESSOA.test(t)) {
      return resultado('terceira-pessoa', 'mencao-terceira-pessoa');
    }
    return resultado('chamado', 'mencao-real');
  }

  if (!nomeNoTexto) {
    // Nome so dentro do texto citado: a conversa e com o autor citado,
    // nao com ele nem sobre ele no texto atual. Silencio total, sem
    // reacao, so janela das 10. Sem nome em lugar nenhum, idem.
    if (nomeNoCitado && citadoT) return resultado('sem-chamada', 'nome-so-no-citado');
    return resultado('sem-chamada', 'sem-nome');
  }
  if (terceira) return resultado('terceira-pessoa', 'terceira-pessoa');
  if (outro) return resultado('terceira-pessoa', 'dirigido-a-outro');

  // Nome solto sem vocativo e sem ser terceira pessoa clara: nao
  // chamaram ele. Silencio, so janela das 10.
  return resultado('sem-chamada', 'nome-sem-vocativo');
}

module.exports = { classificarChamada, disseQueNaoEPraEle, temNome, temVocativo, pedidoNaCitacao, semVocativo, ehPedidoLeituraAudioCitada, ehPedidoResumoAudioCitada };
