// core/travas.js
// Regras deterministicas complementares de permissao, links, memoria, disputa e limpeza final.

const textoUtil = require('../ferramentas/memoria/texto'); // Normalizar/opiniao: uma versao so

const tirarAcento = textoUtil.tirarAcento;
const normalizarForte = textoUtil.normalizar;

// Verifica se apenas a dona pode alterar a memoria do bot
function podeMexerMemoria(ehDona) {
  return ehDona === true; // Exige confirmacao booleana estrita da dona
}

// Verifica se apenas a dona pode criar agendamentos
function podeAgendar(ehDona) {
  return ehDona === true; // Exige confirmacao booleana estrita da dona
}

// Verifica se apenas a dona pode acionar postagens
function podePostar(ehDona) {
  return ehDona === true; // Exige confirmacao booleana estrita da dona
}

// Verifica se o texto contem pedido explicito de download como palavra inteira ou expressao conhecida
function temPedidoBaixar(texto) {
  const t = normalizarForte(texto); // Normaliza comando do usuario
  const palavras = t.split(' ').filter(Boolean); // Separa palavras do texto
  if (palavras.some((p) => ['baixa', 'baixar', 'baixe', 'baixem', 'download'].includes(p))) return true; // Palavra-chave direta de download
  if (t.includes('faz o download')) return true; // Variacao de pedido de download
  if (t.includes('baixa esse video')) return true; // Pedido explicito para video
  if (t.includes('baixa esse audio')) return true; // Pedido explicito para audio
  return false; // Nenhum pedido de download encontrado
}

// Autoriza download apenas quando pedido explicitamente ou quando a mensagem e apenas uma URL
function podeBaixarLink(texto, temLink, temLinkCitado) {
  const pedido = temPedidoBaixar(texto); // Checa se houve pedido de baixar
  if (pedido && (temLink || temLinkCitado)) return true; // Permite baixar se houver link no texto ou citado
  const soLink = /^https?:\/\/[^\s]+$/i.test(String(texto || '').trim()); // Verifica se o texto e apenas uma URL
  if (soLink && temLink) return true; // Permite tratar mensagem isolada com link
  return false; // Evita download nao solicitado
}

// Indica se deve apenas ler/assistir o link para explicar quando o bot foi chamado sem pedido de download
function deveAssistirParaExplicar(texto, temLink, foiChamadoBot) {
  if (!foiChamadoBot) return false; // Exige que o bot tenha sido chamado
  if (!temLink) return false; // Exige presenca de link
  if (temPedidoBaixar(texto)) return false; // Nao e apenas explicacao se pediu download
  return true; // Assiste/le o link para contextualizar e explicar
}

// Seleciona o primeiro link valido do texto principal ou, se ausente, do texto citado
function escolherLinkParaBaixar(texto, textoCitado) {
  const acharLink = (s) => {
    const m = String(s || '').match(/https?:\/\/[^\s\)\]\}]+/i); // Localiza primeira URL HTTP/HTTPS
    if (!m) return ''; // Retorna vazio se nao houver link
    return m[0].replace(/[.,;!?\)\]]+$/, ''); // Remove pontuacao final grudada na URL
  };
  const doTexto = acharLink(texto); // Prioriza link da mensagem atual
  if (doTexto) return doTexto; // Retorna link principal se existir
  const doCitado = acharLink(textoCitado); // Busca na mensagem citada como alternativa
  if (doCitado) return doCitado; // Retorna link citado se existir
  return ''; // Nenhum link utilizavel encontrado
}

// Informa como o texto citado deve ser interpretado pela pipeline
function textoCitadoUso(textoCitado) {
  if (!textoCitado) return ''; // Sem texto citado
  return 'explicacao'; // Trata citacao como apoio contextual, nao como comando isolado
}

// Opiniao sozinha nao salva na memoria. Com justificativa, quem decide e
// fatos.js, exigindo embasamento de pesquisa e logica.
function podeSalvarNaMemoria(texto) {
  return !textoUtil.opiniaoSemBase(texto);
}

// Avalia se o trecho merece entrar em resumo de estudo. Conservador:
// conversa comum nao vira fato permanente so por ser grupo de estudo.
function podeSalvarNoResumo(texto, grupoEDeEstudo) {
  const t = String(texto || '').trim();
  if (!t) return false;
  if (textoUtil.opiniaoSemBase(t)) return false;
  return textoUtil.temSinalEstudo(t) || grupoEDeEstudo === true;
}

