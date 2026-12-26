// core/conversa/mensagens.js
// Mensagens prontas e emojis delas num lugar so (duplicacoes item 9).
// Arquivo folha: nao importa nada, ninguem cria ciclo importando daqui.
// Regra da Lu: 🙄 geral; 😅😊 so PV; 😆 so compra/venda fora de
// escopo; 🤨 so musica; ☺️🎶 letra/traducao. Texto visivel identico
// ao de antes da unificacao, caractere a caractere.

const DEBOCHE = ' 🙄';
const EMOJI_PV = ' 😅😊';
const EMOJI_MUSICA = ' 🤨';
const EMOJI_LETRA = ' ☺️🎶';

// Compra/venda fora de escopo: unico lugar com 😆.
const FRASE_ESCOPO = 'Recomendação de compra ou venda foge do meu escopo 😆';

// Recusa honesta sem base na fonte.
const RECUSA_FONTE = 'Não confirmei isso na fonte agora, então não vou inventar. 🙄';

const QUER_CONTINUAR = 'Quer que eu continue?' + DEBOCHE;

// Erros/pedidos repetidos entre fluxos e servicos.
const ERRO_BUSCA_MUSICA = 'A busca de musica falhou agora. Tenta de novo daqui a pouco. 🤨';
const ERRO_BUSCA_LETRA = 'A busca de musica falhou agora. Tenta de novo daqui a pouco. ☺️🎶';
const ERRO_TRANSCREVER_MUSICA = 'Não consegui transcrever essa música agora. Tenta de novo daqui a pouco. ☺️🎶';
const QUER_TRADUZIDA = 'Quer traduzida pra português? ☺️🎶';
const MANDA_AUDIO_OUVIR = 'Manda o áudio ou responde marcando ele que eu ouço. 🙄';
const ERRO_OUVIR_AUDIO = 'Não consegui ouvir esse áudio agora. Tenta de novo daqui a pouco. 🙄';
const PERGUNTA_RESUMO = 'Resumir o que exatamente? Manda o link, cita a mensagem ou cola o texto. 🙄';
const AVISO_TRANSCRICAO_LETRA = '(transcrição do áudio, pode ter erro de ouvido) ☺️🎶\n\n';
const JA_PORTUGUES_LETRA = 'Essa já tá em português. ☺️🎶\n';
const ACHEI_OPCOES_LETRA = 'Achei essas. Qual tu quer? ☺️🎶\n';

// Aba MENU de funcoes (pedido da Lu): topico por topico com •, um
// por linha, so o que ele realmente faz hoje. Zero token.
const MENU_FUNCOES = [
  '📚 *Menu do Jarves* — o que eu faço por aqui, sem enrolação:',
  '',
  '*Conversa e pesquisa*',
  '• Conversar e pesquisar com fonte: "Jarves, por que o céu é azul?" — pesquiso e cito de onde tirei',
  '• Explicar assunto: "explica fotossíntese"',
  '• Faço conta até nível de faculdade e mando a fórmula complicada em foto 📐: "derivada de x^3+2x" ou "integral de sen(x) de 0 a pi"',
  '• Pesquiso ecologia, direito e leis em tramitação, e ciências nas fontes próprias de cada assunto',
  '• Sinopse de filme, série ou anime: "sinopse de Happy!" — e "continua no meu PV" se quiser seguir lá',
  '• Lembrar da conversa: "o que a gente conversou ontem?" eu busco no que ficou guardado',
  '',
  '*Áudio e livro*',
  '• Transcrever, resumir ou traduzir áudio: manda o áudio ou cita ele pedindo',
  '• Gerar áudio da resposta: "manda em áudio: tua pergunta"',
  '• Leio livro em PDF e EPUB em áudio, capítulo por capítulo: manda o livro e "lê o primeiro capítulo pra gente" — confirmo a sequência e mando de 10 em 10',
  '• Página do livro: "lê a página 12" ou "transcreve a página 12"',
  '• Analisar junto: "analisa comigo" e eu comento a página — ponto principal, argumento, exemplo e ponto fraco',
  '',
  '*Texto, documento e foto*',
  '• Resumo de PDF, link ou capítulo: "resume esse PDF" ou "resume o primeiro capítulo"',
  '• Foto e print: manda a imagem e pergunta o que quer saber dela',
  '• Gero imagem do que tu pedir e refaço foto com a mudança que tu quiser 🎨 (obs: baixa qualidade)',
  '',
  '*Música e vídeo*',
  '• Baixar música: "baixa a música Evidências"',
  '• Baixar vídeo de link do YouTube, Instagram ou TikTok: cola o link e pede "baixa isso"',
  '• Resumo vídeo de YouTube, TikTok e Instagram, e pergunto se quer baixar a música, o vídeo ou o resumo',
  '• Letra com tradução: "letra de ..." e eu ofereço traduzida',
  '• Identificar música: manda o áudio e pergunta "que música é essa?"',
  '',
  '*Dinheiro*',
  '• Cotação e dado financeiro: "quanto tá o dólar?" ou "quanto tá a PETR4?" — cotação sim, recomendação de compra ou venda não 😆',
  '',
  '*Grupo*',
  '• Boas-vindas a quem chegou (se pedirem): "dá boas-vindas a @pessoa" que eu mando a cartinha',
  '• Continuar no PV: "continua no meu PV" e eu levo o fio pra lá',
  '',
  '*Agenda*',
  '• *Mensagem programada*: "agenda uma mensagem" e eu pergunto o texto exato e a hora, e posto na hora marcada',
  '• *Postagem agendada*: "de dois em dois dias posta nesse grupo sobre ecologia" ou "toda segunda às 9h posta nesse grupo as últimas notícias de tecnologia" — pesquiso o assunto e posto com a fonte',
  '• *Outra pessoa agendando*: pode pedir, mas só vale depois do OK da minha dona no PV dela',
  '• *Listar e cancelar*: "Jarves, agendas" lista tudo; "cancela a agenda" apaga — se tiver mais de uma, eu pergunto qual',
  '',
  'No grupo é só chamar pelo nome; no PV, é só pedir. Pode chamar. 🙄',
  '(Tudo isso também faço no PV)'
].join('\n');

// Gatilhos do menu, texto ja normalizado e sem o nome do bot.
// "ajuda com X" nao e menu: so o pedido seco.
function ehPedidoMenu(t) {
  const texto = String(t || '').trim().replace(/\bpor favor\b/g, ' ').replace(/\s+/g, ' ').trim().replace(/[?!.]+$/, '');
  return /^(menu|funcoes|ajuda|comandos)$/.test(texto) ||
    /^o que voce faz$/.test(texto) ||
    /^(me )?(mostra|manda|mostrar|mandar|pode mostrar|pode mandar) (o )?menu( pra mim)?$/.test(texto) ||
    /^quais (sao )?(as )?(suas|tuas) funcoes$/.test(texto);
}

module.exports = {
  DEBOCHE,
  EMOJI_PV,
  EMOJI_MUSICA,
  EMOJI_LETRA,
  FRASE_ESCOPO,
  RECUSA_FONTE,
  QUER_CONTINUAR,
  ERRO_BUSCA_MUSICA,
  ERRO_BUSCA_LETRA,
  ERRO_TRANSCREVER_MUSICA,
  QUER_TRADUZIDA,
  MANDA_AUDIO_OUVIR,
  ERRO_OUVIR_AUDIO,
  PERGUNTA_RESUMO,
  AVISO_TRANSCRICAO_LETRA,
  JA_PORTUGUES_LETRA,
  ACHEI_OPCOES_LETRA,
  MENU_FUNCOES,
  ehPedidoMenu
};
