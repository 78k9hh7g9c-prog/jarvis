const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ent = require('../assuntos/entretenimento');
const resp = (dados) => ({ ok: true, json: async () => dados });

test('Duna: pergunta de publicacao de livro vai pra obra e titulo limpo', () => {
  const q = 'Quando foi publicado o livro Duna?';
  assert.strictEqual(ent.ehPerguntaObraDireta(q), true);
  const m = ent.montarConsultaObra({ texto: q });
  assert.strictEqual(m.titulo, 'duna');
  assert.strictEqual(m.tipo, 'livro');
  assert.match(m.consulta, /publica/i);
});

test('livro: OpenLibrary exata traz ano original e autor', async () => {
  const fetchMock = async (url) => {
    assert.match(String(url), /openlibrary\.org\/search\.json/);
    return resp({ docs: [
      { title: 'Dune Messiah', first_publish_year: 1969, author_name: ['Frank Herbert'] },
      { title: 'Duna', first_publish_year: 1965, author_name: ['Frank Herbert'], key: '/works/OL1W' }
    ] });
  };
  const obra = await ent.buscarObra({ titulo: 'Duna', tipo: 'livro' },
    { fetchImpl: fetchMock, log: () => {} });
  assert.strictEqual(obra.fonte, 'Open Library');
  assert.strictEqual(String(obra.anos), '1965');
  assert.match(ent.respostaFatoObra('Quando foi publicado o livro Duna?', obra), /1965/);
});

test('livro: OpenLibrary sem exato cai Google Books', async () => {
  const fetchMock = async (url) => {
    const u = String(url);
    if (u.includes('openlibrary')) return resp({ docs: [{ title: 'Outro', first_publish_year: 2000 }] });
    assert.match(u, /googleapis\.com\/books/);
    return resp({ items: [{ volumeInfo: {
      title: 'Duna', authors: ['Frank Herbert'], publishedDate: '1965',
      publisher: 'Chilton', pageCount: 412, infoLink: 'https://books.google.example/duna'
    } }] });
  };
  const obra = await ent.buscarObra({ titulo: 'Duna', tipo: 'livro' },
    { fetchImpl: fetchMock, log: () => {} });
  assert.strictEqual(obra.fonte, 'Google Books');
  assert.strictEqual(String(obra.anos), '1965');
});

test('pesquisa ae citando recusa retoma pergunta original da janela', () => {
  const { criarFluxoObra } = require('../core/fluxos/obra');
  const textoUtil = require('../core/texto');
  const fluxo = criarFluxoObra({ obraMod: ent, textoUtil, chavePendente: () => 'x' });
  const dados = { texto: 'Pesquisa ae', textoCitado: 'Não confirmei isso na fonte agora, então não vou inventar. 🙄', messageId: '3' };
  assert.strictEqual(fluxo.ehPedidoPesquisaDeNovo(dados), true);
  assert.strictEqual(fluxo.ehPerguntaDatasFontes(dados), false);
  const janela = [
    { quem: 'pessoa', texto: 'Quando foi publicado o livro Duna?', messageId: '1' },
    { quem: 'bot', texto: 'Não confirmei isso na fonte agora, então não vou inventar. 🙄', messageId: '' },
    { quem: 'pessoa', texto: 'Pesquisa ae', messageId: '3' }
  ];
  assert.strictEqual(fluxo.recuperarPerguntaOriginal(dados, janela),
    'Quando foi publicado o livro Duna?');
  const orq = fs.readFileSync(path.join(__dirname, '..', 'core', 'orquestrador.js'), 'utf8');
  assert.match(orq, /ehPedidoPesquisaDeNovo\(dados\)/);
});

test('lista de livros: titulos, subtitulos e fontes', () => {
  const titulos = ent.TITULOS_LIVROS.map((t) => t.titulo);
  assert.deepStrictEqual(titulos, [
    'Publicação e edição', 'Autor e obra', 'Série e ordem de leitura',
    'Tradução e versão brasileira', 'Adaptação para tela'
  ]);
  for (const t of ent.TITULOS_LIVROS) assert.ok(t.subtitulos.length >= 3, t.titulo);
  assert.deepStrictEqual(ent.FONTES_LIVROS.slice(0, 2), ['Open Library', 'Google Books']);
  assert.match(ent.instrucaoLivros(), /primeira edição/);
  assert.match(ent.instrucaoLivros(), /ordem cronológica/);
});

test('Duna com @ real: mencao/nome de exibicao nao contamina titulo nem vira sinopse', () => {
  for (const q of [
    'Quando foi publicado o livro Duna? @Agente Jarves',
    'Quando foi publicado o livro Duna? @participante',
    '@Agente Jarves quando foi publicado o livro Duna?',
    'Quando foi publicado o livro Duna? @5511999990001'
  ]) {
    const m = ent.montarConsultaObra({ texto: q });
    assert.strictEqual(m.titulo, 'duna', q);
    assert.strictEqual(m.tipo, 'livro', q);
    assert.doesNotMatch(m.consulta, /participante|agente|5511999990001/i, q);
  }
  const semBase = ent.respostaSemBaseObra('duna', 'livro');
  assert.match(semBase, /publica/i);
  assert.doesNotMatch(semBase, /sinopse|elenco|trama/i);
});
