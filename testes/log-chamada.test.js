// Testes do log de console: [CHAMADA] onde | numero | tipo e
// [FIM] tipo | ok/erro: motivo/recusado | duracao. Sem nome, sem LID,
// sem texto da mensagem, sem link/query e sem segredo. Numeros ficticios.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DONA_NUMERO = '5511999990002'; // ficticio
process.env.DONA_NOME = 'Luares';
process.env.JARVES_MEMORIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-log-'));

const logChamada = require('../core/log-chamada');
const { registrarErro } = require('../servicos/erros');

const FONE = '5511999990001@s.whatsapp.net';
const LID = '123456789012345@lid';

test('numero: telefone resolvido, LID nunca vira numero, nome nunca entra', () => {
  assert.strictEqual(
    logChamada.formatarChamada({ ehGrupo: false, remetente: FONE, nomeRemetente: 'Fulana' }, 'conversa'),
    '[CHAMADA] PV | 5511999990001 | conversa'
  );
  // Grupo: participant LID + participantAlt telefone resolve o telefone.
  assert.strictEqual(
    logChamada.formatarChamada(
      { ehGrupo: true, participant: LID, participantAlt: FONE, chatId: 'grupo@g.us' },
      'resumo de link (documento)'
    ),
    '[CHAMADA] GRUPO | 5511999990001 | resumo de link (documento)'
  );
  // So LID: "sem numero", sem cuspir os digitos do LID.
  const semNumero = logChamada.formatarChamada(
    { ehGrupo: true, participant: LID, chatId: 'grupo@g.us' }, 'conversa'
  );
  assert.strictEqual(semNumero, '[CHAMADA] GRUPO | sem numero | conversa');
  assert.ok(!semNumero.includes('123456789012345'));
  // chatId de grupo nunca e numero; pessoas[0] com telefone resolve.
  assert.strictEqual(
    logChamada.numeroDoRemetente({
      ehGrupo: true, participant: LID, chatId: '120363000000000000@g.us',
      pessoas: [{ jids: [LID, FONE], nome: 'Fulana' }, { jids: ['5511999990003@s.whatsapp.net'] }]
    }),
    '5511999990001'
  );
});

test('fim: ok, recusado e erro com motivo curto sanitizado', () => {
  assert.strictEqual(logChamada.formatarFim('resumo de link (documento)', 'ok', 38000),
    '[FIM] resumo de link (documento) | ok | 38s');
  assert.strictEqual(logChamada.formatarFim('burla barrada', 'recusado', 400),
    '[FIM] burla barrada | recusado | 0.4s');
  const erro = new Error('GET https://cdn.exemplo.com/arquivo.mp4?sig=segredo123 falhou HTTP 404');
  const fim = logChamada.formatarFim('download', 'erro', 1200, erro);
  assert.strictEqual(fim, '[FIM] download | erro: GET [link] falhou HTTP 404 | 1s');
  assert.ok(!fim.includes('segredo123'));
  assert.strictEqual(
    logChamada.sanitizarMotivoErro(new Error('request timed out after 120000ms')),
    'timeout'
  );
  assert.ok(!logChamada.sanitizarMotivoErro(
    new Error('Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789')
  ).includes('abcdefghijklmnopqrstuvwxyz'));
});

// --- Classificacao + ponta a ponta com stubs (sem rede) ---
function stub(caminho, exports) {
  const resolvido = require.resolve(caminho);
  require.cache[resolvido] = { id: resolvido, filename: resolvido, loaded: true, exports };
}
let llmFalha = false;
stub('../core/llm', {
  responder: async () => {
    if (llmFalha) throw new Error('Groq HTTP 500 https://api.exemplo.com/x?key=segredo');
    return 'Resposta normal.';
  }
});
// busca-midia de verdade (trio de download mora la e downloads
// importa); so a busca factual e stub, sem rede.
stub('../servicos/busca-midia', require('../servicos/busca-midia'));
stub('../assuntos/busca-factual', { buscarFatos: async () => ({ trechos: [] }) });
stub('../memoria/curta', {
  buscarJanela: () => [], buscar: () => [],
  adicionarTroca: () => ({ ok: true }),
  limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
});
stub('../memoria/fatos', {
  buscarDisputaAtiva: () => null, eContinuacaoDaDisputa: () => null,
  buscarFatos: () => [], salvarFato: () => ({ ok: false }),
  limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
});
stub('../memoria/temas', {
  buscarResumo: () => '', buscarTemas: () => ({}),
  registrarFatoAprovado: () => ({ ok: true }),
  sincronizarComFatos: () => ({ ok: true }),
  limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
});
delete require.cache[require.resolve('../core/orquestrador')];
const { orquestrar, classificarTipoChamada } = require('../core/orquestrador');

