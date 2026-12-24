// Resumo de PDF com teto pequeno: sumario/titulos como mapa interno,
// sintese corrida sem citar cada titulo, 413 com retry metade, alvo
// documento recente > link antigo e FIM erro na falha. Tudo mockado.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

process.env.DONA_NUMERO = '5511999990002';
process.env.JARVES_MEMORIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-resumo-teto-'));
process.env.GROQ_API_KEY = 'chave-teste';

const { resumirBuffer, prepararBaseResumo, LIMITE_AMOSTRA_PDF } = require('../servicos/resumoEstudo');
const { extrairOutlinePdf } = require('../servicos/leituraLink');

function pdfComTexto(texto, extra = '') {
  const escapado = texto.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
    .replace(/\n/g, ') Tj T* (');
  const conteudo = 'BT /F1 12 Tf 72 720 Td (' + escapado + ') Tj ET';
  const stream = zlib.deflateSync(Buffer.from(conteudo, 'latin1'));
  return Buffer.concat([
    Buffer.from('%PDF-1.4\n' + extra + '\n1 0 obj<</Length ' + stream.length + '/Filter/FlateDecode>>stream\n', 'latin1'),
    stream,
    Buffer.from('\nendstream endobj\n%%EOF', 'latin1')
  ]);
}

// "176 paginas": sumario + corpo gigante por secao.
function texto176() {
  const secoes = ['Introducao', 'Metodo', 'Resultados', 'Discussao', 'Conclusao'];
  let t = 'SUMARIO\n' + secoes.map((s, i) => (i + 1) + ' ' + s + ' ........ ' + (i * 30 + 3)).join('\n') + '\n';
  for (let i = 0; i < secoes.length; i++) {
    t += (i + 1) + ' ' + secoes[i] + '\n' +
      ('Conteudo da secao ' + secoes[i] + ' com dados e analise detalhada do tema. ').repeat(900) + '\n';
  }
  return t;
}

test('PDF grande: base pelo sumario dentro do teto, sintese sem citar cada titulo', async () => {
  let promptVisto = '';
  const r = await resumirBuffer(pdfComTexto(texto176()), {
    mimetype: 'application/pdf', nomeArquivo: 'grande.pdf',
    gerarResumo: async (prompt) => { promptVisto = prompt; return 'Sintese corrida dos temas.'; }
  });
  assert.strictEqual(r.ok, true);
  assert.ok(r.modo.startsWith('sumario'), r.modo);
  assert.ok(promptVisto.length <= LIMITE_AMOSTRA_PDF + 1500, 'prompt ' + promptVisto.length);
  assert.match(promptVisto, /MAPA INTERNO/);
  assert.match(promptVisto, /NAO cite cada titulo/);
  assert.match(promptVisto, /sintese corrida por temas/);
  assert.match(promptVisto, /Introducao/);
  assert.match(r.aviso, /sumario\/titulos/);
  assert.deepStrictEqual(r.trechosBase, []);
  assert.strictEqual(r.promptEstrito, '');
});

test('413: tenta de novo uma vez com metade da base', async () => {
  const prompts = [];
  const r = await resumirBuffer(pdfComTexto(texto176()), {
    gerarResumo: async (prompt) => {
      prompts.push(prompt);
      if (prompts.length === 1) throw new Error('Groq erro HTTP na posicao 2: 413');
      return 'Resumo menor ok.';
    }
  });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(prompts.length, 2);
  assert.ok(prompts[1].length < prompts[0].length, prompts.map((p) => p.length).join(','));
});

test('outline do PDF vira mapa mesmo sem sumario no texto', async () => {
  const extra = '2 0 obj<</Title (Capitulo Um)/Dest[3 0 R /XYZ]>>endobj\n' +
    '3 0 obj<</Title (Capitulo Dois)/Dest[4 0 R /XYZ]>>endobj\n' +
    '4 0 obj<</Title (Capitulo Tres)/Dest[5 0 R /XYZ]>>endobj';
  const corpo = ('Texto corrido sem cabecalho nenhum, so paragrafo longo do documento. ').repeat(600);
  const pdf = pdfComTexto(corpo, extra);
  assert.deepStrictEqual(extrairOutlinePdf(pdf), ['Capitulo Um', 'Capitulo Dois', 'Capitulo Tres']);
  let promptVisto = '';
  const r = await resumirBuffer(pdf, {
    gerarResumo: async (prompt) => { promptVisto = prompt; return 'ok'; }
  });
  assert.ok(r.modo.startsWith('sumario'), r.modo);
  assert.match(promptVisto, /Capitulo Dois/);
});

test('sem sumario: amostra comeco/meio/fim dentro do teto', () => {
  const texto = 'inicio ' + 'a '.repeat(20000) + 'meio ' + 'b '.repeat(20000) + 'fim';
  const p = prepararBaseResumo(texto, { ehPdf: true });
  assert.strictEqual(p.modo, 'amostra');
  assert.ok(p.base.length <= LIMITE_AMOSTRA_PDF, String(p.base.length));
});

