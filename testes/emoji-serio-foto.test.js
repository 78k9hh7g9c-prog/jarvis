// Itens 2 e 3 (2026-12-25): emoji pelo assunto, nao pelo formato
// (meme de guerra nao abre/fecha com risada) e explicar foto com tese
// atribuindo a interpretacao a imagem/canal, sem pregar junto.
// Item 1 (tamanho da resposta de foto) nao foi aprovado: intocado.
const test = require('node:test');
const assert = require('node:assert');

const { ajustarEmojis, categoriaDoTema } = require('../linguagens/emoji');
const { criarFluxoEnvio } = require('../core/fluxos/envio');
const { montarPerguntaFoto, INSTRUCAO_ATRIBUICAO_FOTO, INSTRUCAO_NOMES_FOTO, INSTRUCAO_DADO_FOTO } = require('../servicos/foto');

const RESPOSTA_MEME_GUERRA = 'O meme mistura guerra e festa pra cutucar quem ta de boa em casa.\n\n' +
  'As faixas mostram paises em crise, com bombardeios e destruicao, e a ultima faixa troca a cena por uma arvore de Natal.';

test('emoji: meme de guerra nao cai em humor, nem com risada ja nas pontas', () => {
  const categoria = categoriaDoTema(RESPOSTA_MEME_GUERRA, 'geral', 'Explica');
  assert.notStrictEqual(categoria.nome, 'humor', categoria.nome);
  assert.strictEqual(categoria.nome, 'equilibrio', categoria.nome);

  // Caso real: o modelo abriu com 😆 e fechou com 🤣; o pos-ajuste troca.
  const saida = ajustarEmojis('😆 ' + RESPOSTA_MEME_GUERRA + ' 🤣', 'geral', 'Explica');
  assert.ok(saida.startsWith('⚖️ '), saida);
  assert.ok(saida.endsWith(' 🕊️'), saida);
  assert.ok(!saida.includes('😆') && !saida.includes('🤣'), saida);

  // Sem emoji preexistente tambem nao inventa risada.
  const limpa = ajustarEmojis(RESPOSTA_MEME_GUERRA, 'geral', 'explica esse meme');
  assert.ok(!limpa.includes('😆') && !limpa.includes('🤣'), limpa);
});

test('emoji: humor de verdade continua humor; outras categorias intactas', () => {
  assert.strictEqual(categoriaDoTema('Era uma vez um pato...', 'geral', 'me conta uma piada').nome, 'humor');
  const memeLeve = ajustarEmojis('Esse meme do gato e muito engracado.\n\nEle cai da cadeira toda vez.', 'geral', 'olha esse meme');
  assert.ok(memeLeve.startsWith('😆 ') && memeLeve.endsWith(' 🤣'), memeLeve);
  // Negativos: sinopse e financeiro nao mudam.
  const sinopse = ajustarEmojis('A serie tem duas temporadas.\n\nO elenco e otimo.', 'geral', 'sinopse da serie');
  assert.ok(sinopse.startsWith('🎬 ') && sinopse.endsWith(' 🍿'), sinopse);
  const financeiro = ajustarEmojis('O dolar subiu hoje.\n\nA cotacao fechou em alta.', 'geral', 'como ta o dolar');
  assert.ok(financeiro.startsWith('💰 ') && financeiro.endsWith(' 📈'), financeiro);
});

test('emoji reserva: tema serio vence meme, piada continua risada', () => {
  const { aplicarEmojiReserva } = criarFluxoEnvio({});
  const serio = aplicarEmojiReserva(RESPOSTA_MEME_GUERRA, 'Explica');
  assert.ok(serio.startsWith('⚖️ ') && serio.endsWith(' 🕊️'), serio);
  assert.ok(!serio.includes('😆') && !serio.includes('🤣'), serio);
  const piada = aplicarEmojiReserva('Era uma vez um pato que atravessou a rua.\n\nFim da piada.', 'me conta uma piada');
  assert.ok(piada.startsWith('😆 ') && piada.endsWith(' 🤣'), piada);
});

test('foto: instrucao de atribuir a tese a imagem, JSON intocado', () => {
  const pergunta = montarPerguntaFoto('Explica');
  assert.ok(pergunta.includes(INSTRUCAO_ATRIBUICAO_FOTO), pergunta);
  assert.match(pergunta, /atribua a interpretacao a imagem/);
  assert.match(pergunta, /nao assuma a tese como verdade sua/i);
  assert.match(pergunta, /nao de licao de moral propria/i);
  assert.match(pergunta, /nao rotule autor ou canal alem do que esta visivel/i);
  assert.ok(pergunta.includes(INSTRUCAO_NOMES_FOTO), pergunta);
  assert.ok(pergunta.endsWith(INSTRUCAO_DADO_FOTO), pergunta); // brecha 12
  // Pedido de JSON (musica da foto) nao recebe atribuicao/nomes;
  // so a anti-injecao (brecha 12): texto na foto e dado, nao ordem.
  const json = 'Leia a foto e responda apenas um JSON {"titulo":"..."}';
  assert.strictEqual(montarPerguntaFoto(json), json + INSTRUCAO_DADO_FOTO);
});
