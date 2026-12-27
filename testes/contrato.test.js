// testes/contrato.test.js
// Matriz de regressao do contrato unico com os casos reais:
// dolar -> 17x24, funcao soma truncada, corrigir length, promise,
// fotossintese detalhado, Happy! continuacao, grupo sem chamar,
// prompt leve sem memoria (janela lida em RAM, nao despejada).
const test = require('node:test');
const assert = require('node:assert');
const contrato = require('../core/contrato');
const segmentos = require('../linguagens/segmentos');
const { dividirTexto } = require('../whatsapp/responder');

test('contrato: orcamentos travados (leve confortavel, codigo maior)', () => {
  assert.strictEqual(contrato.ORCAMENTOS.leve.maxTokens, 550);
  assert.strictEqual(contrato.ORCAMENTOS['leve-detalhado'].maxTokens, 900);
  assert.strictEqual(contrato.ORCAMENTOS.codigo.maxTokens, 900);
  assert.strictEqual(contrato.ORCAMENTOS['codigo-detalhado'].maxTokens, 1400);
  assert.strictEqual(contrato.ORCAMENTOS.conceito.maxTokens, 550);
  assert.strictEqual(contrato.ORCAMENTOS['conceito-detalhado'].maxTokens, 1200);
  assert.strictEqual(contrato.ORCAMENTOS.factual.maxTokens, 450);
  assert.strictEqual(contrato.ORCAMENTOS.generico.maxTokens, 0);
  assert.strictEqual(contrato.ORCAMENTOS.matematica.maxTokens, 0);
});

test('contrato: intencao explicita atual vence contexto ativo', () => {
  const ctxFinanceiro = { assuntoAtivo: { assunto: 'dolar' }, janela: [{ texto: 'variacao do dia' }] };
  const conta = contrato.classificarContrato('Quanto é 17 × 24', ctxFinanceiro);
  assert.strictEqual(conta.tipo, 'matematica');
  assert.strictEqual(conta.matematicaDeterministica, true);
  assert.strictEqual(contrato.respostaConta(conta.conta), '🧮 17 × 24 = 408');

  const ctxObra = { assuntoAtivo: { assunto: 'Happy!' } };
  assert.strictEqual(
    contrato.classificarContrato('Jarves, faz uma função em JavaScript que soma dois números', ctxObra).tipo,
    'codigo');
  assert.strictEqual(
    contrato.classificarContrato('Jarves, explica o que é uma promise em JavaScript', ctxFinanceiro).tipo,
    'conceito');
  assert.strictEqual(
    contrato.classificarContrato('Jarves, corrige esse código: const x = [1,2,3]; console.log(x.lenght)', ctxObra).tipo,
    'codigo');
  // Continuacao ambigua herda o contexto (Happy!).
  const cont = contrato.classificarContrato(
    'E ainda tem coisas sobre conspirações da alta sociedade né?', ctxObra);
  assert.strictEqual(cont.tipo, 'factual');
  assert.strictEqual(cont.continuacao, true);
  assert.strictEqual(contrato.classificarContrato('e o elenco?', ctxObra).continuacao, true);
  // Janela sozinha nao sequestra mensagem nova curta.
  const oi = contrato.classificarContrato('Jarvis manda um oi pro @Dan', { janela: [{ texto: 'oi gente' }] });
  assert.notStrictEqual(oi.tipo, 'factual');
});

test('contrato: tipos dos casos reais', () => {
  assert.strictEqual(contrato.classificarContrato('Jarves, explica detalhado fotossíntese').tipo, 'conceito');
  assert.strictEqual(contrato.classificarContrato('Jarves, explica detalhado fotossíntese').orcamento.maxTokens, 1200);
  assert.strictEqual(contrato.classificarContrato('Jarvis como está o real frente ao dólar?').modulo, 'financeiro');
  assert.strictEqual(contrato.classificarContrato('Jarves, quem foi Marie Curie?').tipo, 'factual');
  assert.strictEqual(contrato.classificarContrato('Jarves, quem foi Marie Curie?').exigeFonte, true);
  assert.strictEqual(contrato.classificarContrato('Jarves, explica o que é uma promise em JavaScript').exigeFonte, false);
  assert.strictEqual(contrato.classificarContrato('Jarves, resolve x² − 5x + 6 = 0 mostrando a conta').tipo, 'matematica');
  assert.strictEqual(contrato.classificarContrato('Jarves, quanto é a integral de x² de 0 a 3?').matematicaDeterministica, true);
  assert.strictEqual(contrato.classificarContrato('Jarves, oi').tipo, 'generico');
  assert.strictEqual(contrato.classificarContrato('Jarves, o que você acha disso?').orcamento.maxTokens, 550);
});

