// Item 5 das duplicacoes: predicados de identidade/chamada unicos.
// Identidade mora em core/regras/identidade.js (ehIdentidadePropria,
// variantes nomeadas por opcao); nome do bot mora em core/texto.js
// (temNomeBot/semVocativo/semNomeBot/semVocativoInicial), com
// whatsapp/chamada.js reexportando temNome/semVocativo.
// Cuidado absoluto da Lu: a porta do grupo NAO afrouxa — matriz de
// caracterizacao (antes/depois identica) provada aqui nos casos
// criticos: sem chamar e silencio total.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const chamada = require('../whatsapp/chamada');
const leitor = require('../whatsapp/leitor');
const pistas = require('../core/pistas');
const contrato = require('../core/contrato');
const identidade = require('../core/regras/identidade');
const textoUtil = require('../core/texto');
const boasVindas = require('../core/conversa/boas-vindas');

test('predicados unicos: mesma funcao reexportada, sem copia local', () => {
  assert.strictEqual(chamada.temNome, textoUtil.temNomeBot);
  assert.strictEqual(chamada.semVocativo, textoUtil.semVocativo);
  assert.strictEqual(pistas.semVocativo, textoUtil.semVocativo);
  assert.strictEqual(leitor.chamouJarv, textoUtil.temNomePrefixo);
  assert.strictEqual(leitor.palavraComecaComJarv, textoUtil.palavraComecaComJarv);
  // Estrutura: regex do nome so em core/texto.js; regex de
  // identidade propria so em core/regras/identidade.js.
  const raiz = path.join(__dirname, '..');
  const pastas = ['core', 'whatsapp', 'servicos', 'assuntos', 'linguagens', 'memoria', 'config'];
  const arquivos = [];
  const andar = (dir) => {
    for (const nome of fs.readdirSync(dir)) {
      const caminho = path.join(dir, nome);
      if (fs.statSync(caminho).isDirectory()) andar(caminho);
      else if (nome.endsWith('.js')) arquivos.push(caminho);
    }
  };
  pastas.forEach((p) => andar(path.join(raiz, p)));
  for (const arquivo of arquivos) {
    const rel = path.relative(raiz, arquivo);
    const fonte = fs.readFileSync(arquivo, 'utf8');
    if (rel !== 'core/texto.js') {
      assert.ok(!/jarv\\w|jarv\[a-z\]/.test(fonte), rel + ' copia regex do nome');
    }
    if (rel !== 'core/regras/identidade.js') {
      assert.ok(!/quem e voce\|quem e vc/.test(fonte), rel + ' copia regex de identidade');
    }
  }
});

test('grupo sem chamar: silencio total, sem reacao (porta nao afrouxa)', () => {
  const silencio = [
    [{ texto: 'oi pessoal' }, 'sem-nome'],
    [{ texto: 'Aqui.', encaminhada: true }, 'encaminhada-sem-chamada'],
    [{ texto: 'sim' }, 'sem-nome'],
    [{ texto: '2' }, 'sem-nome'],
    [{ texto: 'Falou tudo 👏', textoCitado: 'Melhor foi a reação do Jarves' }, 'nome-so-no-citado'],
    [{ texto: 'entendi', respondeuBot: true, textoCitado: 'explicacao dele' }, 'citou-bot-sem-pedido'],
    [{ texto: 'Jarves, nao e pra voce' }, 'nao-e-pra-ele'],
    [{ texto: 'ninguem te chamou jarves' }, 'nao-e-pra-ele'],
    [{ texto: 'Luares, oi' }, 'sem-nome'],
    [{ texto: 'bem-vindo, @pessoa!' }, 'sem-nome'],
    [{ texto: 'jarv123 oi' }, 'sem-nome'], // digito colado nao e nome
    [{ texto: 'xjarves oi' }, 'sem-nome'],
  ];
  for (const [entrada, motivo] of silencio) {
    const c = chamada.classificarChamada({ ehGrupo: true, ...entrada });
    assert.strictEqual(c.chamado, false, JSON.stringify(entrada));
    assert.strictEqual(c.reagir, false, JSON.stringify(entrada));
    assert.strictEqual(c.motivo, motivo, JSON.stringify(entrada));
  }
});

