// Testes encaminhada sem chamar ele: silencio total em grupo, so
// janela das 10. Excecoes: vocativo jarv*, @ real ao bot e citar
// fala dele com pedido. PV normal. Numeros ficticios.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DONA_NUMERO = '5511999990002'; // ficticio
process.env.DONA_NOME = 'Luares';
process.env.JARVES_MEMORIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-encaminhada-'));

const { classificarChamada } = require('../whatsapp/chamada');
const { lerMensagem, definirInicio, ehEncaminhada } = require('../whatsapp/leitor');
definirInicio(Date.now() - 60000);

const GRUPO = 'grupo@g.us';
const PV = '5511999990001@s.whatsapp.net';
const BOT = '5511999990099@s.whatsapp.net';
const PESSOA = '5511999990001@s.whatsapp.net';

function sockFalso() {
  return { user: { id: BOT, lid: '999999999999999@lid' } };
}

let seq = 0;
function msg(conteudo, extras = {}) {
  seq++;
  return {
    key: {
      remoteJid: extras.pv ? PV : GRUPO,
      id: 'enc-' + seq,
      participant: extras.pv ? undefined : PESSOA
    },
    pushName: 'Pessoa Ficticia',
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: conteudo
  };
}

function ctxEnc(extras = {}) {
  return { isForwarded: true, forwardingScore: 1, mentionedJid: [], ...extras };
}

test('classificacao: encaminhada sem chamada cala, excecoes chamam', () => {
  const cala = [
    { texto: 'Aqui.' },
    { texto: 'o Jarvis mentiu ontem' }, // terceira pessoa: nem reacao
    { texto: 'Jarvis ontem foi engracado' }, // ambiguo nao erra falando
    { texto: 'alguem viu isso?' },
    { texto: '' }
  ];
  for (const entrada of cala) {
    const r = classificarChamada({ ...entrada, ehGrupo: true, encaminhada: true });
    assert.strictEqual(r.nivel, 'encaminhada-sem-chamada', entrada.texto);
    assert.strictEqual(r.chamado, false, entrada.texto);
    assert.strictEqual(r.reagir, false, entrada.texto);
  }
  // Excecoes.
  assert.strictEqual(
    classificarChamada({ texto: 'Jarves, sinopse dessa serie', ehGrupo: true, encaminhada: true }).nivel,
    'chamado'
  );
  assert.strictEqual(
    classificarChamada({ texto: 'olha isso', ehGrupo: true, encaminhada: true, mencaoReal: true }).nivel,
    'chamado'
  );
  assert.strictEqual(
    classificarChamada({ texto: 'fala mais', ehGrupo: true, encaminhada: true, respondeuBot: true }).nivel,
    'chamado'
  );
  // Citar fala dele sem pedido nao chama.
  assert.strictEqual(
    classificarChamada({ texto: 'Aqui.', ehGrupo: true, encaminhada: true, respondeuBot: true }).nivel,
    'encaminhada-sem-chamada'
  );
  // PV encaminhada: normal.
  assert.strictEqual(
    classificarChamada({ texto: 'Aqui.', ehGrupo: false, encaminhada: true }).nivel,
    'chamado'
  );
  // Sem encaminhada, a raiz e a mesma: terceira pessoa reage, nome
  // solto sem vocativo cala.
  assert.strictEqual(
    classificarChamada({ texto: 'o Jarvis mentiu ontem', ehGrupo: true }).nivel,
    'terceira-pessoa'
  );
  assert.strictEqual(
    classificarChamada({ texto: 'Jarvis ontem foi engracado', ehGrupo: true }).nivel,
    'sem-chamada'
  );
});

test('deteccao: isForwarded/forwardingScore em todos os tipos', () => {
  assert.strictEqual(ehEncaminhada({ extendedTextMessage: { text: 'oi', contextInfo: ctxEnc() } }), true);
  assert.strictEqual(ehEncaminhada({ imageMessage: { caption: 'oi', contextInfo: { forwardingScore: 3 } } }), true);
  assert.strictEqual(ehEncaminhada({ videoMessage: { caption: 'Aqui.', contextInfo: ctxEnc() } }), true);
  assert.strictEqual(ehEncaminhada({ audioMessage: { seconds: 10, contextInfo: ctxEnc() } }), true);
  assert.strictEqual(ehEncaminhada({ documentMessage: { contextInfo: ctxEnc() } }), true);
  assert.strictEqual(ehEncaminhada({ stickerMessage: { contextInfo: ctxEnc() } }), true);
  assert.strictEqual(
    ehEncaminhada({ ephemeralMessage: { message: { videoMessage: { contextInfo: ctxEnc() } } } }),
    true
  );
  assert.strictEqual(ehEncaminhada({ conversation: 'oi' }), false);
  assert.strictEqual(
    ehEncaminhada({ extendedTextMessage: { text: 'oi', contextInfo: { forwardingScore: 0 } } }),
    false
  );
  // Citada encaminhada nao torna a atual encaminhada.
  assert.strictEqual(
    ehEncaminhada({
      extendedTextMessage: {
        text: 'Jarves, olha',
        contextInfo: { quotedMessage: { videoMessage: { contextInfo: ctxEnc() } } }
      }
    }),
    false
  );
});