test('matematica deterministica: formatos e seguranca', () => {
  assert.strictEqual(contrato.extrairContaPura('17 vezes 24').resultado, 408);
  assert.strictEqual(contrato.extrairContaPura('quanto é 20% de 150').resultado, 30);
  assert.strictEqual(contrato.extrairContaPura('(3 + 4) * 5').resultado, 35);
  assert.strictEqual(contrato.extrairContaPura('10 / 4').resultado, 2.5);
  assert.strictEqual(contrato.extrairContaPura('10 / 0'), null);
  assert.strictEqual(contrato.extrairContaPura('quanto tá o dólar'), null);
  assert.strictEqual(contrato.avaliarExpressao('2^10'), 1024);
});

test('segmentos protegidos: cerca sem linguagem, interior intacto', () => {
  const programacao = require('../linguagens/programacao');
  const { ajustarFormatacao } = require('../linguagens/formatacao');
  const { ajustarEmojis } = require('../linguagens/emoji');
  const texto = 'Segue a função:\n\n```js\nfunction soma(a, b) {\n  return a + b; // ✨ fica\n}\n```\n\nA função soma **dois** valores.';
  const saida = ajustarEmojis(ajustarFormatacao(programacao.posAjuste(texto)),
    'programacao', 'faz uma função em JavaScript');
  assert.match(saida, /^💻 /);
  assert.match(saida, /```\nfunction soma\(a, b\) \{\n  return a \+ b; \/\/ ✨ fica\n\}\n```/);
  assert.doesNotMatch(saida, /```js/);
  assert.match(saida, /\*dois\*/);
  assert.match(saida.trim(), /⚙️$/);
  // LaTeX inline protegido da conversao; fora, converte.
  const { converterLatexParaWhatsapp } = require('../linguagens/latex');
  assert.strictEqual(
    converterLatexParaWhatsapp('A fração \\frac{1}{2} e o código `\\frac{x}{y}` ficam.'),
    'A fração (1)/(2) e o código `\\frac{x}{y}` ficam.');
  // Porta factual nao corta dentro de codigo.
  const pistas = require('../core/pistas');
  const porta = pistas.portaSaidaFactual(
    'O elenco tem Christopher Meloni.\n\n```\nconst ano = 2023; // Zachary Levi\n```',
    { base: 'Christopher Meloni no elenco.', pergunta: 'elenco?' });
  assert.match(porta.texto, /Zachary Levi/);
  assert.strictEqual(porta.cortou, false);
});

test('completude: truncamento detectado, mescla e apara sem cortar bloco', () => {
  assert.strictEqual(contrato.validarCompletude('Segue:\n\n```js\nfunction soma(a,b){\n if').completa, false);
  assert.strictEqual(contrato.validarCompletude('Texto completo aqui.', { finishReason: 'length' }).motivo, 'teto-tokens');
  assert.strictEqual(contrato.validarCompletude('O array deve estar entre').completa, false);
  assert.strictEqual(contrato.validarCompletude('A função verifica se `a` e `b` são do tipo `number').completa, false);
  assert.strictEqual(contrato.validarCompletude('Pronto, função completa.').completa, true);
  const mesclado = contrato.mesclarContinuacao(
    'Segue:\n\n```\nfunction soma(a, b) {\n  if (typeof a !== \'number\') {',
    'throw new TypeError(\'numero\');\n  }\n  return a + b;\n}\n```\n\nPronto.');
  assert.strictEqual(contrato.validarCompletude(mesclado).completa, true, mesclado);
  const aparado = contrato.apararIncompleto(
    'Primeira frase completa e boa aqui. Segunda frase cortada no meio da explicacao entre');
  assert.strictEqual(aparado, 'Primeira frase completa e boa aqui.');
});

