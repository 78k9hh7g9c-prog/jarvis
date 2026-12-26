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

test('menu e topico por topico com bullet, com agenda e sem detetive', () => {
  const linhas = MENU_FUNCOES.split('\n');
  const topicos = linhas.filter((l) => l.startsWith('• '));
  assert.ok(topicos.length >= 20);
  assert.match(MENU_FUNCOES, /Livro em PDF e EPUB lido em áudio, capítulo por capítulo/);
  assert.match(MENU_FUNCOES, /Bolsa e cotação: ação da B3.*dólar, euro, cripto, Selic e IPCA.*recomendação de compra ou venda não/);
  assert.doesNotMatch(MENU_FUNCOES, /detetive/i);
  assert.match(MENU_FUNCOES, /\*Agenda\*\n• \*Mensagem programada\*:/);
  assert.match(MENU_FUNCOES, /• \*Postagem agendada\*:.*de dois em dois dias posta sobre ecologia.*com fonte/);
  assert.match(MENU_FUNCOES, /Outra pessoa agendando só vale com o OK da minha dona/);
  assert.match(MENU_FUNCOES, /Jarves, agendas.*cancela a agenda.*perguntando qual/);
  assert.doesNotMatch(MENU_FUNCOES, /_[^_\n]+_/);
  assert.match(MENU_FUNCOES, /Assuntos que eu pesquiso nas fontes próprias: tecnologia e código, Conscienciologia, ecologia, direito e leis em tramitação, ciências, entretenimento e financeiro/);
  assert.match(MENU_FUNCOES, /Pesquisar com fonte e explicar assunto/);
  assert.match(MENU_FUNCOES, /Gero imagem e refaço foto.*baixa qualidade/);
  assert.match(MENU_FUNCOES, /Resumo de vídeo, perguntando se quer a música, o vídeo ou o resumo/);
    assert.match(MENU_FUNCOES, /Conta até nível de faculdade, fórmula complicada em foto/);
  assert.match(MENU_FUNCOES, /Cartinha de boas-vindas \(se pedirem\)/);
  assert.strictEqual(linhas[linhas.length - 1], '(Tudo isso também faço no PV)');
  assert.match(linhas[linhas.length - 2], /é só pedir/);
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
