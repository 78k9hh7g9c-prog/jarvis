// Testes do item 6 (rate limit, reaberto pela dona): teto por pessoa
// e global em janela deslizante, fila com limite, dona isenta,
// reacao leve em balde separado e aviso com cooldown. Relogio falso
// injetado; nenhum teste espera tempo real nem chama rede/LLM.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const {
  criarLimitador,
  criarFila,
  chavePessoa,
  jaProcessou,
  LIMITES_RATE,
  MENSAGEM_RATE_LIMIT
} = require('../servicos/fila');

function limitadorTeste(extras = {}) {
  let agora = 0;
  const limitador = criarLimitador({
    agora: () => agora,
    janelaMs: 1000,
    pessoa: 3,
    global: 5,
    reacaoPessoa: 2,
    reacaoGlobal: 4,
    avisoCooldownMs: 1000,
    ...extras
  });
  return { limitador, avancar: (ms) => { agora += ms; } };
}

test('limites padrao: folgados para uso normal, curtos para flood', () => {
  assert.deepStrictEqual(LIMITES_RATE, {
    janelaMs: 60000,
    pessoa: 10,
    global: 50,
    reacaoPessoa: 20,
    reacaoGlobal: 100,
    avisoCooldownMs: 60000,
    filaPorChat: 6,
    filaGlobal: 30
  });
  assert.ok(MENSAGEM_RATE_LIMIT.length <= 100);
  assert.ok(MENSAGEM_RATE_LIMIT.includes('🙄'));
});

test('teto por pessoa: janela deslizante libera vaga a vaga', () => {
  const { limitador, avancar } = limitadorTeste();
  assert.strictEqual(limitador.tentar({ pessoa: 'a' }).permitido, true); // t=0
  avancar(100);
  assert.strictEqual(limitador.tentar({ pessoa: 'a' }).permitido, true); // t=100
  avancar(100);
  assert.strictEqual(limitador.tentar({ pessoa: 'a' }).permitido, true); // t=200
  const barrado = limitador.tentar({ pessoa: 'a' });
  assert.strictEqual(barrado.permitido, false);
  assert.strictEqual(barrado.motivo, 'pessoa');
  assert.ok(barrado.tentarEmMs > 0 && barrado.tentarEmMs <= 1000);
  // Outra pessoa nao e punida pelo excesso da primeira.
  assert.strictEqual(limitador.tentar({ pessoa: 'b' }).permitido, true);
  // Passada a janela da primeira chamada, abre exatamente uma vaga.
  avancar(801); // t=1001
  assert.strictEqual(limitador.tentar({ pessoa: 'a' }).permitido, true);
  assert.strictEqual(limitador.tentar({ pessoa: 'a' }).permitido, false);
});

test('tentativa barrada nao consome vaga nem empurra a liberacao', () => {
  const { limitador, avancar } = limitadorTeste({ pessoa: 1, global: 100 });
  assert.strictEqual(limitador.tentar({ pessoa: 'a' }).permitido, true);
  for (let i = 0; i < 50; i++) {
    avancar(10);
    assert.strictEqual(limitador.tentar({ pessoa: 'a' }).permitido, false);
  }
  avancar(501); // t=1001: a unica vaga aceita saiu da janela
  assert.strictEqual(limitador.tentar({ pessoa: 'a' }).permitido, true);
});

test('teto global: muita gente junta nao passa do gasto total', () => {
  const { limitador, avancar } = limitadorTeste({ pessoa: 100, global: 2 });
  assert.strictEqual(limitador.tentar({ pessoa: 'a' }).permitido, true);
  assert.strictEqual(limitador.tentar({ pessoa: 'b' }).permitido, true);
  const barrado = limitador.tentar({ pessoa: 'c' });
  assert.strictEqual(barrado.permitido, false);
  assert.strictEqual(barrado.motivo, 'global');
  avancar(1001);
  assert.strictEqual(limitador.tentar({ pessoa: 'c' }).permitido, true);
});

