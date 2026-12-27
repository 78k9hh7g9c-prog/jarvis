// testes/pistas.test.js
// Tres pistas, porta de saida factual, cache de assunto, ordem final
// e regressao: detalhado no grupo (1663 chars) com emoji nas pontas.
const test = require('node:test');
const assert = require('node:assert');
const pistas = require('../core/pistas');
const { LIMITE_MSG, LIMITE_PRIMEIRO_GRUPO } = require('../whatsapp/responder');
const { ajustarEmojis } = require('../linguagens/emoji');

test('pistas: generico zero token, leve opiniao, factual sinal', () => {
  assert.strictEqual(pistas.classificarPista('Jarves, oi').pista, 'generico');
  assert.strictEqual(pistas.classificarPista('valeu, jarv').pista, 'generico');
  assert.strictEqual(pistas.classificarPista('Jarves, o que você acha disso?').pista, 'leve');
  assert.strictEqual(pistas.classificarPista('Jarves, quem foi Marie Curie?').pista, 'factual');
  assert.strictEqual(pistas.classificarPista('Jarves, explica detalhado fotossíntese').pista, 'factual');
  assert.strictEqual(pistas.classificarPista('Jarves, explica detalhado fotossíntese').detalhado, true);
  assert.match(pistas.respostaGenerica('oi', { ehGrupo: true }), /🙄$/);
  assert.match(pistas.respostaGenerica('oi', { ehGrupo: false }), /😅😊$/);
});

test('pistas: ambiguo com assunto ativo e factual; sem assunto, leve', () => {
  const comAssunto = pistas.classificarPista('e ainda tem mais disso né?', {
    assuntoAtivo: { assunto: 'fotossintese' }
  });
  assert.strictEqual(comAssunto.pista, 'factual');
  assert.strictEqual(comAssunto.incerto, true);
  const semAssunto = pistas.classificarPista('e ainda tem mais disso né?');
  assert.strictEqual(semAssunto.pista, 'leve');
  // Nome + citada factual herda a pista da citada.
  assert.strictEqual(pistas.classificarPista('Jarvis', {
    textoCitado: 'Como funciona a fotossíntese?'
  }).pista, 'factual');
});

test('porta factual: corta dado novo sem suporte, mantem o suportado', () => {
  const base = 'Happy! e uma serie com Christopher Meloni como Nick Sax, lancada em 2017.';
  const texto = 'A serie Happy! tem Christopher Meloni como Nick Sax. ' +
    'O elenco inclui Hugh Jackman como voz principal em 2023. ' +
    'Ela foi lancada em 2017 e mistura crime com fantasia sombria no enredo.';
  const r = pistas.portaSaidaFactual(texto, { base, pergunta: 'fala da serie Happy!' });
  assert.strictEqual(r.cortou, true);
  assert.doesNotMatch(r.texto, /Hugh Jackman|2023/);
  assert.match(r.texto, /Christopher Meloni/);
});

test('porta factual: data/abreviacao/numero normalizados e termo da pergunta passam', () => {
  const base = 'O tratado foi assinado nos Estados Unidos em 2020-05-12, com 1.234,56 unidades.';
  const texto = 'O tratado dos EUA foi assinado em 12 de maio de 2020, com 1234.56 unidades registradas no documento oficial.';
  const r = pistas.portaSaidaFactual(texto, { base, pergunta: 'quando foi o tratado?' });
  assert.strictEqual(r.cortou, false, r.texto);
  // Termo que ja estava na pergunta nao e dado novo.
  const r2 = pistas.portaSaidaFactual(
    'Sobre Zachary Levi, nao confirmei participacao nenhuma na fonte consultada agora.',
    { base: 'Serie de crime e fantasia.', pergunta: 'Zachary Levi esta na serie?' });
  assert.strictEqual(r2.cortou, false, r2.texto);
  // Sem suporte nenhum: recusa honesta.
  const r3 = pistas.portaSaidaFactual('O elenco tem Hugh Jackman desde 2023.',
    { base: 'Serie de crime.', pergunta: 'e o elenco?' });
  assert.strictEqual(r3.recusou, true);
});

test('cache de assunto: guarda, pega e expira', async () => {
  const cache = pistas.criarCacheAssunto(30);
  cache.guardar('chat|pessoa', 'fotossintese', { blocoRefinado: 'base' });
  assert.strictEqual(cache.pegar('chat|pessoa').assunto, 'fotossintese');
  await new Promise((r) => setTimeout(r, 45));
  assert.strictEqual(cache.pegar('chat|pessoa'), null);
});

test('limites grupo: 1000 primeiro, excecao detalhado 3500; 1663 cabe na excecao', () => {
  assert.strictEqual(LIMITE_PRIMEIRO_GRUPO, 1000);
  assert.strictEqual(LIMITE_MSG, 3500);
  assert.ok(1663 > LIMITE_PRIMEIRO_GRUPO, 'sem detalhado, 1663 cortaria nos 1000 + oferta PV');
  assert.ok(1663 <= LIMITE_MSG, 'com detalhado (tamanhoDesejado=longo), 1663 nao extrapola');
});

test('emoji pontas: texto longo detalhado sempre abre e fecha com emoji', () => {
  const corpo = 'A fotossíntese converte luz, água e gás carbônico em glicose e oxigênio nas plantas. '.repeat(20);
  const texto = corpo + '\n\nResumo.';
  assert.ok(texto.length > 1600);
  const saida = ajustarEmojis(texto, 'geral', 'explica detalhado fotossíntese');
  assert.match(saida, /^\p{Extended_Pictographic}/u);
  assert.match(saida, /\p{Extended_Pictographic}(?:\uFE0F)?$/u);
  assert.match(saida, /Resumo\./);
});

