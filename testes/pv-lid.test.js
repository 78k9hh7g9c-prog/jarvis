// PV pra qualquer pessoa do grupo: LID resolvido manda PV real e so
// confirma depois; LID nao resolvido/falha avisa no grupo e pede pra
// chamar no PV, sem colar continuacao nem confirmar falso. Numeros
// ficticios, mocks sem rede.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DONA_NUMERO = '5511999990002'; // ficticio
process.env.DONA_NOME = 'Luares';
process.env.JARVES_MEMORIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-pv-lid-'));

const pessoas = require('../whatsapp/pessoas');
const pvMod = require('../core/conversa/pv');

const LID = '222222222222222@lid';
const PN = '5511999990007@s.whatsapp.net';
const GRUPO = 'grupo@g.us';

function dadosLid() {
  return {
    ehGrupo: true, chatId: GRUPO, remetente: LID, remetenteAlt: '',
    participant: LID, participantAlt: '',
    pessoas: pessoas.montarPessoas([{ jids: [LID], nome: 'Pessoa Teste' }])
  };
}

test('resolverJidPV: lidMapping resolve LID -> telefone', async () => {
  const sock = {
    signalRepository: { lidMapping: { getPNForLID: async (lid) => (lid === LID ? PN : null) } },
    groupMetadata: async () => ({ participants: [] })
  };
  assert.strictEqual(await pessoas.resolverJidPV(sock, dadosLid()), PN);
});

test('resolverJidPV: participantes do grupo resolvem LID -> telefone', async () => {
  const lid2 = '777777777777778@lid'; // distinto: cache do teste anterior
  const dados = dadosLid();
  dados.remetente = lid2;
  dados.participant = lid2;
  dados.pessoas = pessoas.montarPessoas([{ jids: [lid2], nome: 'Pessoa Dois' }]);
  const sock = {
    signalRepository: { lidMapping: { getPNForLID: async () => null } },
    groupMetadata: async () => ({
      participants: [{ id: lid2, lid: lid2, phoneNumber: '5511999990008' }]
    })
  };
  assert.strictEqual(
    await pessoas.resolverJidPV(sock, dados),
    '5511999990008@s.whatsapp.net'
  );
});

test('resolverJidPV: LID nao resolvido devolve vazio, nunca o LID cru', async () => {
  const sock = {
    signalRepository: { lidMapping: { getPNForLID: async () => null } },
    groupMetadata: async () => ({ participants: [{ id: LID, lid: LID }] })
  };
  // Cache de identidade pode ter aprendido nos testes acima: usa LID novo.
  const dados = dadosLid();
  dados.remetente = '333333333333333@lid';
  dados.participant = dados.remetente;
  dados.pessoas = pessoas.montarPessoas([{ jids: [dados.remetente], nome: 'Outra Pessoa' }]);
  sock.groupMetadata = async () => ({
    participants: [{ id: dados.remetente, lid: dados.remetente }]
  });
  assert.strictEqual(await pessoas.resolverJidPV(sock, dados), '');
});

test('pedido "manda no meu PV" e detectado', () => {
  assert.strictEqual(pvMod.pedidoDiretoPV('Jarves, manda no meu PV'), true);
  assert.strictEqual(pvMod.pedidoDiretoPV('manda no meu privado'), true);
  assert.strictEqual(pvMod.pedidoDiretoPV('fala do pv da loja'), false);
});