test('dona isenta: nao e barrada nem consome teto de ninguem', () => {
  const { limitador } = limitadorTeste({ pessoa: 1, global: 1, reacaoPessoa: 1, reacaoGlobal: 1 });
  assert.strictEqual(limitador.tentar({ pessoa: 'a' }).permitido, true); // enche pessoa+global
  assert.strictEqual(limitador.tentar({ pessoa: 'a' }).permitido, false);
  for (let i = 0; i < 20; i++) {
    assert.strictEqual(limitador.tentar({ pessoa: 'dona', ehDona: true }).permitido, true);
    assert.strictEqual(limitador.tentarReacao({ pessoa: 'dona', ehDona: true }).permitido, true);
  }
  // O uso da dona nao apertou o teto dos outros alem do que ja estava.
  assert.strictEqual(limitador.tentarReacao({ pessoa: 'a' }).permitido, true);
  assert.strictEqual(limitador.deveAvisar({ pessoa: 'dona', chatId: 'g', ehDona: true }), false);
});

test('reacao leve: balde separado, nao bloqueia nem e bloqueada pelo trabalho caro', () => {
  const { limitador } = limitadorTeste();
  // Esgota a reacao da pessoa...
  assert.strictEqual(limitador.tentarReacao({ pessoa: 'a' }).permitido, true);
  assert.strictEqual(limitador.tentarReacao({ pessoa: 'a' }).permitido, true);
  assert.strictEqual(limitador.tentarReacao({ pessoa: 'a' }).permitido, false);
  // ...e o trabalho caro dela continua liberado.
  assert.strictEqual(limitador.tentar({ pessoa: 'a' }).permitido, true);
  // Esgota o trabalho caro de outra pessoa...
  for (let i = 0; i < 3; i++) assert.strictEqual(limitador.tentar({ pessoa: 'b' }).permitido, true);
  assert.strictEqual(limitador.tentar({ pessoa: 'b' }).permitido, false);
  // ...e a reacao leve dela continua liberada.
  assert.strictEqual(limitador.tentarReacao({ pessoa: 'b' }).permitido, true);
});

test('aviso com cooldown por pessoa e por conversa: aviso nao vira spam', () => {
  const { limitador, avancar } = limitadorTeste();
  assert.strictEqual(limitador.deveAvisar({ pessoa: 'a', chatId: 'grupo1' }), true);
  assert.strictEqual(limitador.deveAvisar({ pessoa: 'a', chatId: 'grupo1' }), false);
  // Mesma pessoa em outra conversa: cooldown da pessoa segura.
  assert.strictEqual(limitador.deveAvisar({ pessoa: 'a', chatId: 'grupo2' }), false);
  // Outra pessoa no mesmo grupo: cooldown da conversa segura.
  assert.strictEqual(limitador.deveAvisar({ pessoa: 'b', chatId: 'grupo1' }), false);
  // Outra pessoa em outra conversa avisa normalmente.
  assert.strictEqual(limitador.deveAvisar({ pessoa: 'b', chatId: 'grupo2' }), true);
  avancar(1000);
  assert.strictEqual(limitador.deveAvisar({ pessoa: 'a', chatId: 'grupo1' }), true);
});

test('estornar devolve a vaga (fila cheia nao cobra duas vezes)', () => {
  const { limitador } = limitadorTeste({ pessoa: 1, global: 1 });
  const aceito = limitador.tentar({ pessoa: 'a' });
  assert.strictEqual(aceito.permitido, true);
  assert.strictEqual(limitador.tentar({ pessoa: 'b' }).permitido, false);
  limitador.estornar(aceito.registro);
  assert.strictEqual(limitador.tentar({ pessoa: 'b' }).permitido, true);
  limitador.estornar(null); // dona/isento: sem registro, sem erro
});

test('chavePessoa: LID com alternativo de telefone e a mesma pessoa', () => {
  const porTelefone = chavePessoa({ participant: '5511999990001@s.whatsapp.net' });
  const porLidComAlt = chavePessoa({
    participant: '123456789@lid',
    participantAlt: '5511999990001@s.whatsapp.net'
  });
  assert.strictEqual(porLidComAlt, porTelefone);
  assert.strictEqual(
    chavePessoa({ remetente: '987654321@lid' }),
    'lid:987654321'
  );
  // PV sem remetente identificado: cai para a conversa (limitada igual).
  assert.strictEqual(
    chavePessoa({ chatId: '5511999990001@s.whatsapp.net' }),
    porTelefone
  );
  assert.strictEqual(chavePessoa({ chatId: '120363@g.us' }), 'chat:120363@g.us');
  assert.strictEqual(chavePessoa({}), 'chat:sem-identidade');
});

function trava() {
  let liberar;
  const promessa = new Promise((resolve) => { liberar = resolve; });
  return { promessa, liberar };
}