test('dividirTexto: nunca corta dentro de bloco nem de frase', () => {
  const codigo = 'function soma(a, b) {\n  return a + b;\n}';
  const texto = 'Intro curta aqui. '.repeat(10) + '\n\n```\n' + codigo + '\n```\n\n' +
    'Frase final completa aqui. '.repeat(10);
  const partes = dividirTexto(texto, 300);
  for (const parte of partes) {
    assert.ok(parte.length <= 300, 'parte dentro do limite: ' + parte.length);
    const cercas = (parte.match(/```/g) || []).length;
    assert.strictEqual(cercas % 2, 0, 'cerca sempre fechada na parte');
  }
  assert.ok(partes.some((p) => p.includes(codigo)), 'bloco inteiro numa parte so');
});

test('e2e contrato: dolar->conta, soma truncada completa, promise sem busca, leve sem memoria', async () => {
  function stub(caminho, exports) {
    const resolvido = require.resolve(caminho);
    require.cache[resolvido] = { id: resolvido, filename: resolvido, loaded: true, exports };
  }
  const prompts = [];
  const orcamentos = [];
  let chamadasBusca = 0;
  let leiturasJanela = 0;
  const classificacoesFinanceiro = [];
  stub('../core/llm', {
    responder: async () => 'Resposta normal.',
    responderMeta: async (prompt, citada, opcoes) => {
      prompts.push(prompt);
      orcamentos.push(opcoes && opcoes.maxTokens);
      if (prompt.includes('Continue EXATAMENTE')) {
        return { texto: 'throw new TypeError(\'numero\');\n  }\n  return a + b;\n}\n```\n\nA função soma os dois valores.', finishReason: 'stop' };
      }
      if (prompt.includes('função em JavaScript que soma')) {
        return { texto: 'Segue a função:\n\n```js\nfunction soma(a, b) {\n  if (typeof a !== \'number\') {', finishReason: 'length' };
      }
      if (prompt.includes('promise')) {
        return { texto: 'Promise é um objeto que representa um valor futuro: pendente, resolvida ou rejeitada. Exemplo:\n\n```\nconst p = Promise.resolve(42);\n```', finishReason: 'stop' };
      }
      if (prompt.includes('fotossíntese')) {
        return { texto: 'A fotossíntese converte luz, água e gás carbônico em glicose e oxigênio nas plantas, sustentando quase toda a vida na Terra. '.repeat(14) + '\n\nResumo.', finishReason: 'stop' };
      }
      return { texto: 'Resposta leve normal, sem fato novo.', finishReason: 'stop' };
    }
  });
  (function (s) { stub('../servicos/busca-midia', s); stub('../assuntos/busca-factual', s); })({
    extrairLink: () => '',
    buscarFatos: async () => { chamadasBusca++; return { trechos: [] }; }
  });
  stub('../assuntos/financeiro', {
    classificar: (texto) => {
      classificacoesFinanceiro.push(texto);
      if (/dolar|dólar/i.test(texto)) {
        return { financeiro: true, escopoCompraVenda: false, ativos: [{ simbolo: 'USD' }], querContexto: false, querAnalise: false };
      }
      return { financeiro: false, escopoCompraVenda: false, ativos: [] };
    },
    detectarTickerComTypo: () => null,
    FRASE_ESCOPO: 'fogem do escopo 😆',
    consultar: async () => ({ resultados: [{ simbolo: 'USD' }], falhas: [], agora: new Date() }),
    formatarResposta: () => '💰 dólar: compra R$ 5,65, variação do dia +0,06%. 📈',
    montarEvidencia: () => ''
  });
  stub('../memoria/curta', {
    buscarJanela: () => { leiturasJanela++; return [{ remetente: 'x', nome: 'Alguém', texto: 'MARCA_JANELA conversa antiga' }]; },
    buscar: () => [{ quem: 'bot', texto: 'MARCA_CURTA troca antiga' }],
    adicionarTroca: () => ({ ok: true }),
    limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
  });
  stub('../memoria/fatos', {
    buscarDisputaAtiva: () => null,
    buscarFatos: () => [{ texto: 'MARCA_FATO fato aprovado' }],
    salvarFato: () => ({ ok: false }),
    limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
  });
  stub('../memoria/temas', {
    buscarResumo: () => 'MARCA_TEMA resumo de tema',
    buscarTemas: () => ({}),
    registrarFatoAprovado: () => ({ ok: true }),
    sincronizarComFatos: () => ({ ok: true }),
    limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
  });
  delete require.cache[require.resolve('../core/orquestrador')];
  const { orquestrar } = require('../core/orquestrador');
  const { lerMensagem, definirInicio } = require('../whatsapp/leitor');
  definirInicio(Date.now() - 60000);
  let seq = 0;
  async function enviar(texto, extras = {}) {
    const enviadas = [];
    const sock = {
      user: { id: '5511999990099@s.whatsapp.net', lid: '999999999999999@lid' },
      signalRepository: { lidMapping: { getPNForLID: async () => null } },
      groupMetadata: async () => ({ participants: [] }),
      sendPresenceUpdate: async () => {},
      sendMessage: async (destino, conteudo) => { enviadas.push({ destino, conteudo }); return {}; }
    };
    const msg = {
      key: {
        remoteJid: extras.grupo ? 'grupo-contrato@g.us' : '5511999990011@s.whatsapp.net',
        id: 'c' + (++seq),
        participant: '666666666666666@lid',
        participantAlt: '5511999990011@s.whatsapp.net'
      },
      pushName: 'Quem Chamou',
      messageTimestamp: Math.floor(Date.now() / 1000),
      message: extras.citado
        ? { extendedTextMessage: { text: texto, contextInfo: { quotedMessage: { conversation: extras.citado }, participant: '999999999999999@lid', stanzaId: 'cit1' } } }
        : { conversation: texto }
    };
    const dados = lerMensagem(sock, msg, { paraJanela: true });
    if (dados && !dados.soReagir) await orquestrar(sock, dados, msg);
    return enviadas.map((e) => e.conteudo.text || '').filter(Boolean);
  }

  // Dolar -> conta: conta deterministica, financeiro nem classifica a conta.
  const eDolar = await enviar('Jarvis como está o real frente ao dólar?');
  assert.ok(eDolar.some((t) => t.includes('R$ 5,65')), eDolar.join(' | '));
  const antesConta = classificacoesFinanceiro.length;
  const eConta = await enviar('Quanto é 17 × 24');
  assert.deepStrictEqual(eConta, ['🧮 17 × 24 = 408']);
  assert.ok(!classificacoesFinanceiro.slice(antesConta).some((t) => /17/.test(t)),
    'financeiro nao classificou a conta: ' + classificacoesFinanceiro.slice(antesConta).join(' | '));

  // Funcao soma truncada no teto: continua e entrega bloco completo.
  const eSoma = await enviar('Jarves, faz uma função em JavaScript que soma dois números');
  assert.strictEqual(eSoma.length, 1, eSoma.join(' | '));
  assert.match(eSoma[0], /```\nfunction soma\(a, b\) \{/);
  assert.match(eSoma[0], /return a \+ b;\n\}\n```/);
  assert.doesNotMatch(eSoma[0], /```js/);
  assert.ok(orcamentos.includes(900), 'codigo com teto 900: ' + orcamentos.join(','));

  // Promise: conceito estavel, sem busca, sem recusa.
  const buscaAntes = chamadasBusca;
  const ePromise = await enviar('Jarves, explica o que é uma promise em JavaScript');
  assert.ok(ePromise.some((t) => /valor futuro/.test(t)), ePromise.join(' | '));
  assert.strictEqual(chamadasBusca, buscaAntes, 'conceito nao pesquisa');

  // Fotossintese detalhado: conceito detalhado, emoji nas pontas.
  const eFoto = await enviar('Jarves, explica detalhado fotossíntese', { grupo: true });
  assert.strictEqual(eFoto.length, 1, eFoto.join(' | '));
  assert.match(eFoto[0], /^\p{Extended_Pictographic}/u);
  assert.match(eFoto[0].trim(), /\p{Extended_Pictographic}(?:\uFE0F)?$/u);
  assert.strictEqual(chamadasBusca, buscaAntes, 'fotossintese conceito nao pesquisa');

  // Leve: janela lida em RAM, mas prompt sem memoria despejada.
  const janelaAntes = leiturasJanela;
  const promptsAntes = prompts.length;
  const eLeve = await enviar('Jarves, o que você acha disso?', { citado: 'CITADA_ATUAL do teste' });
  assert.ok(eLeve.length >= 1);
  assert.ok(leiturasJanela > janelaAntes, 'janela das 10 continua lida em RAM');
  const promptLeve = prompts.slice(promptsAntes).join('\n');
  assert.doesNotMatch(promptLeve, /MARCA_JANELA|MARCA_CURTA|MARCA_FATO|MARCA_TEMA/,
    'prompt leve sem memoria despejada');
  assert.match(promptLeve, /CITADA_ATUAL/, 'citada atual entra');
  assert.ok(orcamentos.slice(promptsAntes).includes(550), 'leve com teto 550');

  // Grupo sem chamar: silencio total.
  const eGrupo = await enviar('Aqui.', { grupo: true });
  assert.deepStrictEqual(eGrupo, []);
});

test('latex casos reais: integral/Einstein sem fonte, literal sem inventar expoente', () => {
  const integral = contrato.classificarContrato('Jarves, quanto é a integral de x² de 0 a 3?');
  assert.strictEqual(integral.tipo, 'matematica');
  assert.strictEqual(integral.exigeFonte, false);
  assert.match(contrato.respostaMatematica(integral.conta), /dá 9/);
  assert.match(contrato.respostaMatematica(
    contrato.classificarContrato('integral de x^2 de 0 a 3').conta), /dá 9/);
  const einstein = contrato.classificarContrato('Jarves, explica a fórmula de Einstein');
  assert.strictEqual(einstein.tipo, 'conceito');
  assert.strictEqual(einstein.exigeFonte, false);
  assert.match(einstein.respostaPronta, /E = mc²/);
  // Literal: x - 5x + 6 e linear, nao inventa x².
  const literal = contrato.classificarContrato('"resolve x - 5x + 6 = 0"');
  assert.match(contrato.respostaMatematica(literal.conta), /-4x \+ 6 = 0 → x = 1,5/);
  assert.match(contrato.respostaMatematica(
    contrato.classificarContrato('resolve x² − 5x + 6 = 0 mostrando a conta').conta),
    /x = 2 ou x = 3/);
  assert.match(contrato.respostaMatematica(
    contrato.classificarContrato('simplifica (a-b)/(a-b)').conta), /: 1 \(/);
  assert.match(contrato.respostaMatematica(
    contrato.classificarContrato('simplifica (a² − b²)/(a − b)').conta), /a \+ b/);
});

test('memoria/meta-conversa: fonte interna, sem busca nem recusa de fonte', () => {
  for (const t of [
    '@BOTeFé consegue lembrar da conversa de ontem?',
    'Jarves, lembra do que eu falei ontem?',
    'Jarves, o que a gente falou ontem?',
    'Jarves, do que a gente conversou antes?',
    'Jarves, qual foi o assunto da conversa de ontem?'
  ]) {
    const c = contrato.classificarContrato(t);
    assert.strictEqual(c.tipo, 'memoria', t);
    assert.strictEqual(c.exigeFonte, false, t);
    assert.strictEqual(c.orcamento.maxTokens, 550, t);
  }
  assert.match(contrato.instrucaoContrato(contrato.classificarContrato('lembra da conversa de ontem?')),
    /24h \(ate 10 trocas\)/);
  assert.match(contrato.RESPOSTA_MEMORIA_VAZIA, /últimas 24h \(até 10 trocas\)/);
  assert.doesNotMatch(contrato.RESPOSTA_MEMORIA_VAZIA, /confirmei isso na fonte/);
  // Memoria explicita vence assunto ativo/financeiro.
  assert.strictEqual(contrato.classificarContrato('lembra da conversa de ontem?',
    { assuntoAtivo: { assunto: 'dolar' } }).tipo, 'memoria');
});

test('meta-conversa: citada dele + comentario curto e leve, citada sozinha nao factualiza', () => {
  const citadaDele = { respondeuBot: true, textoCitado: 'Não confirmei isso na fonte agora, então não vou inventar. 🙄' };
  for (const t of ['Olha respondeu sem textao', 'boa essa', 'mandou bem', 'kkkk']) {
    const c = contrato.classificarContrato(t, citadaDele);
    assert.strictEqual(c.tipo, 'leve', t);
    assert.strictEqual(c.motivo, 'meta-conversa', t);
    assert.strictEqual(c.exigeFonte, false, t);
  }
  // Citada de terceiro + comentario curto: leve incerto, nao factual.
  const terceiro = contrato.classificarContrato('comentario qualquer aqui',
    { textoCitado: 'mensagem de outra pessoa sobre qualquer tema' });
  assert.notStrictEqual(terceiro.tipo, 'factual');
  // Regressoes: continuacao Happy! e factual explicito seguem fonte.
  const ctxObra = { assuntoAtivo: { assunto: 'Happy!' }, respondeuBot: true, textoCitado: 'sinopse' };
  assert.strictEqual(contrato.classificarContrato('e o elenco?', ctxObra).tipo, 'factual');
  assert.strictEqual(contrato.classificarContrato(
    'E ainda tem coisas sobre conspirações da alta sociedade né?', ctxObra).tipo, 'factual');
  assert.strictEqual(contrato.classificarContrato('quem foi Marie Curie?', citadaDele).exigeFonte, true);
});

test('precisao variedades: carta x parametrizacao x transicao (print 21:19)', () => {
  const latex = require('../linguagens/latex');
  const instrucao = contrato.instrucaoContrato(
    contrato.classificarContrato('explica variedades, cartas e funcao suave entre toro e esfera'));
  assert.match(instrucao, /carta e o par \(aberto, mapa\)/);
  assert.match(instrucao, /transicao e entre cartas da MESMA variedade/);
  assert.match(instrucao, /abertos de espacos diferentes nao se sobrepoem/);
  assert.match(instrucao, /nao chame vetor de unitario/);
  // Composicao sai legivel, sem "circ" cru do print.
  assert.strictEqual(
    latex.converterLatexParaWhatsapp(String.raw`$S^{-1} \circ F \circ T$`),
    'S⁻¹ ∘ F ∘ T');
});

test('raciocinio geral: scaffold enxuto so em conceito/matematica/codigo/factual', () => {
  for (const tipo of ['conceito', 'matematica', 'codigo', 'factual']) {
    const instrucao = contrato.instrucaoContrato({ tipo });
    assert.match(instrucao, /Raciocinio invisivel \(nao narre\)/, tipo);
    assert.match(instrucao, /definicao de cada termo/, tipo);
    assert.match(instrucao, /caso simples ou limite/, tipo);
    assert.match(instrucao, /separe definicao, exemplo e conclusao/, tipo);
    assert.match(instrucao, /incerto, admita/, tipo);
  }
  for (const tipo of ['leve', 'generico', 'memoria', 'continuacao']) {
    assert.ok(!contrato.instrucaoContrato({ tipo }).includes('Raciocinio invisivel'), tipo);
  }
});

test('contrato: hipotese conceitual raciocina sem busca nem recusa de fonte (print Everett/escalas)', () => {
  const everett = contrato.classificarContrato(
    'Jarvis para solucionar a teoria do everett poderíamos usar uma explicação que isso só funciona em certas escalas?');
  assert.strictEqual(everett.tipo, 'conceito');
  assert.strictEqual(everett.hipotese, true);
  assert.strictEqual(everett.exigeFonte, false);
  assert.strictEqual(everett.fonteOficial, null, 'hipotese nao consulta pasta/busca');
  assert.match(contrato.instrucaoContrato(everett), /hipotese\/interpretacao ainda nao comprovada/);
  assert.match(contrato.instrucaoContrato(everett), /nao recuse por falta de fonte/);
  for (const pergunta of [
    'Jarvis, e se a gravidade só funcionasse em certas escalas?',
    'Jarvis, supondo que o tempo seja discreto, o que aconteceria com a causalidade?',
    'Jarvis, faz sentido dizer que a consciência emerge do cérebro?'
  ]) {
    const k = contrato.classificarContrato(pergunta);
    assert.strictEqual(k.tipo, 'conceito', pergunta);
    assert.strictEqual(k.hipotese, true, pergunta);
  }
  // Fato atual/especifico continua factual com fonte, mesmo com "poderia".
  assert.strictEqual(contrato.classificarContrato('Jarvis, quem foi Hugh Everett?').tipo, 'factual');
  assert.strictEqual(contrato.classificarContrato('Jarvis, poderia pesquisar a notícia de hoje sobre física?').tipo, 'factual');
  assert.strictEqual(contrato.classificarContrato('Jarvis, é verdade que a teoria do Everett foi comprovada?').tipo, 'factual');
  assert.strictEqual(contrato.classificarContrato('Jarvis, qual é o preço do dólar hoje?').exigeFonte, true);
});
