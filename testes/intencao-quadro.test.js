const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const intencao = require('../core/intencao');
const pistas = require('../core/pistas');
const contrato = require('../core/contrato');
const assuntos = require('../assuntos');
const ent = require('../assuntos/entretenimento');
const { criarFluxoFactual } = require('../core/fluxos/factual');

const resp = (dados) => ({ ok: true, json: async () => dados });
const citadaDuna = '🎬 Duna foi publicado originalmente em 1965, de Frank Herbert, segundo a fonte (Open Library). 🍿';
const contextoDuna = {
  textoCitado: citadaDuna,
  respondeuBot: true,
  ultimaObra: { titulo: 'Duna', tipo: 'livro', autor: 'Frank Herbert', anos: '1965' },
  assuntoAtivo: { assunto: 'Duna livro primeira publicacao ano autor editora' }
};

test('sequencia Duna -> Harry citando: entidade atual reseta citada/contexto', () => {
  const quadro = intencao.montarQuadroIntencao(
    'Quando foi publicada Harry Potter?', contextoDuna);
  assert.strictEqual(quadro.ato, 'pergunta');
  assert.strictEqual(quadro.alvo, 'obra');
  assert.strictEqual(quadro.entidadeAtual, 'harry potter');
  assert.strictEqual(quadro.atributoPedido, 'primeiraPublicacao');
  assert.strictEqual(quadro.relacaoContexto, 'citada-fundo');
  assert.strictEqual(quadro.modulo, 'obra');
  assert.strictEqual(quadro.exigeFonte, true);
  assert.strictEqual(quadro.contextoAutorizado, false);
  assert.ok(quadro.orcamento.maxTokens > 0);
  assert.match(quadro.motivo, /entidade-atual/);

  const c = contrato.classificarContrato('Quando foi publicada Harry Potter?', {
    ...contextoDuna, quadro
  });
  assert.strictEqual(c.quadro, quadro);
  assert.strictEqual(c.exigeFonte, true);
  assert.strictEqual(c.fonteOficial, null);

  const factual = criarFluxoFactual({});
  const consulta = factual.enriquecerConsultaComContexto(
    'Quando foi publicada Harry Potter?',
    { textoCitado: citadaDuna, quadro },
    [{ texto: citadaDuna }]);
  assert.strictEqual(consulta, 'Quando foi publicada Harry Potter?');
  assert.doesNotMatch(consulta, /Duna|Frank Herbert|1965/);

  const obra = ent.montarConsultaObra({
    texto: 'Quando foi publicada Harry Potter?',
    textoCitado: citadaDuna,
    tituloContexto: 'Duna',
    tipoContexto: 'livro',
    quadro
  });
  assert.strictEqual(obra.titulo, 'harry potter');
  assert.doesNotMatch(obra.consulta, /duna/i);
});

test('sequencia Duna -> e o autor?: continuacao referencial herda entidade', () => {
  const quadro = intencao.montarQuadroIntencao('e o autor?', contextoDuna);
  assert.strictEqual(quadro.ato, 'continuacao');
  assert.strictEqual(quadro.entidadeAtual, 'duna');
  assert.strictEqual(quadro.atributoPedido, 'autor');
  assert.strictEqual(quadro.relacaoContexto, 'continuacao');
  assert.strictEqual(quadro.modulo, 'obra');
  assert.strictEqual(quadro.contextoAutorizado, true);

  const obra = ent.montarConsultaObra({
    texto: 'e o autor?', textoCitado: citadaDuna,
    tituloContexto: 'Duna', tipoContexto: 'livro', quadro
  });
  assert.match(obra.titulo, /^duna$/i);
});

test('sequencia Duna -> fontes: meta sobre a pesquisa citada, sem nova entidade', () => {
  const quadro = intencao.montarQuadroIntencao(
    'Quais são as fontes dessa pesquisa?', contextoDuna);
  assert.strictEqual(quadro.ato, 'meta');
  assert.strictEqual(quadro.alvo, 'resposta-citada');
  assert.strictEqual(quadro.atributoPedido, 'fontes');
  assert.strictEqual(quadro.relacaoContexto, 'meta-citada');
  assert.strictEqual(quadro.modulo, 'meta');
  assert.strictEqual(quadro.exigeFonte, false);
  assert.strictEqual(quadro.contextoAutorizado, true);
  assert.ok(quadro.orcamento.maxTokens <= 220);
});