test('leitor: video encaminhado "Aqui." so janela, sem chamada nem reacao', () => {
  const dados = lerMensagem(sockFalso(), msg({
    videoMessage: { caption: 'Aqui.', contextInfo: ctxEnc() }
  }), { paraJanela: true });
  assert.ok(dados, 'volta para a janela das 10');
  assert.strictEqual(dados.encaminhada, true);
  assert.strictEqual(dados.foiChamado, false);
  assert.strictEqual(dados.soReagir, false);
  assert.strictEqual(dados.nivelChamada, 'encaminhada-sem-chamada');
  assert.strictEqual(dados.temVideo, true);
});

test('leitor: texto/foto/audio/documento/figurinha encaminhados calam', () => {
  const casos = [
    { extendedTextMessage: { text: 'vejam isso', contextInfo: ctxEnc() } },
    { imageMessage: { caption: 'olha o poster', contextInfo: ctxEnc() } },
    { audioMessage: { seconds: 120, ptt: false, contextInfo: ctxEnc() } },
    { documentMessage: { caption: 'arquivo', contextInfo: ctxEnc() } },
    { stickerMessage: { contextInfo: ctxEnc() } }
  ];
  for (const conteudo of casos) {
    const dados = lerMensagem(sockFalso(), msg(conteudo), { paraJanela: true });
    assert.ok(dados, 'janela recebe');
    assert.strictEqual(dados.encaminhada, true);
    assert.strictEqual(dados.foiChamado, false);
    assert.strictEqual(dados.soReagir, false);
  }
  // Sem paraJanela, encaminhada sem chamada nem volta.
  const semJanela = lerMensagem(sockFalso(), msg({
    videoMessage: { caption: 'Aqui.', contextInfo: ctxEnc() }
  }));
  assert.strictEqual(semJanela, null);
});

test('leitor: excecoes chamam e PV segue normal', () => {
  const vocativo = lerMensagem(sockFalso(), msg({
    videoMessage: { caption: 'Jarves, sinopse dessa serie', contextInfo: ctxEnc() }
  }), { paraJanela: true });
  assert.strictEqual(vocativo.foiChamado, true);

  const mencao = lerMensagem(sockFalso(), msg({
    imageMessage: {
      caption: 'olha isso',
      contextInfo: ctxEnc({ mentionedJid: [BOT] })
    }
  }), { paraJanela: true });
  assert.strictEqual(mencao.foiChamado, true);

  const citouBotPedido = lerMensagem(sockFalso(), msg({
    extendedTextMessage: {
      text: 'fala mais',
      contextInfo: ctxEnc({
        participant: BOT,
        stanzaId: 'citada-1',
        quotedMessage: { conversation: 'resposta anterior do bot' }
      })
    }
  }), { paraJanela: true });
  assert.strictEqual(citouBotPedido.foiChamado, true);

  const pv = lerMensagem(sockFalso(), msg({
    videoMessage: { caption: 'Aqui.', contextInfo: ctxEnc() }
  }, { pv: true }), { paraJanela: true });
  assert.strictEqual(pv.ehGrupo, false);
  assert.strictEqual(pv.foiChamado, true);
});

test('leitor: fail-open e fallback de digitos nao ressuscitam encaminhada', () => {
  const falha = lerMensagem(sockFalso(), msg({
    videoMessage: { caption: 'Aqui.', contextInfo: ctxEnc() }
  }), {
    paraJanela: true,
    classificadorChamada: () => { throw new Error('bug forcado'); }
  });
  assert.strictEqual(falha.foiChamado, false);
  assert.strictEqual(falha.soReagir, false);

  // Digitos do numero dele na legenda (fallback antigo) nao chamam.
  const digitos = lerMensagem(sockFalso(), msg({
    videoMessage: { caption: 'liga 5511 depois', contextInfo: ctxEnc() }
  }), { paraJanela: true });
  assert.strictEqual(digitos.foiChamado, false);
});
