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
  ACHEI_OPCOES_LETRA
};