test('sequencia musica -> voz por que tao burro?: provocacao curta sem contexto', () => {
  const contextoMusica = {
    musicaAtiva: { titulo: 'Amor Traumatizado', artista: 'Carol Biazin' },
    textoCitado: 'É Amor Traumatizado, de Carol Biazin.',
    respondeuBot: true,
    assuntoAtivo: { assunto: 'Amor Traumatizado Carol Biazin' }
  };
  const quadro = intencao.montarQuadroIntencao('por que tão burro?', contextoMusica);
  assert.strictEqual(quadro.ato, 'provocacao');
  assert.strictEqual(quadro.alvo, 'bot');
  assert.strictEqual(quadro.entidadeAtual, '');
  assert.strictEqual(quadro.relacaoContexto, 'nova');
  assert.strictEqual(quadro.modulo, 'leve');
  assert.strictEqual(quadro.exigeFonte, false);
  assert.strictEqual(quadro.contextoAutorizado, false);
  assert.ok(quadro.orcamento.maxTokens === 0 ||
    (quadro.orcamento.maxTokens >= 80 && quadro.orcamento.maxTokens <= 120));
  assert.strictEqual(pistas.ehProvocacaoIronica('por que tão burro?', { quadro }), true);
  const resposta = pistas.respostaProvocacaoIronica('por que tão burro?', { ehGrupo: true, quadro });
  assert.ok(resposta.length <= 100, resposta);
  assert.doesNotMatch(resposta, /Amor Traumatizado|Carol Biazin|letra|música/i);
  assert.strictEqual(pistas.classificarPista('por que tão burro?', { quadro }).motivo,
    'provocacao-dirigida');
});

test('provocacao dirigida: positivos e negativos nao sequestram tarefa/animal/correcao', () => {
  for (const frase of ['seu burro', 'tá lento hoje', 'por que você é tão burro?', 'Jarves, seu burro']) {
    assert.strictEqual(intencao.montarQuadroIntencao(frase, {}).ato, 'provocacao', frase);
    assert.strictEqual(pistas.ehProvocacaoIronica(frase), true, frase);
  }
  const correcao = intencao.montarQuadroIntencao('por que você errou Harry Potter?', contextoDuna);
  assert.strictEqual(correcao.ato, 'correcao');
  assert.strictEqual(correcao.entidadeAtual, 'harry potter');
  assert.strictEqual(pistas.ehProvocacaoIronica('por que você errou Harry Potter?'), false);

  const animal = intencao.montarQuadroIntencao('por que o burro é teimoso?', {});
  assert.strictEqual(animal.ato, 'pergunta');
  assert.strictEqual(pistas.ehProvocacaoIronica('por que o burro é teimoso?'), false);

  const terceira = intencao.montarQuadroIntencao('ele é burro demais', {});
  assert.notStrictEqual(terceira.ato, 'provocacao');
  assert.strictEqual(pistas.ehProvocacaoIronica('ele é burro demais'), false);

  const tarefa = intencao.montarQuadroIntencao('seu burro, manda a letra dela', {
    musicaAtiva: { titulo: 'Amor Traumatizado' }
  });
  assert.notStrictEqual(tarefa.ato, 'provocacao');
  assert.strictEqual(tarefa.modulo, 'letra');
});

test('sequencia musica -> manda a letra dela: comando continua a musica ativa', () => {
  const quadro = intencao.montarQuadroIntencao('manda a letra dela', {
    musicaAtiva: { titulo: 'Amor Traumatizado', artista: 'Carol Biazin' }
  });
  assert.strictEqual(quadro.ato, 'comando');
  assert.strictEqual(quadro.relacaoContexto, 'continuacao');
  assert.strictEqual(quadro.modulo, 'letra');
  assert.strictEqual(quadro.entidadeAtual, 'amor traumatizado');
  assert.strictEqual(quadro.contextoAutorizado, true);
});

test('sequencia pendente download -> provocacao vence; resposta ao pendente continua', () => {
  const pendenteDownload = { opcoes: [{ titulo: 'A' }, { titulo: 'B' }], tipo: 'musica' };
  const provocacao = intencao.montarQuadroIntencao('por que tão burro?', { pendenteDownload });
  assert.strictEqual(provocacao.ato, 'provocacao');
  assert.strictEqual(provocacao.pendenteAutorizado, false);
  assert.strictEqual(provocacao.rota, 'provocacao');

  const escolha = intencao.montarQuadroIntencao('1', { pendenteDownload });
  assert.strictEqual(escolha.ato, 'comando');
  assert.strictEqual(escolha.relacaoContexto, 'continuacao');
  assert.strictEqual(escolha.modulo, 'download');
  assert.strictEqual(escolha.pendenteAutorizado, true);

  const nova = intencao.montarQuadroIntencao('quem foi Marie Curie?', { pendenteDownload });
  assert.strictEqual(nova.ato, 'pergunta');
  assert.strictEqual(nova.pendenteAutorizado, false);
  assert.strictEqual(nova.relacaoContexto, 'nova');
});

test('correcao citando invalida contexto antigo e mira a citada', () => {
  const quadro = intencao.montarQuadroIntencao(
    'isso tá errado, Duna não é de 2015', contextoDuna);
  assert.strictEqual(quadro.ato, 'correcao');
  assert.strictEqual(quadro.alvo, 'resposta-citada');
  assert.strictEqual(quadro.relacaoContexto, 'citada-alvo');
  assert.strictEqual(quadro.contextoAutorizado, true);
  assert.strictEqual(quadro.invalidaContexto, true);
  assert.strictEqual(quadro.exigeFonte, true);
});

