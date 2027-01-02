const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const intencao = require('../core/intencao');
const { criarCurta, JANELA_TTL_MS } = require('../memoria/curta');

const contextoDuna = {
  textoCitado: 'Duna foi publicado originalmente em 1965.',
  respondeuBot: true,
  ultimaObra: { titulo: 'Duna', tipo: 'livro' }
};

test('arbitro completo: modulo so executa quando e dono da rota', () => {
  const harry = intencao.montarQuadroIntencao('Quando foi publicada Harry Potter?', contextoDuna);
  assert.strictEqual(intencao.avaliarRota(harry, 'obra').autorizado, true);
  assert.strictEqual(intencao.avaliarRota(harry, 'agenda').autorizado, false);
  assert.strictEqual(intencao.avaliarRota(harry, 'download', { candidato: true }).autorizado, false);
  assert.strictEqual(intencao.avaliarRota(harry, 'conversa').autorizado, true);

  const agenda = intencao.montarQuadroIntencao('agenda um post pra amanha as 9h', contextoDuna);
  assert.strictEqual(intencao.avaliarRota(agenda, 'agenda').autorizado, true);
  assert.strictEqual(intencao.avaliarRota(agenda, 'obra', { candidato: true }).autorizado, false);

  const meta = intencao.montarQuadroIntencao('quais fontes dessa pesquisa?', contextoDuna);
  for (const modulo of ['agenda', 'boas-vindas', 'pv', 'download', 'imagem', 'leitura', 'financeiro']) {
    assert.strictEqual(intencao.avaliarRota(meta, modulo, { candidato: true }).autorizado, false, modulo);
  }

  const pendente = intencao.montarQuadroIntencao('1', { pendenteDownload: { opcoes: [{}, {}] } });
  assert.strictEqual(intencao.avaliarRota(pendente, 'pendente-download').autorizado, true);
  const nova = intencao.montarQuadroIntencao('quem foi Marie Curie?', { pendenteDownload: { opcoes: [{}, {}] } });
  assert.strictEqual(intencao.avaliarRota(nova, 'pendente-download', { candidato: true }).autorizado, false);

  const orq = fs.readFileSync(path.join(__dirname, '..', 'core', 'orquestrador.js'), 'utf8');
  for (const modulo of ['boas-vindas', 'agenda', 'pv', 'pendente-download', 'disputa',
    'financeiro', 'audio', 'identificar-musica', 'letra', 'resumo-video', 'download',
    'imagem', 'menu', 'leitura', 'conversa']) {
    assert.match(orq, new RegExp("podeExecutar\\('" + modulo + "'"), modulo);
  }
});

test('contexto validade: janela expira e troca guarda quadro', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-curta-'));
  const curta = criarCurta(path.join(dir, 'curta.json'));
  const agora = Date.now();
  curta.alimentarJanela({ chatId: 'g', texto: 'assunto velho', messageId: 'old', timestamp: agora - JANELA_TTL_MS - 1000 });
  curta.alimentarJanela({ chatId: 'g', texto: 'assunto atual', messageId: 'new', timestamp: agora });
  assert.deepStrictEqual(curta.buscarJanela('g', agora).map((m) => m.texto), ['assunto atual']);
  assert.deepStrictEqual(curta.buscarJanela('g', agora + JANELA_TTL_MS + 1000), []);

  const quadro = intencao.montarQuadroIntencao('Quando foi publicada Harry Potter?', contextoDuna);
  curta.adicionarTroca('g', {
    texto: 'Quando foi publicada Harry Potter?', ehGrupo: true, foiChamado: true,
    messageId: 'm1', timestamp: agora, quadro, comBase: true
  }, 'O primeiro livro saiu em 1997.');
  const trocas = curta.buscar('g');
  assert.strictEqual(trocas[0].entidade, 'harry potter');
  assert.strictEqual(trocas[0].atributo, 'primeiraPublicacao');
  assert.strictEqual(trocas[1].entidade, 'harry potter');
  assert.strictEqual(trocas[1].relacaoContexto, 'citada-fundo');
  assert.strictEqual(trocas[1].modulo, 'obra');

  const invalidou = curta.invalidarUltimaTroca('g', { motivo: 'correcao-citada' });
  assert.strictEqual(invalidou.ok, true);
  const depois = curta.buscar('g');
  assert.strictEqual(depois[1].corrigida, true);
  assert.strictEqual(depois[1].invalidaComoFato, true);
  assert.strictEqual(curta.buscarJanela('g', agora).some((m) => m.quem === 'bot' && !m.invalidaComoFato), false);
});

