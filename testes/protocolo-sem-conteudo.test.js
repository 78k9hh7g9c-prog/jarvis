// Fixar/reagir/editar/apagar e stub de sistema nao sao conversa:
// sem conteudo legivel, silencio total no PV e no grupo (nem janela).
const test = require('node:test');
const assert = require('node:assert');
const { lerMensagem, definirInicio } = require('../whatsapp/leitor');

definirInicio(0);
const sock = { user: { id: '5500000000000@s.whatsapp.net', lid: '111111111111111@lid' } };
const PV = '5511999999999@s.whatsapp.net';
const GRUPO = '120363000000000000@g.us';

function msg(chatId, message, extra = {}) {
  return {
    key: { remoteJid: chatId, fromMe: false, id: 'X1', ...(chatId.endsWith('@g.us') ? { participant: PV } : {}) },
    pushName: 'Luares',
    messageTimestamp: Math.floor(Date.now() / 1000),
    message,
    ...extra
  };
}

const PROTOCOLOS = {
  'pin (fixar)': { pinInChatMessage: { key: { id: 'A' }, type: 1, senderTimestampMs: 1 } },
  'pin via protocolMessage': { protocolMessage: { type: 26, key: { id: 'A' } } },
  'reacao': { reactionMessage: { key: { id: 'A' }, text: '❤️' } },
  'revoke (apagar)': { protocolMessage: { type: 0, key: { id: 'A' } } },
  'edit (editar)': { protocolMessage: { type: 14, key: { id: 'A' }, editedMessage: { conversation: 'oi' } } },
  'vazio': {},
  'desconhecido sem conteudo': { senderKeyDistributionMessage: { groupId: 'g' } }
};

for (const [nome, message] of Object.entries(PROTOCOLOS)) {
  test(`protocolo ${nome}: PV silencio total`, () => {
    assert.strictEqual(lerMensagem(sock, msg(PV, message)), null);
    assert.strictEqual(lerMensagem(sock, msg(PV, message), { paraJanela: true }), null);
  });
  test(`protocolo ${nome}: grupo silencio total`, () => {
    assert.strictEqual(lerMensagem(sock, msg(GRUPO, message)), null);
    assert.strictEqual(lerMensagem(sock, msg(GRUPO, message), { paraJanela: true }), null);
  });
}

test('stub de sistema sem conteudo: silencio PV e grupo', () => {
  const stub = { messageStubType: 27, messageStubParameters: [] };
  assert.strictEqual(lerMensagem(sock, msg(PV, undefined, stub)), null);
  assert.strictEqual(lerMensagem(sock, msg(GRUPO, undefined, stub), { paraJanela: true }), null);
});

test('conteudo de verdade continua entrando', () => {
  assert.ok(lerMensagem(sock, msg(PV, { conversation: 'oi' })));
  assert.ok(lerMensagem(sock, msg(PV, { imageMessage: { mimetype: 'image/jpeg' } })));
  assert.ok(lerMensagem(sock, msg(PV, { audioMessage: { mimetype: 'audio/ogg', seconds: 3, ptt: true } })));
  assert.ok(lerMensagem(sock, msg(PV, { stickerMessage: {} })));
  // editada de verdade com texto novo dentro de wrapper conhecido segue
  assert.ok(lerMensagem(sock, msg(PV, { ephemeralMessage: { message: { conversation: 'oi' } } })));
});