test('pastas pontuam mensagem atual primeiro e citada so com relacao autorizada', () => {
  const citadaTecnologia = 'A versão atual do Baileys mudou a API.';
  const quadroNovo = intencao.montarQuadroIntencao('quais raças são molossos?', {
    textoCitado: citadaTecnologia, respondeuBot: true,
    assuntoAtivo: { assunto: 'Baileys' }
  });
  assert.strictEqual(quadroNovo.contextoAutorizado, false);
  assert.strictEqual(assuntos.detectarAssunto('quais raças são molossos?', {
    citada: citadaTecnologia, assunto: 'Baileys', quadro: quadroNovo
  }).assunto, 'ecologia');

  const quadroContinuacao = intencao.montarQuadroIntencao('e a versão atual dele?', {
    textoCitado: citadaTecnologia, respondeuBot: true,
    assuntoAtivo: { assunto: 'Baileys' }
  });
  assert.strictEqual(quadroContinuacao.relacaoContexto, 'continuacao');
  assert.strictEqual(assuntos.detectarAssunto('e a versão atual dele?', {
    citada: citadaTecnologia, assunto: 'Baileys', quadro: quadroContinuacao
  }).assunto, 'tecnologia');
});

test('evidencia tipada: Google Books publishedDate e edicao, nao primeira publicacao', async () => {
  const fetchMock = async (url) => {
    if (String(url).includes('openlibrary')) return resp({ docs: [] });
    return resp({ items: [{ volumeInfo: {
      title: 'Duna', authors: ['Frank Herbert'], publishedDate: '2015-03-01',
      publisher: 'Aleph', pageCount: 680, language: 'pt',
      infoLink: 'https://books.google.example/duna-2015'
    } }] });
  };
  const obra = await ent.buscarObra({ titulo: 'Duna', tipo: 'livro' },
    { fetchImpl: fetchMock, log: () => {} });
  assert.strictEqual(obra.evidencia.anoEdicao, '2015');
  assert.strictEqual(obra.evidencia.primeiraPublicacao, '');
  assert.strictEqual(obra.evidencia.editora, 'Aleph');
  assert.strictEqual(obra.evidencia.paginasEdicao, 680);
  assert.strictEqual(obra.evidencia.autor, 'Frank Herbert');
  const resposta = ent.respostaFatoObra('Quando foi publicado o livro Duna?', obra);
  assert.match(resposta, /edição.*2015/i);
  assert.match(resposta, /não confirmei.*primeira publicação/i);
  assert.doesNotMatch(resposta, /publicado originalmente em 2015/i);
  assert.match(obra.blocoRefinado, /Ano da edicao: 2015/);
  assert.doesNotMatch(obra.blocoRefinado, /Primeira publicacao: 2015/);
});

test('evidencia tipada: Open Library separa primeira, edicao, autor e paginas', async () => {
  const fetchMock = async () => resp({ docs: [{
    title: 'Dune', alternative_title: ['Duna'], first_publish_year: 1965,
    publish_year: [1965, 2010, 2015], author_name: ['Frank Herbert'],
    number_of_pages_median: 412, key: '/works/OL1W'
  }] });
  const obra = await ent.buscarObra({ titulo: 'Duna', tipo: 'livro' },
    { fetchImpl: fetchMock, log: () => {} });
  assert.strictEqual(obra.evidencia.primeiraPublicacao, '1965');
  assert.strictEqual(obra.evidencia.anoEdicao, '2015');
  assert.strictEqual(obra.evidencia.autor, 'Frank Herbert');
  assert.strictEqual(obra.evidencia.paginasEdicao, 412);
  assert.match(ent.respostaFatoObra('Quando foi publicado o livro Duna?', obra),
    /1965.*primeira publicação/i);
});

test('evidencia tipada: serie separa estreia, periodo e primeiro volume', async () => {
  const fetchMock = async () => resp({ docs: [
    { title: 'Harry Potter and the Chamber of Secrets', first_publish_year: 1998, author_name: ['J. K. Rowling'] },
    { title: "Harry Potter and the Philosopher's Stone", first_publish_year: 1997, author_name: ['J. K. Rowling'] }
  ] });
  const obra = await ent.buscarObra({ titulo: 'Harry Potter', tipo: 'livro' },
    { fetchImpl: fetchMock, log: () => {} });
  assert.strictEqual(obra.evidencia.primeiroVolume, "Harry Potter and the Philosopher's Stone");
  assert.strictEqual(obra.evidencia.primeiraPublicacao, '1997');
  assert.match(ent.respostaFatoObra('Quando foi publicada Harry Potter?', obra), /primeiro livro/i);
});

test('divergencia no mesmo atributo nao e escolhida silenciosamente', () => {
  const consolidada = intencao.consolidarEvidencias([
    { fonte: 'Fonte A', campo: 'primeiraPublicacao', valor: '1965' },
    { fonte: 'Fonte B', campo: 'primeiraPublicacao', valor: '1966' },
    { fonte: 'Fonte B', campo: 'anoEdicao', valor: '2015' }
  ]);
  assert.strictEqual(consolidada.campos.primeiraPublicacao.valor, '');
  assert.deepStrictEqual(consolidada.campos.primeiraPublicacao.valores, ['1965', '1966']);
  assert.strictEqual(consolidada.campos.anoEdicao.valor, '2015');
  assert.strictEqual(consolidada.divergencias.length, 1);
  assert.strictEqual(consolidada.divergencias[0].campo, 'primeiraPublicacao');
});

