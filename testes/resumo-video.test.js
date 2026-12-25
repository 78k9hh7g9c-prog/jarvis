// Resumo de video: gatilhos, link (baixa so pra ouvir, apaga bruto),
// video citado, sem fala (titulo+capa honesto) e limites.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const resumoVideo = require('../servicos/resumo-video');
const { criarFluxoResumoVideo } = require('../core/fluxos/resumo-video');

test('gatilhos: resume/do que se trata; baixa nao vira resumo', () => {
  assert.ok(resumoVideo.analisarPedidoResumoVideo('Jarves, resume esse video', {}));
  assert.ok(resumoVideo.analisarPedidoResumoVideo('do que se trata esse video?', {}));
  assert.ok(resumoVideo.analisarPedidoResumoVideo('resume isso', { temVideo: true }));
  assert.ok(resumoVideo.analisarPedidoResumoVideo('resume esse link https://youtu.be/abc', { temLinkVideo: true }));
  assert.strictEqual(resumoVideo.analisarPedidoResumoVideo('baixa esse video', { temVideo: true }), null);
  assert.strictEqual(resumoVideo.analisarPedidoResumoVideo('resume esse pdf', {}), null);
  assert.strictEqual(resumoVideo.analisarPedidoResumoVideo('que video legal', { temVideo: true }), null);
});

function montarFluxo(opcoes = {}) {
  const enviados = [];
  const prompts = [];
  const fluxo = criarFluxoResumoVideo({
    downloads: opcoes.downloads,
    letraMod: { transcreverAudio: opcoes.transcrever || (async () => ({ texto: 'A pessoa explica como plantar tomate em vaso, regando todo dia de manha e colhendo em noventa dias.' })) },
    llm: { responder: async (prompt) => { prompts.push(prompt); return 'Resumo fiel do video.'; } },
    responder: async (sock, dados, texto) => { enviados.push(texto); },
    enviarTextoEmPartes: async (sock, dados, texto) => { enviados.push(texto); },
    salvarTrocaCurta: () => {},
    baixarBufferDocumento: opcoes.baixarBuffer || (async () => Buffer.from('video-fake')),
    fotoServico: { descreverImagemBuffer: async () => 'Um gato de oculos na praia, texto: FERIAS' },
    errosMod: null
  });
  return { fluxo, enviados, prompts };
}

function ctx(dados, message) {
  return {
    sock: {}, dados: { chatId: 'x', ehGrupo: false, texto: '', textoCitado: '', ...dados },
    msgOriginal: { key: {}, message }, concluirAmpulheta: async () => {}
  };
}

test('link youtube: baixa so pra ouvir, resume pela transcricao, apaga pasta', async () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-video-teste-'));
  const caminho = path.join(pasta, 'item-1.mp4');
  fs.writeFileSync(caminho, Buffer.from('mp4-fake'));
  let apagou = '';
  const { fluxo, enviados, prompts } = montarFluxo({
    downloads: {
      processarDownload: async (texto) => {
        assert.ok(texto.startsWith('baixa video https://www.youtube.com/watch?v=abc'), texto);
        return { titulo: 'Tomate em vaso', pasta, arquivos: [{ tipo: 'video', caminho }] };
      },
      apagarPasta: (p) => { apagou = p; fs.rmSync(p, { recursive: true, force: true }); }
    }
  });
  const tratou = await fluxo.tratarResumoVideo(ctx(
    { texto: 'Jarves, resume esse video https://www.youtube.com/watch?v=abc' },
    { extendedTextMessage: { text: 'resume' } }));
  assert.strictEqual(tratou, true);
  assert.ok(enviados[0].includes('Tomate em vaso'), enviados[0]);
  assert.ok(prompts[0].includes('plantar tomate'), 'base e a transcricao');
  assert.strictEqual(apagou, pasta);
  assert.ok(!fs.existsSync(pasta), 'bruto apagado');
});

test('video citado sem fala: titulo+capa, dizendo que nao tem fala', async () => {
  const { fluxo, enviados, prompts } = montarFluxo({
    transcrever: async () => { throw new Error('transcricao vazia'); }
  });
  const tratou = await fluxo.tratarResumoVideo(ctx(
    { texto: 'Jarves, do que se trata esse video?', temVideoCitada: true },
    {
      extendedTextMessage: {
        text: 'do que se trata',
        contextInfo: {
          quotedMessage: {
            videoMessage: {
              seconds: 30, caption: 'Ferias do gato',
              jpegThumbnail: Buffer.from('jpg-fake')
            }
          }
        }
      }
    }));
  assert.strictEqual(tratou, true);
  assert.ok(prompts[0].includes('nao tem fala detectada'), prompts[0]);
  assert.ok(prompts[0].includes('gato de oculos'), 'capa entra na base');
  assert.ok(enviados[0].includes('Resumo fiel'));
});

test('video longo demais: aviso honesto sem baixar', async () => {
  let baixou = false;
  const { fluxo, enviados } = montarFluxo({
    baixarBuffer: async () => { baixou = true; return Buffer.from('x'); }
  });
  await fluxo.tratarResumoVideo(ctx(
    { texto: 'resume esse video', temVideo: true },
    { videoMessage: { seconds: 20 * 60, caption: 'resume esse video' } }));
  assert.strictEqual(baixou, false);
  assert.ok(enviados[0].includes('15 min'), enviados[0]);
});

test('sem alvo: pede o video/link, sem inventar', async () => {
  const { fluxo, enviados } = montarFluxo({});
  const tratou = await fluxo.tratarResumoVideo(ctx(
    { texto: 'Jarves, resume esse video' },
    { extendedTextMessage: { text: 'resume esse video' } }));
  assert.strictEqual(tratou, true);
  assert.ok(enviados[0].includes('Manda o video'), enviados[0]);
});