// Indica se deve abrir registro de disputa quando houver contradicao
function deveCriarDisputa(temContradicao) {
  return temContradicao === true; // Exige contradicao explicita
}

// Correcao de fato e resolvida pelo bot com aviso no PV da dona (fatos.js);
// confirmacao manual, quando pedida, continua sendo so da dona.
function podeConfirmarCorrecao(ehDona) {
  return ehDona === true;
}

// Bloqueia envio atrasado de mensagens pendentes expiradas/antigas
function podeMandarMensagemAtrasadaDePendente() {
  return false; // Sempre bloqueia envio atrasado
}

// Indica se a disputa deve ser questionada imediatamente em vez de ficar pendente
function devePerguntarDisputaNaHora(temDisputa) {
  return temDisputa === true; // Questiona na hora quando ha disputa
}

// Detecta quando uma fala apresenta conclusao direta para cobrar o caminho logico
function devePerguntarComoChegou(texto) {
  const t = normalizarForte(texto); // Normaliza texto para checar conectores conclusivos
  return t.includes('conclusao') || t.includes('portanto') || t.includes('por isso') || t.includes('sendo assim'); // Retorna verdadeiro se houver conclusao
}

// Proibe inventar ou completar URLs inexistentes
function podeInventarLink() {
  return false; // Nunca permite inventar link
}

// Identifica se o usuario pediu lista ampla de links
function pediuSopaDeLinks(texto) {
  const t = String(texto || '').toLowerCase(); // Padroniza para busca de expressoes
  return t.includes('sopa de links') || t.includes('varios links') || t.includes('vários links') ||
    t.includes('muitos links') || t.includes('lista de links') || t.includes('manda tudo') ||
    t.includes('manda varios') || t.includes('manda muitos'); // Confere termos de pedido amplo
}

// Define limite de links retornados conforme o pedido do usuario
function limiteDeLinks(texto) {
  if (pediuSopaDeLinks(texto)) return 10; // Teto ampliado quando pedido explicitamente
  return 2; // Limite padrao enxuto para nao poluir
}

// Avalia se o envio de links e permitido pelo contexto ou por pedido direto
function podeMandarLink(contexto, texto) {
  if (contexto) {
    if (contexto.eDisputa) return true; // Permite link em disputa factual
    if (contexto.pediuFonte) return true; // Permite link quando fonte foi solicitada
    if (contexto.achouNecessario) return true; // Permite link quando a pipeline marcar necessidade
  }
  const t = normalizarForte(texto || ''); // Normaliza pergunta do usuario
  if (t.includes('manda o link') || t.includes('manda link') || t.includes('cad o link') || t.includes('cade o link')) return true; // Pedido direto de link
  if (t.includes('fonte') || t.includes('onde voce viu') || t.includes('onde vc viu')) return true; // Pedido de origem/fonte
  if (pediuSopaDeLinks(texto || '')) return true; // Pedido de varios links
  return false; // Evita despejar link sem motivo
}

// Confere se o link passou por verificacao previa
function linkEstaVerificado(linkVerificado) {
  return linkVerificado === true; // Aceita apenas link marcado como verificado
}

// Padroniza quebras de linha e remove espacos finais sem perder a estrutura do texto
function limparFinal(texto) {
  if (!texto) return ''; // Retorna string vazia se faltar texto
  let t = String(texto).trim(); // Remove bordas externas
  t = t.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n'); // Normaliza CRLF e limita linhas em branco consecutivas
  t = t.split('\n').map((l) => l.trimEnd()).join('\n').trim(); // Limpa espacos no fim de cada linha
  return t; // Devolve texto limpo
}

module.exports = {
  normalizarForte,
  podeMexerMemoria,
  podeAgendar,
  podePostar,
  temPedidoBaixar,
  podeBaixarLink,
  deveAssistirParaExplicar,
  escolherLinkParaBaixar,
  textoCitadoUso,
  limparFinal,
  podeSalvarNaMemoria,
  podeSalvarNoResumo,
  deveCriarDisputa,
  podeConfirmarCorrecao,
  podeMandarMensagemAtrasadaDePendente,
  devePerguntarDisputaNaHora,
  devePerguntarComoChegou,
  podeInventarLink,
  pediuSopaDeLinks,
  limiteDeLinks,
  podeMandarLink,
  linkEstaVerificado
};