test('arbitro: precedencia seguranca > provocacao/correcao/meta > comando > pendente > continuacao', () => {
  assert.strictEqual(intencao.montarQuadroIntencao('seu burro', {
    segurancaBarrar: true, pendenteDownload: { opcoes: [{}] }
  }).rota, 'seguranca');
  assert.strictEqual(intencao.montarQuadroIntencao('manda a letra dela', {
    musicaAtiva: { titulo: 'X' }, pendenteDownload: { opcoes: [{}] }
  }).modulo, 'letra');
  assert.strictEqual(intencao.montarQuadroIntencao('e o autor?', contextoDuna).rota, 'continuacao');
});

test('validador de saida confere entidade, atributo e campo tipado', () => {
  const quadro = intencao.montarQuadroIntencao(
    'Quando foi publicada Harry Potter?', contextoDuna);
  const ok = intencao.validarSaidaQuadro(
    'Harry Potter é uma série; o primeiro livro foi publicado originalmente em 1997.',
    quadro,
    { evidencia: { primeiraPublicacao: '1997', primeiroVolume: 'Harry Potter and the Philosopher\'s Stone' } });
  assert.strictEqual(ok.veredito, 'ok');

  const entidadeErrada = intencao.validarSaidaQuadro(
    'Duna foi publicado originalmente em 1965.', quadro,
    { evidencia: { primeiraPublicacao: '1997' } });
  assert.strictEqual(entidadeErrada.veredito, 'invalida');
  assert.ok(entidadeErrada.motivos.includes('entidade-divergente'));

  const campoErrado = intencao.validarSaidaQuadro(
    'Harry Potter foi publicado originalmente em 2015.', quadro,
    { evidencia: { primeiraPublicacao: '', anoEdicao: '2015' } });
  assert.strictEqual(campoErrado.veredito, 'invalida');
  assert.ok(campoErrado.motivos.includes('campo-tipado-divergente'));
});

test('log de decisao sanitizado: so metadados seguros', () => {
  const quadro = intencao.montarQuadroIntencao(
    'Quando foi publicada Harry Potter? 5511999990001 segredo', contextoDuna);
  const linha = intencao.formatarLogDecisao(quadro, {
    fonte: 'Open Library', campo: 'primeiraPublicacao', veredito: 'ok',
    texto: 'Harry Potter 5511999990001 segredo', chatId: '5511999990001@s.whatsapp.net'
  });
  assert.match(linha, /ato=pergunta/);
  assert.match(linha, /rota=obra/);
  assert.match(linha, /relacaoContexto=citada-fundo/);
  assert.match(linha, /campo=primeiraPublicacao/);
  assert.match(linha, /veredito=ok/);
  assert.doesNotMatch(linha, /Harry|Duna|5511999990001|segredo|whatsapp/i);
});

test('orquestrador monta quadro antes dos modulos e provocacao consome o quadro', () => {
  const orq = fs.readFileSync(path.join(__dirname, '..', 'core', 'orquestrador.js'), 'utf8');
  const iQuadro = orq.indexOf('montarQuadroIntencao');
  assert.ok(iQuadro > 0);
  for (const trecho of ['tratarAcusacao(sock', 'tratarAgenda(ctx)', 'tratarPedidoPV(sock',
    'tratarPendentesDownload(ctx)', 'classificarContrato(dados.texto']) {
    assert.ok(iQuadro < orq.indexOf(trecho), trecho);
  }
  assert.match(orq, /dados\.quadro/);
  assert.match(orq, /formatarLogDecisao/);
  assert.match(orq, /quadro\.ato === 'provocacao'/);
});

test('sonda 1: atributo sozinho nao captura pergunta nova; referencial longo continua', () => {
  for (const frase of [
    'quando nasceu santos dumont?',
    'quando foi a segunda guerra mundial?',
    'quando o iphone foi lancado?'
  ]) {
    const q = intencao.montarQuadroIntencao(frase, contextoDuna);
    assert.strictEqual(q.ato, 'pergunta', frase + ' ' + JSON.stringify(q));
    assert.strictEqual(q.contextoAutorizado, false, frase);
    assert.notStrictEqual(q.entidadeAtual, 'duna', frase);
  }
  const longa = intencao.montarQuadroIntencao(
    'e o autor desse livro que voce falou antes, ele escreveu mais alguma coisa alem dessa serie?',
    contextoDuna);
  assert.strictEqual(longa.ato, 'continuacao');
  assert.strictEqual(longa.entidadeAtual, 'duna');
  assert.strictEqual(longa.contextoAutorizado, true);
});

