// Aba MENU de funcoes (pedido da Lu 2026-12-25): topico por topico
// com •, um por linha, so funcao real de hoje, zero token. Grupo so
// chamando ele; PV normal.
const test = require('node:test');
const assert = require('node:assert');

const { MENU_FUNCOES, ehPedidoMenu } = require('../core/conversa/mensagens');
const textoUtil = require('../core/texto');

const normalizar = (t) => textoUtil.semNomeBot(textoUtil.normalizar(t), '');

test('gatilhos do menu entram; ajuda com assunto nao', () => {
  for (const pedido of [
    'Jarves, menu', 'Jarves, o que você faz?', 'funções', 'ajuda',
    'comandos', 'menu', 'mostra o menu', 'quais são suas funções?'
  ]) {
    assert.strictEqual(ehPedidoMenu(normalizar(pedido)), true, pedido);
  }
  for (const nao of [
    'ajuda com essa conta', 'o que voce faz da vida', 'menu do restaurante',
    'esse livro e bom'
  ]) {
    assert.strictEqual(ehPedidoMenu(normalizar(nao)), false, nao);
  }
});

test('menu aprovado Lu 2027-01-01: negrito so nos titulos, palavra-chave, conversa por ultimo', () => {
  const linhas = MENU_FUNCOES.split('\n');
  for (const titulo of ['*Áudio e livro*','*Texto, documento e foto*','*Música e vídeo*','*Dinheiro*','*Grupo*','*Agenda*','*Conversa e pesquisa*']) assert.ok(linhas.includes(titulo), titulo);
  assert.ok(MENU_FUNCOES.indexOf('*Conversa e pesquisa*') > MENU_FUNCOES.indexOf('*Agenda*'));
  const titulos = new Set(['📚 *Menu do Jarves* — o que eu faço, sem enrolação:','*Áudio e livro*','*Texto, documento e foto*','*Música e vídeo*','*Dinheiro*','*Grupo*','*Agenda*','*Conversa e pesquisa*']);
  for (const linha of linhas) if (!titulos.has(linha)) assert.ok(!linha.includes('*'), linha);
  assert.match(MENU_FUNCOES, /Transcrever, resumir ou traduzir áudio.*"transcreve"/);
  assert.match(MENU_FUNCOES, /Livro em PDF e EPUB lido em áudio.*lê cinco páginas a partir da página 20.*marcador/);
  assert.match(MENU_FUNCOES, /inclusive reel.*baixa a música desse link/);
  assert.match(MENU_FUNCOES, /Assuntos nas fontes próprias:.*medicina, psicologia.*serviços públicos, culinária.*sem diagnosticar ninguém/);
  assert.match(MENU_FUNCOES, /rodapé Mensagem programada/); assert.doesNotMatch(MENU_FUNCOES, /\*Mensagem programada\*/);
  assert.match(MENU_FUNCOES, /lista completa no PV da dona/);
  assert.match(MENU_FUNCOES, /só quem colocou apaga/);
  assert.doesNotMatch(MENU_FUNCOES, /_[^_\n]+_|detetive/i);
  assert.strictEqual(linhas[linhas.length - 1], '(Tudo isso também faço no PV)');
});

test('PV e grupo chamando recebem o menu; grupo sem chamar, silencio', async () => {
  const { orquestrar } = require('../core/orquestrador');
  const rodar = async (dados) => {
    const enviados = [];
    const sock = { sendMessage: async (destino, conteudo) => enviados.push(conteudo) };
    await orquestrar(sock, dados, { key: { remoteJid: dados.chatId } });
    return enviados;
  };
  const pv = await rodar({
    chatId: 'pv', ehGrupo: false, foiChamado: true, texto: 'menu', remetente: 'x'
  });
  assert.ok(pv.some((c) => String(c.text || '').includes('Menu do Jarves')));

  const grupoChamando = await rodar({
    chatId: 'grupo@g.us', ehGrupo: true, foiChamado: true,
    texto: 'Jarves, o que você faz?', remetente: 'x'
  });
  assert.ok(grupoChamando.some((c) => String(c.text || '').includes('Menu do Jarves')));

  const grupoSemChamar = await rodar({
    chatId: 'grupo@g.us', ehGrupo: true, foiChamado: false,
    texto: 'menu', remetente: 'x'
  });
  assert.strictEqual(grupoSemChamar.length, 0);
});

test('grupo: "Jarvis menu" sem virgula chama; "menu" sozinho cala (print Lu)', () => {
  const { classificarChamada } = require('../whatsapp/chamada');
  for (const texto of ['Jarvis menu', 'Jarves menu', 'Jarv menu', 'Jarvis, menu', 'menu Jarvis', 'Jarvis funcoes']) {
    assert.strictEqual(classificarChamada({ texto, ehGrupo: true }).chamado, true, texto);
  }
  for (const texto of ['menu', 'funcoes', 'Jarvis menu do restaurante', 'o menu do Jarvis']) {
    assert.strictEqual(classificarChamada({ texto, ehGrupo: true }).chamado, false, texto);
  }
});