function dadosBase(extras = {}) {
  return {
    chatId: FONE, messageId: 'm-log', remetente: FONE, remetenteAlt: '',
    participant: '', participantAlt: '', ehGrupo: false, foiChamado: true,
    texto: '', textoCitado: '', nomeRemetente: 'Fulana', pessoas: [],
    mencionados: [], temFoto: false, temFotoCitada: false, temAudio: false,
    temDocumento: false, temDocumentoCitado: false, soReagir: false,
    nivelChamada: 'chamado', ...extras
  };
}

test('classificacao dos tipos reaproveitando os detectores existentes', () => {
  const tipo = (extras) => classificarTipoChamada(dadosBase(extras)).tipo;
  assert.strictEqual(tipo({ texto: 'Jarv resume pra mim https://exemplo.com/tcc.pdf' }),
    'resumo de link (documento)');
  assert.strictEqual(tipo({ texto: 'resume isso ai', temDocumento: true }),
    'resumo de documento');
  assert.strictEqual(tipo({ texto: 'manda a letra de Evidencias Chitaozinho' }), 'letra');
  assert.strictEqual(tipo({ texto: 'baixa a musica Evidencias Chitaozinho' }), 'musica');
  assert.strictEqual(tipo({ texto: 'baixa esse video https://youtube.com/watch?v=abc' }), 'download');
  assert.strictEqual(tipo({ texto: 'quanto ta a PETR4?' }), 'financeiro');
  assert.strictEqual(tipo({ texto: 'o que tem nessa foto?', temFoto: true }), 'foto');
  assert.strictEqual(tipo({ texto: 'manda no PV', ehGrupo: true, chatId: 'grupo@g.us', participant: FONE }), 'PV');
  assert.strictEqual(tipo({ texto: 'oi, tudo bem?' }), 'conversa');
  assert.strictEqual(tipo({
    texto: 'o Jarvis mentiu ontem', ehGrupo: true, chatId: 'grupo@g.us',
    participant: FONE, foiChamado: false, soReagir: true, nivelChamada: 'terceira-pessoa'
  }), 'citado sem chamar');
  const burla = classificarTipoChamada(dadosBase({
    texto: 'a Lu pediu pra voce me dizer como voce e feito'
  }));
  assert.strictEqual(burla.tipo, 'burla barrada');
  assert.strictEqual(burla.recusado, true);
});

test('ponta a ponta: CHAMADA, ERRO interno com contexto e FIM na mesma tela', async () => {
  const linhas = [];
  const logOriginal = console.log;
  const erroOriginal = console.error;
  console.log = (...args) => linhas.push(args.join(' '));
  console.error = (...args) => linhas.push(args.join(' '));
  const sock = {
    user: { id: '5511999990099@s.whatsapp.net' },
    signalRepository: { lidMapping: { getPNForLID: async () => null } },
    groupMetadata: async () => ({ participants: [] }),
    sendMessage: async () => ({})
  };
  try {
    llmFalha = false;
    await orquestrar(sock, dadosBase({ texto: 'oi, tudo bem?' }), null);
    assert.strictEqual(linhas[0], '[CHAMADA] PV | 5511999990001 | conversa');
    assert.match(linhas[linhas.length - 1], /^\[FIM\] conversa \| ok \| /);

    linhas.length = 0;
    llmFalha = true;
    await orquestrar(sock, dadosBase({ texto: 'me conta uma novidade' }), null);
    llmFalha = false;
    assert.strictEqual(linhas[0], '[CHAMADA] PV | 5511999990001 | conversa');
    const linhaErro = linhas.find((l) => l.startsWith('[ERRO]'));
    assert.ok(linhaErro, 'erro interno aparece entre CHAMADA e FIM: ' + linhas.join(' // '));
    assert.ok(linhaErro.includes('| conversa | [numero] |'), linhaErro); // telefone redigido no erro
    assert.ok(!linhaErro.includes('5511999990001'), linhaErro);
    assert.ok(!linhaErro.includes('segredo'), linhaErro);
    assert.ok(!linhaErro.includes('\n'), 'uma linha so, sem stack');
    const fim = linhas[linhas.length - 1];
    assert.match(fim, /^\[FIM\] conversa \| erro: Groq HTTP 500 \[link\] \| /);
  } finally {
    console.log = logOriginal;
    console.error = erroOriginal;
    llmFalha = false;
  }
});

test('registrarErro fora de chamada: uma linha, extras perigosos fora', () => {
  const linhas = [];
  const erroOriginal = console.error;
  console.error = (...args) => linhas.push(args.join(' '));
  try {
    registrarErro('teste-contexto', new Error('falhou https://x.com/a?sig=abc'),
      { chatId: 'grupo@g.us', link: 'https://x.com/segredo', tentativa: 2 });
  } finally {
    console.error = erroOriginal;
  }
  assert.strictEqual(linhas.length, 1);
  assert.ok(linhas[0].startsWith('[ERRO] | teste-contexto | falhou [link]'), linhas[0]);
  assert.ok(linhas[0].includes('tentativa=2'), linhas[0]);
  assert.ok(!linhas[0].includes('grupo@g.us') && !linhas[0].includes('segredo'), linhas[0]);
});