test('sonda 2: meta-fontes exige citada e meta-comentario nao vence comando', () => {
  for (const frase of ['qual a data de hoje?', 'qual a data do lancamento de Duna?', 'quais fontes voce usa pra pesquisar?']) {
    assert.notStrictEqual(intencao.montarQuadroIntencao(frase, {}).ato, 'meta', frase);
  }
  const letra = intencao.montarQuadroIntencao('boa, manda a letra', {
    textoCitado: 'É Amor Traumatizado.', respondeuBot: true,
    musicaAtiva: { titulo: 'Amor Traumatizado' }
  });
  assert.strictEqual(letra.ato, 'comando');
  assert.strictEqual(letra.modulo, 'letra');
  const agenda = intencao.montarQuadroIntencao('perfeito, agenda pra amanha', {
    textoCitado: 'Posso agendar.', respondeuBot: true
  });
  assert.strictEqual(agenda.ato, 'comando');
  assert.strictEqual(agenda.modulo, 'agenda');
});

test('sonda 3: provocacao exige direcao real e confirmacao pendente nao e ironia', () => {
  for (const frase of ['meu irmao sabe muito', 'meu pai e um genio kkk', 'o professor e muito inteligente, ne']) {
    const q = intencao.montarQuadroIntencao(frase, { ehGrupo: false, foiChamado: true });
    assert.notStrictEqual(q.ato, 'provocacao', frase);
    assert.strictEqual(pistas.ehProvocacaoIronica(frase, { ehGrupo: false }), false, frase);
  }
  for (const frase of ['aham', 'uhum', 'claro']) {
    assert.notStrictEqual(intencao.montarQuadroIntencao(frase, {
      leituraPendente: true, pendenteDownload: { opcoes: [{}, {}] }
    }).ato, 'provocacao', frase);
  }
});

test('sonda 4: gate pendentes/disputa aceita predicados internos', () => {
  const formato = { aguardandoFormato: true, opcoes: [{}, {}] };
  for (const frase of ['em mp3 por favor', 'a segunda opcao', 'quero a 2']) {
    const q = intencao.montarQuadroIntencao(frase, { pendenteDownload: formato });
    assert.strictEqual(q.pendenteAutorizado, true, frase + ' ' + JSON.stringify(q));
  }
  for (const frase of ['pode continuar', 'continua ai', 'continua aqui']) {
    const q = intencao.montarQuadroIntencao(frase, { pendente: { resto: 'x' } });
    assert.strictEqual(q.pendenteAutorizado, true, frase + ' ' + JSON.stringify(q));
  }
  for (const frase of ['discordo, o valor era outro', 'sim, concordo com o segundo valor']) {
    const q = intencao.montarQuadroIntencao(frase, {
      textoCitado: 'O valor era 10, nao 12?', respondeuBot: true,
      disputaAtiva: true
    });
    assert.strictEqual(q.contextoAutorizado, true, frase + ' ' + JSON.stringify(q));
    assert.notStrictEqual(q.ato, 'meta', frase);
  }
});

test('sonda 5: divergencia 1965x1966 nao vira edicao nem some; homonimo sem autor nao vence por ano', async () => {
  const fetchDivergente = async () => resp({ docs: [
    { title: 'Dune', alternative_title: ['Duna'], first_publish_year: 1965, author_name: ['Frank Herbert'] },
    { title: 'Dune', alternative_title: ['Duna'], first_publish_year: 1966, author_name: ['Frank Herbert'] }
  ] });
  const obra = await ent.buscarObra({ titulo: 'Duna', tipo: 'livro' },
    { fetchImpl: fetchDivergente, log: () => {} });
  assert.notStrictEqual(obra.evidencia.anoEdicao, '1966');
  assert.strictEqual(obra.evidencia.primeiraPublicacao, '1965');
  const resposta = ent.respostaFatoObra('Quando foi publicado o livro Duna?', obra);
  assert.match(resposta, /diverg/i);
  assert.match(resposta, /1965/);
  assert.match(resposta, /1966/);

  const fetchHomonimo = async () => resp({ docs: [
    { title: 'Duna', first_publish_year: 2020, author_name: ['Autor Certo'], edition_count: 50 },
    { title: 'Duna', first_publish_year: 1900 }
  ] });
  const homonimo = await ent.buscarObra({ titulo: 'Duna', tipo: 'livro' },
    { fetchImpl: fetchHomonimo, log: () => {} });
  assert.notStrictEqual(homonimo.evidencia.primeiraPublicacao, '1900');
});

test('sonda 6: citada-fundo nao entra no prompt factual e validador aceita mencao de fundo', () => {
  const orq = require('../core/orquestrador');
  const quadro = intencao.montarQuadroIntencao('Quando foi publicada Harry Potter?', contextoDuna);
  const contratoFactual = contrato.classificarContrato('Quando foi publicada Harry Potter?', {
    ...contextoDuna, quadro
  });
  const ctx = orq.montarContextoMemoria({
    chatId: 'probe6@s.whatsapp.net', texto: 'Quando foi publicada Harry Potter?',
    textoCitado: citadaDuna, respondeuBot: true, ehGrupo: false, pessoas: [], quadro
  }, contratoFactual);
  assert.doesNotMatch(ctx.contexto, /e sobre ela que a pessoa pergunta/i);
  assert.doesNotMatch(ctx.contexto, /Frank Herbert|1965/);

  const ok = intencao.validarSaidaQuadro(
    'O primeiro livro saiu originalmente em 1997, diferente de Duna, que e de 1965.',
    quadro, { evidencia: { primeiraPublicacao: '1997' } });
  assert.strictEqual(ok.veredito, 'ok', JSON.stringify(ok));
});

