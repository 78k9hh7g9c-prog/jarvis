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
  '📚 *Menu do Jarves* — o que eu faço, sem enrolação:',
  '',
  '*Conversa e pesquisa*',
  '• Pesquisar com fonte e explicar assunto: "por que o céu é azul?", "explica fotossíntese"',
  '• Assuntos que eu pesquiso nas fontes próprias: tecnologia e código, Conscienciologia, ecologia, direito e leis em tramitação, ciências, entretenimento e financeiro',
  '• Conta até nível de faculdade, fórmula complicada em foto 📐',
  '• Sinopse de filme, série ou anime',
  '• Lembrar da conversa: "o que a gente conversou ontem?"',
  '',
  '*Áudio e livro*',
  '• Transcrever, resumir ou traduzir áudio; responder em áudio se pedirem',
  '• Livro em PDF e EPUB lido em áudio, capítulo por capítulo',
  '• Ler ou transcrever página; "analisa comigo"',
  '',
  '*Texto, documento e foto*',
  '• Resumo de PDF, link ou capítulo',
  '• Foto e print: manda e pergunta',
  '• Gero imagem e refaço foto 🎨 (obs: baixa qualidade)',
  '',
  '*Música e vídeo*',
  '• Baixar música e vídeo de link',
  '• Resumo de vídeo, perguntando se quer a música, o vídeo ou o resumo',
  '• Letra com tradução; identificar música pelo áudio',
  '',
  '*Dinheiro*',
  '• Bolsa e cotação: ação da B3 tipo PETR4, dólar, euro, cripto, Selic e IPCA — recomendação de compra ou venda não 😆',
  '',
  '*Grupo*',
  '• Cartinha de boas-vindas (se pedirem)',
  '• "continua no meu PV" e levo o fio pra lá',
  '',
  '*Agenda*',
  '• *Mensagem programada*: "agenda uma mensagem" e posto na hora marcada',
  '• *Postagem agendada*: "de dois em dois dias posta sobre ecologia", com fonte',
  '• Outra pessoa agendando só vale com o OK da minha dona',
  '• "Jarves, agendas" lista; "cancela a agenda" apaga, perguntando qual se tiver mais de uma',
  '',
  'No grupo é só chamar pelo nome; no PV, é só pedir. 🙄',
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
