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
  "📚 *Menu do Jarves* — o que eu faço, sem enrolação:",
  "",
  "*Áudio e livro*",
  "• *Transcrever, resumir ou traduzir áudio* — manda o áudio e pede: *\"transcreve\"*, *\"resume\"*, *\"traduz\"*; *\"responde em áudio\"* e eu falo",
  "• *Livro em PDF e EPUB lido em áudio* — manda o livro e pede: *\"lê o capítulo 1\"*, *\"lê cinco páginas a partir da página 20\"*, *\"lê da página 7 à 14\"*; guardo o *marcador* de onde parou",
  "• *Resumo do livro* — *\"resume o capítulo 2\"*, *\"analisa comigo\"*",
  "",
  "*Texto, documento e foto*",
  "• *Resumo de PDF, link ou capítulo* — manda e pede: *\"resume isso\"*",
  "• *Foto e print* — manda a foto e pergunta: *\"o que é isso?\"*, *\"explica\"*",
  "• *Gerar imagem e refazer foto* 🎨 (obs: baixa qualidade) — *\"gera uma imagem de...\"*, *\"refaz essa foto colocando...\"*",
  "",
  "*Música e vídeo*",
  "• *Baixar música e vídeo de link*, inclusive reel — *\"baixa a música desse link\"*, *\"baixa esse vídeo\"*",
  "• *Vídeo ou link sozinho* — eu pergunto; responde: *\"musica\"*, *\"video\"* ou *\"resumo\"*",
  "• *Letra com tradução* — *\"letra de [nome da música]\"*; *identificar pelo áudio* — manda o áudio: *\"que música é essa?\"*",
  "",
  "*Dinheiro*",
  "• *Bolsa e cotação* — *\"quanto tá a PETR4?\"*, *\"cotação do dólar\"*, *\"Selic hoje\"*; recomendação de compra ou venda não 😆",
  "",
  "*Grupo*",
  "• *Cartinha de boas-vindas* — *\"Jarves, dê boas-vindas a @pessoa\"*",
  "• *Levar o fio pro PV* — *\"continua no meu PV\"*",
  "• *Livro no grupo* — só quem colocou apaga: *\"apaga o livro\"*",
  "",
  "*Agenda*",
  "• *Agendar postagem* — *\"agenda uma mensagem pra amanhã às 9h: ...\"*, *\"de dois em dois dias posta sobre ecologia\"*",
  "• Toda postagem da agenda sai com o rodapé *Mensagem programada*",
  "• Outra pessoa agendando só vale com o *OK da minha dona*",
  "• *Ver e cancelar* — *\"Jarves, agendas\"* (lista completa no PV da dona), *\"cancela a agenda\"*",
  "",
  "*Conversa e pesquisa*",
  "• *Pesquisar com fonte e explicar* — *\"por que o céu é azul?\"*, *\"explica fotossíntese\"*, *\"pesquisa sobre...\"*",
  "• *Assuntos nas fontes próprias:* tecnologia e código, Conscienciologia, ecologia, direito e leis em tramitação, ciências, saúde, medicina, psicologia, notícias, geografia, história, esporte, clima, educação, animais e veterinária, serviços públicos, culinária, entretenimento e financeiro — medicina e psicologia *sem diagnosticar ninguém*",
  "• *Conta até nível de faculdade* — *\"quanto é...\"*, *\"resolve essa integral\"*; fórmula complicada vai em foto 📐",
  "• *Sinopse* — *\"sinopse de [filme, série ou anime]\"*",
  "• *Lembrar da conversa* — *\"o que a gente conversou ontem?\"*",
  "",
  "No grupo é só *chamar pelo nome*; no PV, é só pedir. 🙄",
  "(Tudo isso também faço no PV)"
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