test('terceira pessoa clara: so reage, sem texto', () => {
  for (const texto of ['o Jarvis mentiu ontem', 'Melhor foi a reação do Jarves:', 'pergunta pro Jarvis']) {
    const c = chamada.classificarChamada({ ehGrupo: true, texto });
    assert.strictEqual(c.nivel, 'terceira-pessoa', texto);
    assert.strictEqual(c.chamado, false, texto);
    assert.strictEqual(c.reagir, true, texto);
  }
});

test('chamado de verdade continua chamando', () => {
  const chamados = [
    { texto: 'Jarves, quanto e 2+2?' },
    { texto: 'Jarves quanto e 2+2' },
    { texto: 'quanto e 2+2, Jarves?' },
    { texto: 'Jarvis da bem vinda a @pessoa' },
    { texto: 'Jarves recebe @pessoa com bem-vinda' },
    { texto: 'da bem-vinda a @pessoa, jarv' },
    { texto: 'Jarves, sim' },
    { texto: 'Jarves' },
    { texto: 'oi', mencaoReal: true },
    { texto: 'e o elenco?', respondeuBot: true, textoCitado: 'sinopse dele' },
    { texto: 'voce mentiu', respondeuBot: true, textoCitado: 'afirmacao dele' },
    { texto: 'qualquer coisa', ehGrupo: false },
  ];
  for (const entrada of chamados) {
    const c = chamada.classificarChamada({ ehGrupo: true, ...entrada });
    assert.strictEqual(c.chamado, true, JSON.stringify(entrada));
  }
  assert.strictEqual(boasVindas.ehPedidoBoasVindas('Jarvis da bem vinda a @pessoa',
    { ehGrupo: true, mencionados: [], idsBot: [] }), true);
  assert.strictEqual(boasVindas.ehPedidoBoasVindas('bem-vindo, @pessoa!',
    { ehGrupo: true, mencionados: [], idsBot: [] }), false);
});

test('identidade: variantes nomeadas preservam pista e contrato', () => {
  // "por tras disso" era so da pista; "voce mentiu" so do contrato.
  assert.strictEqual(pistas.classificarPista('o que tem por tras disso?').motivo, 'identidade-propria');
  assert.strictEqual(contrato.classificarContrato('voce mentiu').motivo, 'identidade-propria');
  assert.strictEqual(contrato.classificarContrato('quem e voce?').motivo, 'identidade-propria');
  assert.strictEqual(pistas.classificarPista('quem e voce?').motivo, 'identidade-propria');
  // Conversa comum e fato nao viram identidade.
  assert.notStrictEqual(contrato.classificarContrato('quem foi Marie Curie?').motivo, 'identidade-propria');
  assert.strictEqual(identidade.ehIdentidadePropria('quem e voce'), true);
  assert.strictEqual(identidade.ehIdentidadePropria('voce mentiu'), false);
  assert.strictEqual(identidade.ehIdentidadePropria('voce mentiu', { acusacao: true }), true);
  assert.strictEqual(identidade.ehIdentidadePropria('por tras disso'), false);
  assert.strictEqual(identidade.ehIdentidadePropria('por tras disso', { porTrasDisso: true }), true);
});

test('semVocativo/semNomeBot: remocao identica a de antes', () => {
  assert.strictEqual(textoUtil.semVocativo('Jarves, baixa a musica'), 'baixa a musica');
  assert.strictEqual(textoUtil.semVocativo('baixa isso, jarv'), 'baixa isso');
  assert.strictEqual(textoUtil.semVocativo('sim'), 'sim');
  assert.strictEqual(textoUtil.semNomeBot('jarves sim jarvis', ''), ' sim ');
  assert.strictEqual(textoUtil.semVocativoInicial('Jarves, manda X'), 'manda X');
  assert.strictEqual(textoUtil.semVocativoInicial('manda X, jarves'), 'manda X, jarves');
  assert.strictEqual(leitor.chamouJarv('jarv123 oi'), true); // prefixo do leitor, preservado
  assert.strictEqual(textoUtil.temNomeBot('jarv123 oi'), false); // nome da chamada, sem digito
});