test('ordem final: pipeline unico da completude porta -> invariantes -> posAjuste', () => {
  const fs = require('fs');
  const fonte = fs.readFileSync(require.resolve('../core/completude'), 'utf8');
  const iPorta = fonte.indexOf('pistas.portaSaidaFactual(saida');
  const iInv = fonte.indexOf('opcoes.invariantes(saida)');
  const iPos = fonte.indexOf('opcoes.posAjuste(saida)');
  assert.ok(iPorta > 0 && iInv > iPorta && iPos > iInv,
    `ordem errada: porta=${iPorta} invariantes=${iInv} posAjuste=${iPos}`);
  const orq = fs.readFileSync(require.resolve('../core/orquestrador'), 'utf8') +
    fs.readFileSync(require.resolve('../core/fluxos/conversa'), 'utf8');
  assert.ok(orq.includes('contratoMod.aplicarContratoSaida(textoResposta'),
    'orquestrador usa o pipeline unico');
});

test('regressao e2e: detalhado grupo 1663 chars, emoji nas pontas, sem corte', async () => {
  function stub(caminho, exports) {
    const resolvido = require.resolve(caminho);
    require.cache[resolvido] = { id: resolvido, filename: resolvido, loaded: true, exports };
  }
  const paragrafo = 'A fotossíntese é o processo pelo qual plantas convertem luz, água e gás carbônico em glicose e oxigênio, sustentando quase toda a vida na Terra. ';
  let corpo = '';
  while (corpo.length < 1600) corpo += paragrafo;
  corpo = corpo.slice(0, 1655).trim() + '\n\nResumo.';
  assert.ok(corpo.length >= 1660 && corpo.length <= 1670, 'corpo ~1663: ' + corpo.length);
  stub('../core/llm', { responder: async () => corpo });
  (function (s) { stub('../servicos/busca-midia', s); stub('../assuntos/busca-factual', s); })({
    extrairLink: () => '',
    buscarFatos: async () => ({ trechos: [{ titulo: 'Fotossíntese', trecho: 'A fotossíntese é o processo pelo qual plantas convertem luz, água e gás carbônico em glicose e oxigênio, sustentando quase toda a vida na Terra.', link: 'https://exemplo.test/foto' }] })
  });
  stub('../assuntos/financeiro', {
    classificar: () => ({ financeiro: false, escopoCompraVenda: false, ativos: [] }),
    detectarTickerComTypo: () => null,
    FRASE_ESCOPO: 'fogem do escopo 😆',
    consultar: async () => ({ resultados: [], falhas: [], agora: new Date() }),
    formatarResposta: () => '', montarEvidencia: () => ''
  });
  stub('../memoria/curta', {
    buscarJanela: () => [], buscar: () => [],
    adicionarTroca: () => ({ ok: true }),
    limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
  });
  stub('../memoria/fatos', {
    buscarDisputaAtiva: () => null, buscarFatos: () => [],
    salvarFato: () => ({ ok: false }),
    limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
  });
  stub('../memoria/temas', {
    buscarResumo: () => '', buscarTemas: () => ({}),
    registrarFatoAprovado: () => ({ ok: true }),
    sincronizarComFatos: () => ({ ok: true }),
    limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
  });
  delete require.cache[require.resolve('../core/orquestrador')];
  const { orquestrar } = require('../core/orquestrador');
  const { lerMensagem, definirInicio } = require('../whatsapp/leitor');
  definirInicio(Date.now() - 60000);
  const enviadas = [];
  const sock = {
    user: { id: '5511999990099@s.whatsapp.net', lid: '999999999999999@lid' },
    signalRepository: { lidMapping: { getPNForLID: async () => null } },
    groupMetadata: async () => ({ participants: [] }),
    sendPresenceUpdate: async () => {},
    sendMessage: async (destino, conteudo) => { enviadas.push({ destino, conteudo }); return {}; }
  };
  const msg = {
    key: { remoteJid: 'grupo-pistas@g.us', id: 'p1', participant: '666666666666666@lid', participantAlt: '5511999990011@s.whatsapp.net' },
    pushName: 'Quem Chamou',
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: { conversation: 'Jarves, explica detalhado fotossíntese' }
  };
  const dados = lerMensagem(sock, msg, { paraJanela: true });
  assert.strictEqual(dados.tamanhoDesejado, 'longo', 'detalhado = excecao do limite de grupo');
  await orquestrar(sock, dados, msg);
  const textos = enviadas.map((e) => e.conteudo.text || '').filter(Boolean);
  assert.strictEqual(textos.length, 1, 'uma mensagem so, sem corte/oferta: ' + textos.length);
  assert.ok(textos[0].length >= 1663, 'nao cortou nos 1000: ' + textos[0].length);
  assert.match(textos[0], /^\p{Extended_Pictographic}/u, 'emoji na abertura');
  assert.match(textos[0].trim(), /\p{Extended_Pictographic}(?:\uFE0F)?$/u, 'emoji no fechamento');
  assert.match(textos[0], /Resumo\./, 'paragrafo final preservado');
});

test('pistas: hipotese conceitual nao cai na pista factual (print Everett/escalas)', () => {
  const r = pistas.classificarPista(
    'Jarvis para solucionar a teoria do everett poderíamos usar uma explicação que isso só funciona em certas escalas?');
  assert.strictEqual(r.pista, 'leve');
  assert.strictEqual(r.motivo, 'hipotese-conceitual');
  assert.strictEqual(pistas.classificarPista('Jarvis, quem foi Hugh Everett?').pista, 'factual');
  assert.strictEqual(pistas.classificarPista('Jarvis, poderia pesquisar a notícia de hoje?').pista, 'factual');
});