test('fila com limite por conversa: cheia devolve null, outra conversa anda', async () => {
  const fila = criarFila({ limitePorChat: 2, limiteGlobal: 10 });
  const t1 = trava();
  const ordem = [];
  const p1 = fila.enfileirar('chat1', async () => { await t1.promessa; ordem.push(1); });
  const p2 = fila.enfileirar('chat1', async () => { ordem.push(2); });
  assert.ok(p1 && p2);
  assert.strictEqual(fila.pendentes('chat1'), 2);
  // Terceiro trabalho na mesma conversa nao entra (sem backlog infinito).
  assert.strictEqual(fila.enfileirar('chat1', async () => { ordem.push(3); }), null);
  // Conversa diferente segue em paralelo.
  const pOutra = fila.enfileirar('chat2', async () => { ordem.push(9); });
  assert.ok(pOutra);
  await pOutra;
  t1.liberar();
  await Promise.all([p1, p2]);
  assert.deepStrictEqual(ordem, [9, 1, 2]); // sequencial dentro da conversa
  assert.strictEqual(fila.pendentes(), 0);
  // Drenou: aceita de novo.
  assert.ok(fila.enfileirar('chat1', async () => {}));
});

test('fila com limite global e dona isenta da fila cheia', async () => {
  const fila = criarFila({ limitePorChat: 1, limiteGlobal: 2 });
  const t1 = trava();
  const t2 = trava();
  const p1 = fila.enfileirar('chat1', async () => { await t1.promessa; });
  const p2 = fila.enfileirar('chat2', async () => { await t2.promessa; });
  assert.ok(p1 && p2);
  // Global cheia: conversa nova tambem nao entra.
  assert.strictEqual(fila.enfileirar('chat3', async () => {}), null);
  // Dona entra mesmo com fila cheia (por conversa e global).
  const tDona = trava();
  const pDona = fila.enfileirar('chat1', async () => { await tDona.promessa; }, { isento: true });
  assert.ok(pDona);
  assert.strictEqual(fila.pendentes(), 3);
  t1.liberar();
  t2.liberar();
  tDona.liberar();
  await Promise.all([p1, p2, pDona]);
  assert.strictEqual(fila.pendentes(), 0);
});

test('erro em trabalho da fila nao trava os seguintes nem vaza pendente', async () => {
  const fila = criarFila({ limitePorChat: 2, limiteGlobal: 2 });
  const pErro = fila.enfileirar('chat1', async () => { throw new Error('falha simulada'); });
  const pOk = fila.enfileirar('chat1', async () => 'ok');
  assert.strictEqual(await pErro, null);
  assert.strictEqual(await pOk, 'ok');
  assert.strictEqual(fila.pendentes(), 0);
});

test('jaProcessou continua deduplicando', () => {
  const id = 'ratelimit-teste-' + Date.now();
  assert.strictEqual(jaProcessou(id), false);
  assert.strictEqual(jaProcessou(id), true);
  assert.strictEqual(jaProcessou(''), false);
});

test('index: rate limit so depois da porta do grupo e antes do orquestrador', () => {
  const fonte = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
  const portaGrupo = fonte.indexOf('if (dados.ehGrupo && !dados.foiChamado && !dados.soReagir && !possivelVoz) return;');
  const reacao = fonte.indexOf('verificarReacao({');
  const trabalho = fonte.indexOf('verificarRateLimit({');
  const fila = fonte.indexOf('enfileirar(dados.chatId');
  assert.ok(portaGrupo >= 0, 'porta do grupo presente');
  // Grupo sem chamar: retorna antes de qualquer consumo de orcamento.
  assert.ok(portaGrupo < reacao && portaGrupo < trabalho);
  // Reacao leve checada no caminho soReagir, trabalho caro depois dela
  // e sempre antes de enfileirar/orquestrar.
  assert.ok(reacao < trabalho && trabalho < fila);
  // Excesso: aviso curto com cooldown, nunca direto no orquestrador.
  assert.ok(fonte.includes('deveAvisarRateLimit({'));
  assert.ok(fonte.includes('MENSAGEM_RATE_LIMIT'));
  // Fila cheia estorna a vaga e dona entra isenta na fila.
  assert.ok(fonte.includes('estornarRateLimit(limite.registro)'));
  assert.ok(fonte.includes('{ isento: ehDona }'));
});