test('instrucao curta do quadro e log limpo com fonte/campo/contexto', () => {
  const quadro = intencao.montarQuadroIntencao('Quando foi publicada Harry Potter?', contextoDuna);
  const instrucao = intencao.instrucaoQuadro(quadro);
  assert.match(instrucao, /Entidade atual: harry potter/);
  assert.match(instrucao, /Atributo pedido: primeiraPublicacao/);
  assert.match(instrucao, /contexto antigo.*fundo.*nao.*retom/i);
  assert.ok(instrucao.length < 420, instrucao);

  const continuacao = intencao.montarQuadroIntencao('e o autor?', contextoDuna);
  assert.match(intencao.instrucaoQuadro(continuacao), /Continuacao referencial.*duna/i);
  const provocacao = intencao.montarQuadroIntencao('por que tao burro?', contextoDuna);
  assert.match(intencao.instrucaoQuadro(provocacao), /uma ou duas frases.*sem retomar/i);

  const linha = intencao.formatarLogDecisao(quadro, {
    fonte: 'Open Library', campo: 'primeiraPublicacao', veredito: 'ok'
  });
  assert.match(linha, /fonte=open-library/);
  assert.match(linha, /campo=primeiraPublicacao/);
  assert.match(linha, /contexto=ignorado/);
  assert.strictEqual((linha.match(/\[intencao\]/g) || []).length, 1);

  const orq = fs.readFileSync(path.join(__dirname, '..', 'core', 'orquestrador.js'), 'utf8');
  assert.match(orq, /instrucaoQuadro\(quadro\)/);
  const conversa = fs.readFileSync(path.join(__dirname, '..', 'core', 'fluxos', 'conversa.js'), 'utf8');
  assert.strictEqual((conversa.match(/formatarLogDecisao/g) || []).length, 1,
    'log final unico, sem duplicar pre/post revisao');
});

test('contexto nao autorizado nao injeta fatos/temas e respeita teto do quadro', () => {
  const orq = require('../core/orquestrador');
  const contrato = require('../core/contrato');
  const quadro = intencao.montarQuadroIntencao('Quando foi publicada Harry Potter?', contextoDuna);
  quadro.orcamento.contextoChars = 500;
  const c = contrato.classificarContrato('Quando foi publicada Harry Potter?', { quadro });
  const ctx = orq.montarContextoMemoria({
    chatId: 'restante@s.whatsapp.net', texto: 'Quando foi publicada Harry Potter?',
    textoCitado: contextoDuna.textoCitado, respondeuBot: true, pessoas: [], quadro
  }, c);
  assert.ok(ctx.contexto.length <= 500, String(ctx.contexto.length));
  const memoria = fs.readFileSync(path.join(__dirname, '..', 'core', 'fluxos', 'memoria-contexto.js'), 'utf8');
  assert.match(memoria, /fatosRelevantes = contextoAutorizado/);
  assert.match(memoria, /resumoTemas = contextoAutorizado/);
});

test('sondas colisao: candidatos com precedencia unica e contrato consome vencedor', () => {
  const contrato = require('../core/contrato');
  const casos = [
    ['agenda um post e baixa a musica', 'agenda'],
    ['baixa a musica e manda a letra dela', 'letra'],
    ['manda a letra e baixa o video', 'letra'],
    ['qual a cotacao do dolar e a sinopse de Duna?', 'financeiro'],
    ['sinopse de Duna e cotacao do dolar', 'obra'],
    ['desenha um gato e agenda um post', 'agenda'],
    ['le o capitulo 1 em audio e baixa a musica', 'leitura'],
    ['corrige esse codigo e agenda um post', 'codigo'],
    ['menu e agenda um post', 'menu']
  ];
  for (const [frase, vencedor] of casos) {
    const q = intencao.montarQuadroIntencao(frase, contextoDuna);
    assert.ok(Array.isArray(q.candidatos) && q.candidatos.length >= 2, frase + ' ' + JSON.stringify(q));
    assert.strictEqual(q.candidatos[0].modulo, vencedor, frase + ' ' + JSON.stringify(q.candidatos));
    assert.strictEqual(q.modulo, vencedor, frase);
    assert.strictEqual(q.vencedor, vencedor, frase);
    for (const c of q.candidatos.slice(1)) {
      assert.strictEqual(intencao.avaliarRota(q, c.modulo, { candidato: true }).autorizado,
        c.modulo === vencedor, frase + ' perdedor ' + c.modulo);
    }
    const c = contrato.classificarContrato(frase, { quadro: q, ...contextoDuna });
    assert.strictEqual(c.quadro.vencedor, vencedor, frase);
    if (!['codigo', 'menu'].includes(vencedor)) assert.strictEqual(c.modulo, vencedor, frase + ' ' + JSON.stringify(c));
  }
  const q = intencao.montarQuadroIntencao('agenda um post e baixa a musica', {});
  assert.ok(q.proveniencia.criadoEm > 0);
  assert.ok(q.proveniencia.expiraEm > q.proveniencia.criadoEm);
  assert.strictEqual(intencao.envelopeContexto({ timestamp: Date.now() - 6 * 60 * 60 * 1000 }).valido, false);
  assert.strictEqual(intencao.envelopeContexto({ timestamp: Date.now(), invalidaComoFato: true }).valido, false);
  assert.strictEqual(intencao.envelopeContexto({ timestamp: Date.now() }).valido, true);
});
