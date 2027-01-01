// Carta de apresentacao aprovada pela Lu (2027-01-01): texto exato,
// zero token. Gatilhos secos "se apresenta", "apresenta-se" e
// "quem e voce", com Jarvis/Jarves. PV normal; grupo so chamando.
const test = require('node:test');
const assert = require('node:assert');

const { CARTA_APRESENTACAO, ehPedidoApresentacao } = require('../core/conversa/mensagens');
const textoUtil = require('../core/texto');
const { classificarChamada } = require('../whatsapp/chamada');

const TEXTO_EXATO = [
  'Olá 😄, eu sou o Jarves, agente de WhatsApp da Moon. Entendo pedido sem comando: é só falar comigo normal.',
  '',
  '• Pesquiso assunto na fonte certa — direito, medicina, psicologia, idiomas, religião, clima, esporte e mais',
  '• Resumo vídeo, documento e áudio; leio texto e livro em áudio',
  '• Baixo música e vídeo, acho letra e traduzo',
  '• Gero e explico imagem',
  '• Faço conta, cotação e agenda de postagem',
  '• No grupo, só respondo quando chamam pelo nome, @ ou citando minha fala.🫶'
].join('\n');

const semNome = (t) => textoUtil.semNomeBot(textoUtil.normalizar(t), '');

test('carta de apresentacao: texto exato aprovado, sem titulo', () => {
  assert.strictEqual(CARTA_APRESENTACAO, TEXTO_EXATO);
});

test('gatilhos secos entram; pedido com outro assunto nao sequestra', () => {
  for (const pedido of [
    'Jarvis se apresenta', 'Jarves, se apresenta', 'Jarvis, apresenta-se',
    'apresenta-se, Jarves', 'se apresenta Jarvis',
    'Jarves, quem é você?', 'quem é você, Jarvis?', 'quem e voce'
  ]) {
    assert.strictEqual(ehPedidoApresentacao(semNome(pedido)), true, pedido);
  }
  for (const nao of [
    'se apresenta de verdade por tras disso tudo',
    'quem é você pra falar isso',
    'apresenta esse livro pra mim',
    'quem é sua dona',
    'quem sou eu'
  ]) {
    assert.strictEqual(ehPedidoApresentacao(semNome(nao)), false, nao);
  }
});

test('grupo: nome + gatilho chama; gatilho sozinho e terceira pessoa calam', () => {
  for (const texto of [
    'Jarvis se apresenta', 'Jarves, se apresenta', 'Jarvis apresenta-se',
    'apresenta-se Jarvis', 'se apresenta, Jarves',
    'Jarves quem é você?', 'quem é você, Jarvis?'
  ]) {
    assert.strictEqual(classificarChamada({ texto, ehGrupo: true }).chamado, true, texto);
  }
  for (const texto of [
    'se apresenta', 'apresenta-se', 'quem é você?',
    'o Jarvis se apresenta'
  ]) {
    assert.strictEqual(classificarChamada({ texto, ehGrupo: true }).chamado, false, texto);
  }
  // Citando fala dele, o pedido seco tambem chama.
  assert.strictEqual(classificarChamada({
    texto: 'se apresenta', ehGrupo: true, respondeuBot: true
  }).chamado, true);
});

test('PV e grupo chamando recebem a carta; grupo sem chamar, silencio', async () => {
  const { orquestrar } = require('../core/orquestrador');
  const rodar = async (dados) => {
    const enviados = [];
    const sock = { sendMessage: async (destino, conteudo) => enviados.push(conteudo) };
    await orquestrar(sock, dados, { key: { remoteJid: dados.chatId } });
    return enviados;
  };

  for (const texto of ['se apresenta', 'apresenta-se', 'quem é você?']) {
    const pv = await rodar({
      chatId: 'pv', ehGrupo: false, foiChamado: true, texto, remetente: 'x'
    });
    assert.ok(pv.some((c) => c.text === TEXTO_EXATO), texto);
  }

  const grupo = await rodar({
    chatId: 'grupo@g.us', ehGrupo: true, foiChamado: true,
    texto: 'Jarvis se apresenta', remetente: 'x'
  });
  assert.ok(grupo.some((c) => c.text === TEXTO_EXATO));

  const grupoSemChamar = await rodar({
    chatId: 'grupo@g.us', ehGrupo: true, foiChamado: false,
    texto: 'se apresenta', remetente: 'x'
  });
  assert.strictEqual(grupoSemChamar.length, 0);
});