test('sonda 7: foto atual entra na pasta; fio e financeiro curto mantem contexto', () => {
  const conversa = fs.readFileSync(path.join(__dirname, '..', 'core', 'fluxos', 'conversa.js'), 'utf8');
  assert.match(conversa, /fotoAtual:\s*descricao/);

  const fio = intencao.montarQuadroIntencao('qual era o assunto mesmo?', {
    fioPV: { assunto: 'Duna', citada: citadaDuna, pedido: 'continua' }
  });
  assert.strictEqual(fio.contextoAutorizado, true, JSON.stringify(fio));

  const fin = intencao.montarQuadroIntencao('subiu hoje?', {
    textoCitado: 'O dolar esta em R$ 5,40 hoje.', respondeuBot: true,
    assuntoAtivo: { assunto: 'dolar cotacao' }
  });
  assert.strictEqual(fin.ato, 'continuacao', JSON.stringify(fin));
  assert.strictEqual(fin.modulo, 'financeiro');
  assert.strictEqual(fin.contextoAutorizado, true);
});

test('sonda 8: correcao sem alvo nao limpa; comando junto executa; quis dizer continua', () => {
  const semAlvo = intencao.montarQuadroIntencao('isso ta errado', {});
  assert.strictEqual(semAlvo.ato, 'correcao');
  assert.strictEqual(semAlvo.invalidaContexto, false);

  const agenda = intencao.montarQuadroIntencao('isso ta errado, agenda um post pra amanha', contextoDuna);
  assert.strictEqual(agenda.ato, 'comando', JSON.stringify(agenda));
  assert.strictEqual(agenda.modulo, 'agenda');

  const esclarecimento = intencao.montarQuadroIntencao('eu quis dizer o autor', contextoDuna);
  assert.strictEqual(esclarecimento.ato, 'continuacao', JSON.stringify(esclarecimento));
  assert.strictEqual(esclarecimento.entidadeAtual, 'duna');
  assert.strictEqual(esclarecimento.invalidaContexto, false);
});

test('baixa: log fonte allowlist e provocacao salva resposta real', () => {
  const quadro = intencao.montarQuadroIntencao('seu burro', {});
  const linha = intencao.formatarLogDecisao(quadro, { fonte: 'Fonte Inventada 5511999990001', veredito: 'ok' });
  assert.match(linha, /fonte=-/);
  assert.doesNotMatch(linha, /5511999990001|Inventada/);
  const orq = fs.readFileSync(path.join(__dirname, '..', 'core', 'orquestrador.js'), 'utf8');
  assert.doesNotMatch(orq, /salvarTrocaCurta\(dados, '\[provocacao ironica\]'\)/);
});

test('residual item1: atributo sem entidade nova + citada/ultimaObra continua obra', () => {
  for (const frase of ['quantas temporadas tem?', 'qual o autor?']) {
    const q = intencao.montarQuadroIntencao(frase, contextoDuna);
    assert.strictEqual(q.ato, 'continuacao', frase + ' ' + JSON.stringify(q));
    assert.strictEqual(q.modulo, 'obra', frase);
    assert.strictEqual(q.entidadeAtual, 'duna', frase);
    assert.strictEqual(q.relacaoContexto, 'continuacao', frase);
    assert.strictEqual(q.contextoAutorizado, true, frase);
    const obra = ent.montarConsultaObra({
      texto: frase, textoCitado: citadaDuna,
      tituloContexto: 'Duna', tipoContexto: 'livro', quadro: q
    });
    assert.match(obra.titulo, /^duna$/i, frase);
  }
  // Pergunta nova com entidade/assunto proprio continua resetando.
  for (const frase of [
    'quando nasceu santos dumont?',
    'quando foi a segunda guerra mundial?',
    'quando o iphone foi lancado?',
    'qual o autor de Harry Potter?'
  ]) {
    const q = intencao.montarQuadroIntencao(frase, contextoDuna);
    assert.strictEqual(q.ato, 'pergunta', frase + ' ' + JSON.stringify(q));
    assert.strictEqual(q.contextoAutorizado, false, frase);
    assert.notStrictEqual(q.entidadeAtual, 'duna', frase);
  }
});

