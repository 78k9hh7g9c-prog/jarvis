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

test('resume/explica em audio: formato falado detectado sem virar download', () => {
  for (const texto of ['resume em audio', 'resume esse video em audio',
    'explica em audio', 'explica esse video por audio',
    'Jarves, resume em audio pra mim']) {
    const pedido = resumoVideo.analisarPedidoResumoVideo(texto, { temVideo: true });
    assert.ok(pedido, texto);
    assert.strictEqual(pedido.emAudio, true, texto);
  }
  assert.strictEqual(
    resumoVideo.analisarPedidoResumoVideo('resume esse video', { temVideo: true }).emAudio,
    false);
  assert.strictEqual(
    resumoVideo.analisarPedidoResumoVideo('baixa a musica em audio', { temVideo: true }),
    null);
});

function montarFluxo(opcoes = {}) {
  const enviados = [];
  const prompts = [];
  const pendentesDownload = new Map();
  const baixados = [];
  const falados = [];
  const fluxo = criarFluxoResumoVideo({
    downloads: opcoes.downloads,
    letraMod: { transcreverAudio: opcoes.transcrever || (async () => ({ texto: 'A pessoa explica como plantar tomate em vaso, regando todo dia de manha e colhendo em noventa dias.' })) },
    llm: { responder: async (prompt) => { prompts.push(prompt); return opcoes.respostaLlm || 'Resumo fiel do video.'; } },
    responder: async (sock, dados, texto) => { enviados.push(texto); },
    enviarTextoEmPartes: async (sock, dados, texto) => { enviados.push(texto); },
    salvarTrocaCurta: () => {},
    baixarBufferDocumento: opcoes.baixarBuffer || (async () => Buffer.from('video-fake')),
    fotoServico: { descreverImagemBuffer: async () => 'Um gato de oculos na praia, texto: FERIAS' },
    errosMod: null,
    definirPendente: (mapa, chave, valor) => mapa.set(chave, valor),
    apagarPendente: (mapa, chave) => mapa.delete(chave),
    pendentesDownload,
    enviarMidiasBaixadas: async (sock, dados, resDl) => { baixados.push(resDl); },
    falarTextoCurto: async (sock, dados, texto) => { falados.push(texto); return true; }
  });
  return { fluxo, enviados, prompts, pendentesDownload, baixados, falados };
}

function ctx(dados, message, extra = {}) {
  return {
    sock: {}, dados: { chatId: 'x', ehGrupo: false, texto: '', textoCitado: '', ...dados },
    msgOriginal: { key: {}, message }, concluirAmpulheta: async () => {},
    chave: 'x:eu', ...extra
  };
}

