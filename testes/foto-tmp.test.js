// Pasta temporaria da foto: hospedagem aponta TMPDIR pra pasta que nao
// existe; baixarFoto cria recursivo antes de gravar. Falha de foto marca
// fatal pro [FIM] fechar como erro. Tudo mockado, sem rede.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.JARVES_MEMORIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-foto-tmp-'));

const foto = require('../servicos/foto');
const logChamada = require('../core/log-chamada');

test('baixarFoto cria a pasta tmp inexistente e nome nao tem numero', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-base-'));
  const tmpInexistente = path.join(base, 'nao', 'existe', 'tmp');
  const tmpOriginal = process.env.TMPDIR;
  process.env.TMPDIR = tmpInexistente;
  try {
    assert.strictEqual(fs.existsSync(tmpInexistente), false);
    const sock = { downloadMediaMessage: async () => Buffer.from([0xff, 0xd8, 0xff, 0xd9]) };
    const caminho = await foto.baixarFoto(sock, {});
    assert.strictEqual(fs.existsSync(caminho), true);
    assert.ok(caminho.startsWith(tmpInexistente), caminho);
    assert.doesNotMatch(path.basename(caminho), /\d{9,}/);
    foto.apagarArquivo(caminho);
    assert.strictEqual(fs.existsSync(caminho), false);
  } finally {
    if (tmpOriginal === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = tmpOriginal;
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('falha ao processar foto marca fatal pro FIM erro', async () => {
  const contexto = { tipo: 'letra', numero: 'sem numero', motivoFatal: '' };
  const sock = { downloadMediaMessage: async () => { throw new Error('ENOENT simulado'); } };
  const resposta = await logChamada.comContextoChamada(contexto,
    () => foto.processarFoto(sock, {}, 'manda a letra dessa musica'));
  assert.match(resposta, /Não consegui ler a foto/);
  assert.ok(contexto.motivoFatal, 'motivoFatal deveria estar marcado');
  assert.match(logChamada.formatarFim('letra', 'erro', 400, contexto.motivoFatal),
    /^\[FIM\] letra \| erro: /);
});