test('revisao: comando generico nao herda obra; comando referencial continua', () => {
  for (const frase of ['manda um poema', 'cria uma historia', 'faz um resumo', 'explica fotossintese']) {
    const q = intencao.montarQuadroIntencao(frase, contextoDuna);
    assert.strictEqual(q.ato, 'comando', frase + ' ' + JSON.stringify(q));
    assert.strictEqual(q.contextoAutorizado, false, frase);
    assert.notStrictEqual(q.entidadeAtual, 'duna', frase);
    assert.notStrictEqual(q.modulo, 'obra', frase);
  }
  const letra = intencao.montarQuadroIntencao('manda a letra', {
    musicaAtiva: { titulo: 'Amor Traumatizado' }
  });
  assert.strictEqual(letra.modulo, 'letra');
  assert.strictEqual(letra.contextoAutorizado, true);
  const explica = intencao.montarQuadroIntencao('explica isso', contextoDuna);
  assert.strictEqual(explica.contextoAutorizado, true);
  assert.strictEqual(explica.entidadeAtual, 'duna');
});

test('revisao: variantes Harry Potter serie/filme/livro/autor resetam citada', () => {
  const casos = [
    ['quando foi publicada a serie harry potter?', 'primeiraPublicacao', 'livro'],
    ['quando estreou o filme harry potter?', 'estreia', 'filme'],
    ['quem escreveu o livro harry potter?', 'autor', 'livro'],
    ['qual o autor de harry potter?', 'autor', 'livro'],
    ['quantas temporadas tem a serie harry potter?', 'periodoSerie', 'serie'],
    ['sinopse do filme harry potter', 'sinopse', 'filme'],
    ['harry potter e de quando?', 'data', null],
    ['me fala de harry potter', '', null]
  ];
  for (const [frase, atributo, tipo] of casos) {
    const q = intencao.montarQuadroIntencao(frase, contextoDuna);
    assert.strictEqual(q.entidadeAtual, 'harry potter', frase + ' ' + JSON.stringify(q));
    assert.strictEqual(q.relacaoContexto, 'citada-fundo', frase);
    assert.strictEqual(q.contextoAutorizado, false, frase);
    if (atributo) assert.strictEqual(q.atributoPedido, atributo, frase);
    const obra = ent.montarConsultaObra({
      texto: frase, textoCitado: citadaDuna,
      tituloContexto: 'Duna', tipoContexto: 'livro', quadro: q
    });
    assert.strictEqual(obra.titulo, 'harry potter', frase);
    if (tipo) assert.strictEqual(obra.tipo, tipo, frase);
    assert.doesNotMatch(obra.consulta, /duna/i, frase);
  }
});

test('revisao: citada-fundo nao entra no prompt da obra', () => {
  const fluxoObra = fs.readFileSync(path.join(__dirname, '..', 'core', 'fluxos', 'obra.js'), 'utf8');
  assert.match(fluxoObra, /textoCitado:\s*quadroObra && !quadroObra\.contextoAutorizado \? '' : dados\.textoCitado/);
});

test('revisao: validador apos revisao LLM e deterministica validada pula revisao', () => {
  const conversa = fs.readFileSync(path.join(__dirname, '..', 'core', 'fluxos', 'conversa.js'), 'utf8');
  const iRevisao = conversa.indexOf('await revisarResposta');
  const iValidadorDepois = conversa.indexOf('validarQuadroAtual(textoResposta)', iRevisao);
  assert.ok(iRevisao > 0 && iValidadorDepois > iRevisao, 'validador depois da revisao');
  assert.match(conversa, /deterministicaValidada/);
  assert.match(conversa, /!deterministicaValidada/);
});

test('revisao: divergencia distante nao e escolha silenciosa', async () => {
  const fetchMock = async () => resp({ docs: [
    { title: 'DUNA', alternative_title: ['Duna'], first_publish_year: 2015, publish_year: [2015], author_name: ['Frank Herbert'] },
    { title: 'Dune', alternative_title: ['Duna'], first_publish_year: 1965, publish_year: [1965, 2010], author_name: ['Frank Herbert'] }
  ] });
  const obra = await ent.buscarObra({ titulo: 'Duna', tipo: 'livro' },
    { fetchImpl: fetchMock, log: () => {} });
  const resposta = ent.respostaFatoObra('Quando foi publicado o livro Duna?', obra);
  assert.match(resposta, /1965/);
  assert.match(resposta, /diverg/i, resposta);
  assert.match(resposta, /2015/, resposta);
});

test('revisao: variantes naturais de entidade nao herdam Duna', () => {
  const eHarry = intencao.montarQuadroIntencao('e Harry Potter?', contextoDuna);
  assert.strictEqual(eHarry.entidadeAtual, 'harry potter', JSON.stringify(eHarry));
  assert.strictEqual(eHarry.relacaoContexto, 'citada-fundo');
  assert.strictEqual(eHarry.contextoAutorizado, false);

  const invertida = intencao.montarQuadroIntencao(
    'Harry Potter foi publicado quando?', contextoDuna);
  assert.strictEqual(invertida.entidadeAtual, 'harry potter', JSON.stringify(invertida));
  assert.strictEqual(invertida.atributoPedido, 'primeiraPublicacao');
  assert.strictEqual(invertida.modulo, 'obra');
  assert.strictEqual(invertida.contextoAutorizado, false);

  const roma = intencao.montarQuadroIntencao('história de Roma?', contextoDuna);
  assert.strictEqual(roma.entidadeAtual, 'roma', JSON.stringify(roma));
  assert.notStrictEqual(roma.atributoPedido, 'sinopse');
  assert.notStrictEqual(roma.modulo, 'obra');
  assert.strictEqual(roma.contextoAutorizado, false);

  // Negativos: continuacao referencial legitima continua Duna.
  for (const frase of ['e o autor?', 'e a versao atual dele?']) {
    const q = intencao.montarQuadroIntencao(frase, contextoDuna);
    assert.strictEqual(q.entidadeAtual, 'duna', frase + ' ' + JSON.stringify(q));
    assert.strictEqual(q.relacaoContexto, 'continuacao', frase);
  }
});