test('link youtube: baixa so pra ouvir, resume pela transcricao, apaga pasta', async () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-video-teste-'));
  const caminho = path.join(pasta, 'item-1.mp4');
  fs.writeFileSync(caminho, Buffer.from('mp4-fake'));
  let apagou = '';
  const { fluxo, enviados, prompts } = montarFluxo({
    downloads: {
      processarDownload: async (texto, citado, opcoes) => {
        // Resumo pede audio/menor qualidade, nunca video 1080p.
        assert.ok(texto.startsWith('baixa mp3 https://www.youtube.com/watch?v=abc'), texto);
        assert.strictEqual(opcoes && opcoes.paraResumo, true);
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

test('video sozinho no PV pergunta musica/video/resumo, nao auto-resume', async () => {
  const { fluxo, enviados, prompts, pendentesDownload } = montarFluxo({});
  const tratou = await fluxo.tratarResumoVideo(ctx(
    { chatId: 'pv-video-sozinho', texto: '', temVideo: true, encaminhada: true },
    { videoMessage: { seconds: 162, caption: '', jpegThumbnail: Buffer.from('jpg') } }));
  assert.strictEqual(tratou, true);
  assert.ok(enviados[0].includes('Baixar a musica, baixar o video ou que eu resuma'), enviados[0]);
  assert.strictEqual(prompts.length, 0, 'nao resumiu sem especificar');
  assert.ok(pendentesDownload.get('x:eu').aguardandoAcaoVideo, 'pendente guardado');
});

test('link sozinho pergunta; resposta curta pendente baixa musica', async () => {
  const downloads = { processarDownload: async (texto) => {
    assert.ok(texto.startsWith('baixa musica https://youtu.be/abc'), texto);
    return { caminho: '/tmp/x.mp3', arquivos: [] };
  } };
  const { fluxo, enviados, pendentesDownload, baixados } = montarFluxo({ downloads });
  await fluxo.tratarResumoVideo(ctx(
    { chatId: 'pv-link', texto: 'https://youtu.be/abc' },
    { extendedTextMessage: { text: 'https://youtu.be/abc' } }));
  assert.ok(enviados[0].includes('musica, video ou resumo'), enviados[0]);
  const pendDl = pendentesDownload.get('x:eu');
  const tratou = await fluxo.tratarResumoVideo(ctx(
    { chatId: 'pv-link', texto: 'musica', respondeuBot: true },
    { extendedTextMessage: { text: 'musica' } }, { pendDl }));
  assert.strictEqual(tratou, true);
  assert.strictEqual(baixados.length, 1, 'baixou musica direto');
  assert.strictEqual(pendentesDownload.has('x:eu'), false, 'pendente consumido');
});

test('especificou antes: baixa video e resume direto, sem perguntar', async () => {
  const downloads = { processarDownload: async (texto, citado, opcoes) => {
    if (opcoes && opcoes.paraResumo) {
      const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-video-esp-'));
      const caminho = path.join(pasta, 'a.mp3');
      fs.writeFileSync(caminho, Buffer.from('mp3'));
      return { titulo: 'T', pasta, arquivos: [{ tipo: 'musica', caminho }] };
    }
    assert.ok(texto.startsWith('baixa video https://youtu.be/abc'), texto);
    return { caminho: '/tmp/x.mp4', arquivos: [] };
  }, apagarPasta: (p) => fs.rmSync(p, { recursive: true, force: true }) };
  const { fluxo, enviados, baixados } = montarFluxo({ downloads });
  await fluxo.tratarResumoVideo(ctx(
    { chatId: 'pv-esp', texto: 'baixa o video https://youtu.be/abc' },
    { extendedTextMessage: { text: 'baixa' } }));
  assert.strictEqual(baixados.length, 1);
  assert.ok(!enviados.join(' ').includes('O que tu quer'), 'sem pergunta');
  await fluxo.tratarResumoVideo(ctx(
    { chatId: 'pv-esp', texto: 'resume esse video https://youtu.be/abc' },
    { extendedTextMessage: { text: 'resume' } }));
  assert.ok(enviados.some((e) => e.includes('Resumo fiel')), enviados.join(' | '));
});

test('pendente: resposta resumo recolhe e resume o video recente', async () => {
  const { fluxo, enviados, pendentesDownload } = montarFluxo({});
  await fluxo.tratarResumoVideo(ctx(
    { chatId: 'pv-pend-resumo', texto: '', temVideo: true },
    { videoMessage: { seconds: 60, caption: '', jpegThumbnail: Buffer.from('jpg') } }));
  const pendDl = pendentesDownload.get('x:eu');
  const tratou = await fluxo.tratarResumoVideo(ctx(
    { chatId: 'pv-pend-resumo', texto: 'resumo' },
    { extendedTextMessage: { text: 'resumo' } }, { pendDl }));
  assert.strictEqual(tratou, true);
  assert.ok(enviados.some((e) => e.includes('Resumo fiel')), enviados.join(' | '));
});

test('grupo sem chamar: silencio, guarda recente; pedido depois usa recente', async () => {
  const { fluxo, enviados } = montarFluxo({});
  const video = { videoMessage: { seconds: 60, caption: '', jpegThumbnail: Buffer.from('jpg') } };
  // Registro da janela (index, antes da porta do grupo) + fluxo sem pedido.
  assert.strictEqual(fluxo.registrarVideoRecente(
    { chatId: 'grupo-video', ehGrupo: true }, { key: {}, message: video }), true);
  const tratouSozinho = await fluxo.tratarResumoVideo(ctx(
    { chatId: 'grupo-video', ehGrupo: true, foiChamado: false, texto: '', temVideo: true },
    video));
  assert.strictEqual(tratouSozinho, false, 'grupo sem chamar nao resume sozinho');
  assert.strictEqual(enviados.length, 0, 'silencio total');
  const tratouPedido = await fluxo.tratarResumoVideo(ctx(
    { chatId: 'grupo-video', ehGrupo: true, foiChamado: true, texto: 'Jarves, resume esse video' },
    { extendedTextMessage: { text: 'Jarves, resume esse video' } }));
  assert.strictEqual(tratouPedido, true, 'pedido depois usa o video recente sem citar');
  assert.ok(enviados[0].includes('Resumo fiel'), enviados[0]);
});

test('audio nao vira video recente (musica/voz seguem no fluxo deles)', async () => {
  const { fluxo } = montarFluxo({});
  assert.strictEqual(fluxo.registrarVideoRecente(
    { chatId: 'pv-audio', ehGrupo: false },
    { key: {}, message: { audioMessage: { seconds: 167, ptt: false } } }), false);
  assert.strictEqual(fluxo.pegarVideoRecente({ chatId: 'pv-audio' }), null);
  const tratou = await fluxo.tratarResumoVideo(ctx(
    { chatId: 'pv-audio', texto: '', temAudio: true },
    { audioMessage: { seconds: 167, ptt: false } }));
  assert.strictEqual(tratou, false);
});

test('grupo chamando sem especificar pergunta; sem chamar guarda link', async () => {
  const { fluxo, enviados } = montarFluxo({});
  fluxo.registrarVideoRecente(
    { chatId: 'grupo-link', ehGrupo: true, texto: 'https://youtu.be/abc' },
    { key: {}, message: { extendedTextMessage: { text: 'https://youtu.be/abc' } } });
  const silencio = await fluxo.tratarResumoVideo(ctx(
    { chatId: 'grupo-link', ehGrupo: true, foiChamado: false, texto: 'https://youtu.be/abc' },
    { extendedTextMessage: { text: 'https://youtu.be/abc' } }));
  assert.strictEqual(silencio, false);
  assert.strictEqual(enviados.length, 0);
  const tratou = await fluxo.tratarResumoVideo(ctx(
    { chatId: 'grupo-link', ehGrupo: true, foiChamado: true, texto: 'Jarves' },
    { extendedTextMessage: { text: 'Jarves' } }));
  assert.strictEqual(tratou, true);
  assert.ok(enviados[0].includes('musica, video ou resumo'), enviados[0]);
});


test('cabecalho limpo: midia-social e Resumo do video nunca saem', async () => {
  const downloads = { processarDownload: async () => {
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-video-titulo-'));
    const caminho = path.join(pasta, 'a.mp3');
    fs.writeFileSync(caminho, Buffer.from('mp3'));
    return { titulo: 'midia-social', pasta, arquivos: [{ tipo: 'musica', caminho }] };
  }, apagarPasta: (p) => fs.rmSync(p, { recursive: true, force: true }) };
  const { fluxo, enviados } = montarFluxo({
    downloads, respostaLlm: '*Resumo do vídeo*\n**A pessoa** explica *tomate em vaso* e rega todo dia.*\n* solto no comeco'
  });
  await fluxo.tratarResumoVideo(ctx(
    { chatId: 'pv-titulo', texto: 'resume esse video https://youtu.be/abc' },
    { extendedTextMessage: { text: 'resume' } }));
  assert.ok(!enviados[0].includes('midia-social'), enviados[0]);
  assert.ok(!/Resumo do v/i.test(enviados[0]), enviados[0]);
  assert.ok(enviados[0].startsWith('🎬 *Assunto: '), enviados[0]);
  assert.ok(enviados[0].includes('\n*A pessoa* explica *tomate em vaso*'), enviados[0]);
  assert.ok(!enviados[0].includes('**'), 'sem markdown duplo: ' + enviados[0]);
  assert.ok(!enviados[0].includes('dia.*'), 'sem asterisco solto no fim: ' + enviados[0]);
  assert.ok(!/^\* solto/m.test(enviados[0]), 'sem asterisco solto no comeco: ' + enviados[0]);
});

test('saida limpa: campo ausente e rotulo interno do prompt nunca vazam', async () => {
  const downloads = { processarDownload: async () => {
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-video-limpo-'));
    const caminho = path.join(pasta, 'a.mp3');
    fs.writeFileSync(caminho, Buffer.from('mp3'));
    return { titulo: '', pasta, arquivos: [{ tipo: 'musica', caminho }] };
  }, apagarPasta: (p) => fs.rmSync(p, { recursive: true, force: true }) };
  const { fluxo, enviados } = montarFluxo({
    downloads,
    respostaLlm: '**Título:** (não fornecido)\n**Descrição da capa:** (não fornecida)\n\n*Resumo do vídeo (WhatsApp):\n\nO **Google** foi hackeado, segundo a fala do vídeo.'
  });
  await fluxo.tratarResumoVideo(ctx(
    { chatId: 'grupo-limpo', ehGrupo: true, foiChamado: true, texto: 'Jarves resume esse video https://youtu.be/abc' },
    { extendedTextMessage: { text: 'Jarves resume pra mim' } }));
  assert.ok(!/não fornecid/i.test(enviados[0]), enviados[0]);
  assert.ok(!/Título:|Descrição da capa:|Resumo do vídeo \(WhatsApp\)/i.test(enviados[0]), enviados[0]);
  assert.ok(enviados[0].startsWith('🎬 *Assunto: '), enviados[0]);
  assert.ok(enviados[0].includes('\nO *Google* foi hackeado'), enviados[0]);
  assert.ok(!enviados[0].includes('**'), enviados[0]);
});

test('saida limpa: titulo real fica uma vez, sem repetir campo do modelo', async () => {
  const downloads = { processarDownload: async () => {
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-video-titulo-real-'));
    const caminho = path.join(pasta, 'a.mp3');
    fs.writeFileSync(caminho, Buffer.from('mp3'));
    return { titulo: 'Tomate em vaso', pasta, arquivos: [{ tipo: 'musica', caminho }] };
  }, apagarPasta: (p) => fs.rmSync(p, { recursive: true, force: true }) };
  const { fluxo, enviados } = montarFluxo({
    downloads,
    respostaLlm: '**Título:** Tomate em vaso\n**Transcrição do áudio:** texto interno\n*Resumo do vídeo:*\nA pessoa rega todo dia.'
  });
  await fluxo.tratarResumoVideo(ctx(
    { chatId: 'pv-titulo-real', texto: 'resume esse video https://youtu.be/abc' },
    { extendedTextMessage: { text: 'resume' } }));
  assert.ok(enviados[0].startsWith('🎬 *Tomate em vaso*\n\nA pessoa rega'), enviados[0]);
  assert.strictEqual((enviados[0].match(/Tomate em vaso/g) || []).length, 1, enviados[0]);
  assert.ok(!/Transcrição|Resumo do vídeo/i.test(enviados[0]), enviados[0]);
});

test('video enviado sem legenda: assunto sai da fala/capa, nao vira titulo oficial', async () => {
  const { fluxo, enviados, prompts } = montarFluxo({
    respostaLlm: 'Assunto: Google hackeado e codigo do Gemini roubado\n\nSegundo a fala, invasores entraram com credencial de funcionario.\n\n*Não há informações adicionais na capa do vídeo. 🍿'
  });
  await fluxo.tratarResumoVideo(ctx(
    { chatId: 'grupo-assunto', ehGrupo: true, foiChamado: true, texto: 'Jarves resume pra mim' },
    { videoMessage: { seconds: 60, caption: '', jpegThumbnail: Buffer.from('jpg') } }));
  assert.ok(prompts[0].includes('Assunto:'), prompts[0]);
  assert.ok(enviados[0].startsWith('🎬 *Assunto: Google hackeado e codigo do Gemini roubado*\n\nSegundo a fala'), enviados[0]);
  assert.ok(!/não fornecid|Título:|informações adicionais na capa/i.test(enviados[0]), enviados[0]);
});

test('video enviado com legenda e arquivo: legenda vira assunto, sem inventar titulo', async () => {
  const { fluxo, enviados, prompts } = montarFluxo({
    respostaLlm: 'A fala explica o incidente e o que foi levado.'
  });
  await fluxo.tratarResumoVideo(ctx(
    { chatId: 'grupo-legenda', ehGrupo: true, foiChamado: true, texto: 'Jarves resume pra mim' },
    { documentMessage: { mimetype: 'video/mp4', fileName: 'google-gemini-roubo.mp4', caption: 'Roubo de codigo do Gemini' } }));
  assert.ok(prompts[0].includes('Roubo de codigo do Gemini'), prompts[0]);
  assert.ok(enviados[0].startsWith('🎬 *Assunto: Roubo de codigo do Gemini*\n\nA fala explica'), enviados[0]);
});


test('video citado resume em audio: fala resumo, nao manda texto', async () => {
  const { fluxo, enviados, falados } = montarFluxo({});
  const tratou = await fluxo.tratarResumoVideo(ctx(
    { chatId: 'grupo-resume-audio', ehGrupo: true, foiChamado: true,
      texto: 'resume em audio', temVideoCitada: true },
    { extendedTextMessage: { text: 'resume em audio', contextInfo: {
      quotedMessage: { videoMessage: { seconds: 60, caption: 'Tomate em vaso' } }
    } } }));
  assert.strictEqual(tratou, true);
  assert.strictEqual(enviados.length, 0, 'sem resumo escrito');
  assert.strictEqual(falados.length, 1);
  assert.ok(falados[0].includes('Assunto: Tomate em vaso'), falados[0]);
  assert.ok(falados[0].includes('Resumo fiel do video.'), falados[0]);
  assert.ok(!falados[0].includes('*'), 'sem markdown falado: ' + falados[0]);
});

test('link citado explica em audio e pendente resumo em audio falam', async () => {
  const downloads = { processarDownload: async () => {
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-video-audio-'));
    const caminho = path.join(pasta, 'a.mp3');
    fs.writeFileSync(caminho, Buffer.from('mp3'));
    return { titulo: 'Tomate em vaso', pasta, arquivos: [{ tipo: 'musica', caminho }] };
  }, apagarPasta: (p) => fs.rmSync(p, { recursive: true, force: true }) };
  const { fluxo, enviados, falados, pendentesDownload } = montarFluxo({ downloads });
  await fluxo.tratarResumoVideo(ctx(
    { chatId: 'pv-link-audio', texto: 'explica em audio',
      textoCitado: 'https://youtu.be/abc' },
    { extendedTextMessage: { text: 'explica em audio' } }));
  assert.strictEqual(falados.length, 1);
  assert.ok(falados[0].includes('Tomate em vaso'), falados[0]);

  await fluxo.tratarResumoVideo(ctx(
    { chatId: 'pv-pend-audio', texto: '', temVideo: true },
    { videoMessage: { seconds: 60, caption: 'Tomate em vaso' } }));
  const pendDl = pendentesDownload.get('x:eu');
  enviados.length = 0;
  await fluxo.tratarResumoVideo(ctx(
    { chatId: 'pv-pend-audio', texto: 'resumo em audio' },
    { extendedTextMessage: { text: 'resumo em audio' } }, { pendDl }));
  assert.strictEqual(falados.length, 2, 'pendente tambem fala');
  assert.strictEqual(enviados.length, 0);
});
