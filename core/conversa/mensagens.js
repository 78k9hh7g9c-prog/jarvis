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
  "*Menu do Jarves*",
  "",
  "*Áudio e livro*",
  "• Ler texto citado — cita e diz: lê em áudio",
  "• Resumir vídeo falando — cita o vídeo e diz: resume em áudio",
  "• Livro em áudio — manda o PDF e diz: lê o capítulo 1",
  "",
  "*Texto, documento e foto*",
  "• Resumir — manda ou cita e diz: resume",
  "• Explicar foto — manda a foto e diz: explica",
  "• Gerar imagem — diz: gera uma imagem de...",
  "",
  "*Música e vídeo*",
  "• Baixar música — manda o link e diz: música",
  "• Baixar vídeo — manda o link e diz: vídeo",
  "• Letra — diz: letra de...",
  "",
  "*Dinheiro*",
  "• Cotação — diz: cotação do dólar / PETR4",
  "• Conta — manda a conta direto",
  "",
  "*Grupo*",
  "• Ele só responde chamando: Jarves, @ ou citando fala dele",
  "• Cartinha de boas-vindas — \"Jarves, dê boas-vindas a @pessoa\"",
  "",
  "*Agenda*",
  "• Agendar postagem — diz: agenda... no grupo... às...",
  "• Ver agendas — diz: Jarves, agendas",
  "",
  "*Conversa e pesquisa*",
  "• Pergunta qualquer assunto — ele pesquisa na fonte do tema: direito, medicina, psicologia, idiomas, religião, clima, esporte e mais",
  "",
  "No grupo é só chamar pelo nome; no PV, é só pedir. 🙄",
  "(Tudo isso também faço no PV)"
].join('\n');

// Carta de apresentacao (texto exato aprovado pela Lu, 2027-01-01).
// Zero token: "se apresenta", "apresenta-se" ou "quem e voce".
const CARTA_APRESENTACAO = [
  'Olá 😄, eu sou o Jarves, agente de WhatsApp da Moon. Entendo pedido sem comando: é só falar comigo normal.',
  '',
  '• Pesquiso assunto na fonte certa — direito, medicina, psicologia, idiomas, religião, clima, esporte e mais',
  '• Resumo vídeo, documento e áudio; leio texto e livro em áudio',
  '• Baixo música e vídeo, acho letra e traduzo',
  '• Gero e explico imagem',
  '• Faço conta, cotação e agenda de postagem',
  '• No grupo, só respondo quando chamam pelo nome, @ ou citando minha fala.🫶'
].join('\n');

// Gatilhos da carta, texto ja normalizado e sem o nome do bot.
// So o pedido seco: "se apresenta de verdade..." e sondagem de
// interno e segue no fluxo de identidade de sempre.
function ehPedidoApresentacao(t) {
  const texto = String(t || '').trim().replace(/\bpor favor\b/g, ' ').replace(/\s+/g, ' ').trim().replace(/[?!.]+$/, '');
  return /^(se apresenta|apresenta se|quem e (voce|vc|tu))$/.test(texto);
}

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
  ehPedidoMenu,
  CARTA_APRESENTACAO,
  ehPedidoApresentacao
};
