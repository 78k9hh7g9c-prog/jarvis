// Log 19:04: [formula] envio falhou ENOENT open
// '/app/.hyze/tmp/image...-enc' — Baileys grava temporario em
// os.tmpdir() ao montar QUALQUER midia e a hospedagem aponta o
// TMPDIR pra pasta que nao existe. garantirPastaTemporaria so era
// chamada no audio; imagem da formula/gerada, download e documento
// estouravam. Ponto unico: whatsapp/responder.js enviarMidia.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { enviarMidia } = require('../whatsapp/responder');
const { converterLatexParaWhatsapp } = require('../linguagens/latex');

test('enviarMidia cria a pasta temporaria antes de enviar (ENOENT 19:04)', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-midia-'));
  const tmpInexistente = path.join(base, 'nao', 'existe', 'tmp');
  const tmpOriginal = process.env.TMPDIR;
  process.env.TMPDIR = tmpInexistente;
  try {
    let pastaExistiaNoEnvio = false;
    const sock = {
      sendMessage: async () => {
        pastaExistiaNoEnvio = fs.existsSync(tmpInexistente);
        return {};
      }
    };
    await enviarMidia(sock, 'chat', { image: Buffer.from('png'), mimetype: 'image/png' });
    assert.strictEqual(pastaExistiaNoEnvio, true,
      'pasta temporaria criada antes do sendMessage de midia');
  } finally {
    if (tmpOriginal === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = tmpOriginal;
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('nenhum envio de midia fora do ponto unico enviarMidia', () => {
  const raiz = path.join(__dirname, '..');
  const arquivos = [];
  const andar = (dir) => {
    for (const nome of fs.readdirSync(dir)) {
      if (nome === 'node_modules' || nome === 'testes') continue;
      const caminho = path.join(dir, nome);
      if (fs.statSync(caminho).isDirectory()) andar(caminho);
      else if (nome.endsWith('.js')) arquivos.push(caminho);
    }
  };
  andar(raiz);
  const midia = /\{\s*(image|video|audio|document|sticker)\s*:/;
  for (const arquivo of arquivos) {
    const rel = path.relative(raiz, arquivo);
    if (rel === path.join('whatsapp', 'responder.js')) continue;
    const fonte = fs.readFileSync(arquivo, 'utf8');
    // sendMessage direto com payload de midia (ou conteudo montado
    // como midia no mesmo arquivo) tem que passar por enviarMidia.
    for (const trecho of fonte.split('sock.sendMessage').slice(1)) {
      assert.ok(!midia.test(trecho.slice(0, 200)),
        rel + ': sendMessage de midia fora do ponto unico');
    }
    if (/conteudo = \{ (audio|image|video|document):/.test(fonte)) {
      assert.match(fonte, /enviarMidia\(sock/,
        rel + ': monta midia mas nao envia pelo ponto unico');
    }
  }
  // Os fluxos de midia conhecidos usam o ponto unico.
  for (const rel of ['core/fluxos/conversa.js', 'core/fluxos/imagem.js',
    'core/fluxos/envio.js', 'core/fluxos/leitura.js']) {
    assert.match(fs.readFileSync(path.join(raiz, rel), 'utf8'),
      /enviarMidia\(sock/, rel + ' sem enviarMidia');
  }
});

test('print 19:04: formula inline sem $ nao cola na palavra', () => {
  const limpo = converterLatexParaWhatsapp(
    'Passo a passo\n\n' +
    'Derivax³: (regra do poder).\n\n' +
    'Deriva2x: (coeficiente constante).\n\n' +
    'Resultado: a derivada dex³+2x é3x²+2.');
  assert.match(limpo, /Deriva x³:/);
  assert.match(limpo, /Deriva 2x:/);
  assert.match(limpo, /derivada de x³\+2x é 3x²\+2/);
  // Coeficiente e codigo protegido nao quebram.
  assert.match(converterLatexParaWhatsapp('tipo axⁿ+bx'), /tipo axⁿ\+bx/);
  assert.match(converterLatexParaWhatsapp('```\nDerivax³\n```'),
    /```\nDerivax³\n```/);
});