test('sonda 9: agenda incompleta claro nao e provocacao', () => {
  for (const frase of ['claro', 'aham', 'uhum']) {
    const q = intencao.montarQuadroIntencao(frase, { agendaIncompleta: true });
    assert.notStrictEqual(q.ato, 'provocacao', frase + ' ' + JSON.stringify(q));
    assert.strictEqual(q.pendenteAutorizado, true, frase + ' ' + JSON.stringify(q));
    assert.strictEqual(q.modulo, 'agenda', frase + ' ' + JSON.stringify(q));
  }
  const orq = fs.readFileSync(path.join(__dirname, '..', 'core', 'orquestrador.js'), 'utf8');
  assert.match(orq, /agendaIncompleta:/);
});

test('sonda 10: entidade atual nao troca modulo nem herda obra antiga', () => {
  for (const frase of ['manda a letra de Harry Potter', 'baixa Harry Potter']) {
    const q = intencao.montarQuadroIntencao(frase, contextoDuna);
    assert.strictEqual(q.entidadeAtual, 'harry potter', frase + ' ' + JSON.stringify(q));
    assert.strictEqual(q.contextoAutorizado, false, frase + ' ' + JSON.stringify(q));
  }
  for (const frase of ['sinopse do dolar', 'quando foi publicado o livro do dolar?']) {
    const q = intencao.montarQuadroIntencao(frase, contextoDuna);
    assert.strictEqual(q.modulo, 'obra', frase + ' ' + JSON.stringify(q));
  }
  const cotacao = intencao.montarQuadroIntencao('qual a cotacao do dolar?', contextoDuna);
  assert.strictEqual(cotacao.modulo, 'financeiro');
});

test('sonda 11: terceira pessoa com vocativo nao e provocacao dirigida', () => {
  for (const frase of [
    'Jarves, meu irmao sabe muito', 'Jarves, ele sabe muito kkk',
    'Jarves, o professor e muito inteligente, ne',
    'Jarves, por que ele e tao burro?',
    'Jarves sabe muito kkk', 'Jarves ta lento hoje', 'Jarves genio kkk'
  ]) {
    const q = intencao.montarQuadroIntencao(frase, { ehGrupo: true, foiChamado: true });
    assert.notStrictEqual(q.ato, 'provocacao', frase + ' ' + JSON.stringify(q));
    assert.strictEqual(pistas.ehProvocacaoIronica(frase, { ehGrupo: true }), false, frase);
  }
});

test('sonda 12: pendente formato recolhe resumo e comando de formato', () => {
  const formato = { aguardandoFormato: true };
  for (const frase of ['resumo', 'quero resumo', 'baixa a musica', 'baixa o video']) {
    const q = intencao.montarQuadroIntencao(frase, { pendenteDownload: formato });
    assert.strictEqual(q.pendenteAutorizado, true, frase + ' ' + JSON.stringify(q));
  }
  const nova = intencao.montarQuadroIntencao('quem foi Marie Curie?', { pendenteDownload: formato });
  assert.strictEqual(nova.pendenteAutorizado, false);
});

test('sonda 13: homonimo obra autor pelo sobrenome e variante do autor', async () => {
  const fetchSobrenome = async () => resp({ docs: [
    { title: 'Duna', first_publish_year: 2020, author_name: ['Autor Errado'], edition_count: 99 },
    { title: 'Duna', first_publish_year: 1965, author_name: ['Frank Herbert'], edition_count: 1 }
  ] });
  const porSobrenome = await ent.buscarObra(
    { titulo: 'Duna', tipo: 'livro', contexto: 'o livro do Herbert' },
    { fetchImpl: fetchSobrenome, log: () => {} });
  assert.strictEqual(porSobrenome.autor, 'Frank Herbert', JSON.stringify(porSobrenome));
  assert.strictEqual(porSobrenome.evidencia.primeiraPublicacao, '1965');

  const fetchVariante = async () => resp({ docs: [
    { title: 'Duna', first_publish_year: 2015, author_name: ['Frank Herbert'], edition_count: 99 },
    { title: 'Dune', alternative_title: ['Duna'], first_publish_year: 1965, author_name: ['Herbert, Frank'] }
  ] });
  const variante = await ent.buscarObra({ titulo: 'Duna', tipo: 'livro' },
    { fetchImpl: fetchVariante, log: () => {} });
  assert.strictEqual(variante.evidencia.primeiraPublicacao, '1965', JSON.stringify(variante));
});