// --- Ponta a ponta: leitor -> orquestrador, sock falso ---
test('ponta a ponta: meu PV resolvido confirma; nao resolvido avisa sem colar', async () => {
  function stub(caminho, exports) {
    const resolvido = require.resolve(caminho);
    require.cache[resolvido] = { id: resolvido, filename: resolvido, loaded: true, exports };
  }
  stub('../core/llm', { responder: async () => 'Resposta normal do LLM.' });
  (function (s) { stub('../servicos/busca-midia', s); stub('../assuntos/busca-factual', s); })({ extrairLink: () => '', buscarFatos: async () => ({ trechos: [] }) });
  const memoriaStub = {
    buscarJanela: () => [], buscar: () => [], adicionarTroca: () => ({ ok: true }),
    limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true }),
    buscarDisputaAtiva: () => null, buscarFatos: () => [],
    salvarFato: () => ({ ok: false }), buscarResumo: () => '', buscarTemas: () => ({}),
    registrarFatoAprovado: () => ({ ok: true }), sincronizarComFatos: () => ({ ok: true })
  };
  stub('../memoria/curta', memoriaStub);
  stub('../memoria/fatos', memoriaStub);
  stub('../memoria/temas', memoriaStub);
  delete require.cache[require.resolve('../core/orquestrador')];
  const { orquestrar } = require('../core/orquestrador');
  const { lerMensagem, definirInicio } = require('../whatsapp/leitor');
  definirInicio(Date.now() - 60000);

  async function enviar(texto, id, { lid, pnResolvido = null, falhaPV = false }) {
    const enviadas = [];
    const sock = {
      user: { id: '5511999990099@s.whatsapp.net', lid: '999999999999999@lid' },
      signalRepository: {
        lidMapping: { getPNForLID: async (l) => (l === lid ? pnResolvido : null) }
      },
      groupMetadata: async () => ({ participants: [{ id: lid, lid }] }),
      sendMessage: async (destino, conteudo) => {
        if (falhaPV && destino !== GRUPO && conteudo.text) throw new Error('PV bloqueado');
        enviadas.push({ destino, conteudo });
        return {};
      }
    };
    const msg = {
      key: { remoteJid: GRUPO, id, participant: lid, participantAlt: '' },
      pushName: 'Pessoa Teste',
      messageTimestamp: Math.floor(Date.now() / 1000),
      message: { extendedTextMessage: { text: texto, contextInfo: { mentionedJid: [] } } }
    };
    const dados = lerMensagem(sock, msg, { paraJanela: true });
    await orquestrar(sock, dados, msg);
    return enviadas;
  }
  const textosGrupo = (e) => e.filter((x) => x.destino === GRUPO).map((x) => x.conteudo.text || '');
  const textosPV = (e) => e.filter((x) => x.destino !== GRUPO && x.conteudo.text);

  // Resolvido via lidMapping: PV real primeiro, confirmacao depois.
  const e1 = await enviar('Jarves, manda no meu PV', 'l1',
    { lid: '444444444444444@lid', pnResolvido: PN });
  assert.strictEqual(textosPV(e1).length, 1);
  assert.strictEqual(textosPV(e1)[0].destino, PN);
  assert.match(textosPV(e1)[0].conteudo.text, /^Continuando daqui: 😅😊/);
  assert.ok(textosGrupo(e1).includes('Te chamei no PV. 🙄'), textosGrupo(e1).join('|'));

  // Nao resolvido: nenhum PV, nenhuma confirmacao, nenhuma continuacao
  // colada no grupo; aviso pedindo pra chamar no PV.
  const e2 = await enviar('Jarves, manda no meu PV', 'l2',
    { lid: '555555555555555@lid', pnResolvido: null });
  assert.strictEqual(textosPV(e2).length, 0);
  assert.ok(!textosGrupo(e2).some((t) => t.includes('Te chamei')), textosGrupo(e2).join('|'));
  assert.ok(!textosGrupo(e2).some((t) => t.includes('Continuando daqui')), textosGrupo(e2).join('|'));
  assert.ok(textosGrupo(e2).some((t) => t.startsWith('Não consegui te chamar no PV. Me chama lá no PV')),
    textosGrupo(e2).join('|'));

  // Resolvido mas envio falha: mesmo aviso, sem confirmacao falsa.
  const e3 = await enviar('Jarves, manda no meu PV', 'l3',
    { lid: '666666666666666@lid', pnResolvido: PN, falhaPV: true });
  assert.strictEqual(textosPV(e3).length, 0);
  assert.ok(!textosGrupo(e3).some((t) => t.includes('Te chamei')), textosGrupo(e3).join('|'));
  assert.ok(textosGrupo(e3).some((t) => t.startsWith('Não consegui te chamar no PV')),
    textosGrupo(e3).join('|'));
});
