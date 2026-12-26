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
  assert.ok(topicos.length >= 15);
  assert.match(MENU_FUNCOES, /livro em PDF e EPUB em áudio/i);
  assert.match(MENU_FUNCOES, /cotação/i);
  assert.doesNotMatch(MENU_FUNCOES, /detetive/i);
  assert.match(MENU_FUNCOES, /\*Agenda\*\n• \*Mensagem programada\*:/);
  assert.match(MENU_FUNCOES, /• \*Postagem agendada\*:.*de dois em dois dias.*toda segunda às 9h.*com a fonte/);
  assert.match(MENU_FUNCOES, /• \*Outra pessoa agendando\*:.*OK da minha dona/);
  assert.match(MENU_FUNCOES, /• \*Listar e cancelar\*:.*Jarves, agendas.*cancela a agenda.*pergunto qual/);
  assert.doesNotMatch(MENU_FUNCOES, /_[^_\n]+_/);
  assert.doesNotMatch(MENU_FUNCOES, /código/i);
  assert.match(MENU_FUNCOES, /Explicar assunto/);
  assert.match(MENU_FUNCOES, /Gero imagem.*refaço foto.*baixa qualidade/);
  assert.match(MENU_FUNCOES, /Resumo vídeo de YouTube, TikTok e Instagram.*baixar a música, o vídeo ou o resumo/);
  assert.match(MENU_FUNCOES, /Leio livro em PDF e EPUB em áudio, capítulo por capítulo/);
  assert.match(MENU_FUNCOES, /conta até nível de faculdade.*fórmula complicada em foto/);
  assert.match(MENU_FUNCOES, /Pesquiso ecologia, direito e leis em tramitação, e ciências nas fontes próprias/);
  assert.match(MENU_FUNCOES, /Boas-vindas a quem chegou \(se pedirem\)/);
  assert.strictEqual(linhas[linhas.length - 1], '(Tudo isso também faço no PV)');
  assert.match(linhas[linhas.length - 2], /Pode chamar/);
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