test('alvo: documento recente vence link antigo e resume nunca e letra', async () => {
  const resolvidoLlm = require.resolve('../core/llm');
  require.cache[resolvidoLlm] = {
    id: resolvidoLlm, filename: resolvidoLlm, loaded: true,
    exports: { responder: async () => 'Resumo do documento recente.' }
  };
  const janela = [{ quem: 'pessoa', texto: 'Jarv resume pra mim https://exemplo.com/antigo.pdf' }];
  const stub = (caminho, exports) => {
    const resolvido = require.resolve(caminho);
    require.cache[resolvido] = { id: resolvido, filename: resolvido, loaded: true, exports };
  };
  stub('../ferramentas/memoria/curta', {
    buscarJanela: () => janela, buscar: () => [], adicionarTroca: () => ({ ok: true }),
    limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
  });
  stub('../ferramentas/memoria/fatos', {
    buscarDisputaAtiva: () => null, buscarFatos: () => [], salvarFato: () => ({ ok: false }),
    limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
  });
  stub('../ferramentas/memoria/temas', {
    buscarResumo: () => '', buscarTemas: () => ({}), registrarFatoAprovado: () => ({ ok: true }),
    sincronizarComFatos: () => ({ ok: true }), limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
  });
  delete require.cache[require.resolve('../core/orquestrador')];
  const orq = require('../core/orquestrador');
  const { lerMensagem, definirInicio } = require('../whatsapp/leitor');
  definirInicio(Date.now() - 60000);

  const dadosDoc = { chatId: 'pv@s.whatsapp.net', remetente: '5511999990001', texto: '', temDocumento: true };
  const msgDoc = { key: { remoteJid: 'pv@s.whatsapp.net', id: 'd1' },
    message: { documentMessage: { mimetype: 'application/pdf', fileName: 'grande.pdf' } } };
  orq.registrarDocumentoRecente(dadosDoc, msgDoc);
  const dadosResume = { chatId: 'pv@s.whatsapp.net', remetente: '5511999990001', texto: 'Resume pra mim', ehGrupo: false };
  assert.strictEqual(orq.classificarTipoChamada(dadosResume).tipo, 'resumo de documento (PDF)');
  assert.strictEqual(orq.pegarDocumentoRecente(dadosResume), msgDoc);

  // Ponta a ponta: documento sem legenda, depois "Resume pra mim".
  const enviadas = [];
  const logs = [];
  const logOriginal = console.log;
  console.log = (...args) => logs.push(args.join(' '));
  const sock = {
    user: { id: '5511999990099@s.whatsapp.net' },
    signalRepository: { lidMapping: { getPNForLID: async () => null } },
    groupMetadata: async () => ({ participants: [] }),
    downloadMediaMessage: async () => pdfComTexto(texto176()),
    sendMessage: async (destino, conteudo) => { enviadas.push(conteudo.text || ''); return {}; }
  };
  const PN = '5511999990001@s.whatsapp.net';
  const enviar = async (message, id) => {
    const msg = { key: { remoteJid: PN, id, participant: PN, participantAlt: PN },
      pushName: 'Pessoa', messageTimestamp: Math.floor(Date.now() / 1000), message };
    const dados = lerMensagem(sock, msg, { paraJanela: true });
    await orq.orquestrar(sock, dados, msg);
  };
  try {
    await enviar({ documentMessage: { mimetype: 'application/pdf', fileName: 'grande.pdf' } }, 'd2');
    enviadas.length = 0;
    await enviar({ extendedTextMessage: { text: 'Resume pra mim', contextInfo: { mentionedJid: [] } } }, 'd3');
    // Falha de resumo: [FIM] erro, nao ok.
    sock.downloadMediaMessage = async () => { throw new Error('download falhou'); };
    await enviar({ extendedTextMessage: { text: 'Resume isso', contextInfo: {
      mentionedJid: [], quotedMessage: { documentMessage: { mimetype: 'application/pdf', fileName: 'x.pdf' } }
    } } }, 'd4');
  } finally {
    console.log = logOriginal;
  }
  assert.ok(enviadas.some((t) => t.includes('Resumo do documento recente')), enviadas.join('|'));
  assert.ok(logs.some((l) => l.includes('[CHAMADA] PV') && l.includes('resumo de documento (PDF)')), logs.join('\n'));
  assert.ok(logs.some((l) => l.includes('[RESUMO]') && l.includes('modo=sumario')), logs.join('\n'));
  assert.ok(logs.some((l) => l.includes('[FIM] resumo de documento (PDF) | erro:')), logs.join('\n'));
});

test('413 duas vezes: retry progressivo ate caber, teto inicial pequeno', async () => {
  assert.ok(LIMITE_AMOSTRA_PDF <= 5000, String(LIMITE_AMOSTRA_PDF));
  const prompts = [];
  const r = await resumirBuffer(pdfComTexto(texto176()), {
    gerarResumo: async (prompt) => {
      prompts.push(prompt);
      if (prompts.length < 3) throw new Error('Groq erro HTTP na posicao 2: 413');
      return 'Resumo minimo ok.';
    }
  });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(prompts.length, 3);
  assert.ok(prompts[1].length < prompts[0].length && prompts[2].length < prompts[1].length,
    prompts.map((p) => p.length).join(','));
});

test('sumario sem pontinhos ou colapsado tambem vira mapa', () => {
  const corpo = ('Paragrafo longo do documento com dados. ').repeat(800);
  const semPontos = 'SUMARIO\nApresentacao 7\nMetodologia aplicada 21\nResultados obtidos 45\n' + corpo;
  const p1 = prepararBaseResumo(semPontos, { ehPdf: true });
  assert.ok(p1.modo.startsWith('sumario'), p1.modo);
  assert.ok(p1.titulos >= 3);
  const colapsado = 'Apresentacao ........ 7 Metodologia aplicada ........ 21 Resultados obtidos ........ 45 ' + corpo;
  const p2 = prepararBaseResumo(colapsado, { ehPdf: true });
  assert.ok(p2.modo.startsWith('sumario'), p2.modo);
});
