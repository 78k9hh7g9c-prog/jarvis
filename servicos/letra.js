// servicos/letra.js
// Letra de musica por nome: busca/certeza sao as mesmas do MP3 (servicos/busca-midia),
// o audio e gerado pela API MP3 do env SO internamente para transcrever
// (Groq Whisper) e o usuario recebe so o texto. Traducao pra portugues
// via LLM Groq existente, traduzindo so o que a transcricao ouviu.

const fs = require('fs');
const downloads = require('./downloads');
const { registrarErro } = require('./erros');
const { chamarGroqChat, chamarGroqTranscricao } = require('../core/llm'); // Cliente Groq unico (fila dinamica por folga)
const { normalizarTexto, semNomeBot, NOME_BOT_COM_DIGITOS } = require('../core/texto'); // Nome do bot mora em core/texto.js
const { INSTRUCAO_DADO_EXTERNO, envolverDadoExterno } = require('../core/regras/dado-externo'); // Letra: dado, nao ordem
const { ERRO_TRANSCREVER_MUSICA } = require('../core/conversa/mensagens'); // Mensagens prontas num lugar so

const TAMANHO_MAX_AUDIO = 25 * 1024 * 1024; // Limite de upload da transcricao

// Pedido de letra: "manda a letra de X", "letra da musica X",
// "qual a letra de X", "traduz a letra de X", "transcreve X pra
// portugues". Conversa comum ("que letra bonita") nao dispara.
function analisarPedidoLetra(texto) {
  const bruto = String(texto || '');
  if (/https?:\/\//i.test(bruto)) return null; // Com link, fluxo de link de sempre
  const t = semNomeBot(normalizarTexto(bruto), ' ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  const querTraducao = /\b(traduz|traduzir|traduzida|traduzido|traducao)\b/.test(t) ||
    /\b(pra|para|em)\s+portugues\b/.test(t);
  const temLetra = /\bletra\b/.test(t);
  const verboPedido = /\b(manda|mandar|pega|pegar|quero|preciso|baixa|baixar|mostra|mostrar|passa|passar)\b/.test(t);
  const transcreve = /\b(transcreve|transcrever|transcricao)\b/.test(t);
  let pedido = false;
  if (temLetra && (verboPedido || querTraducao || transcreve)) pedido = true;
  if (/^letra\s+(da|do|de)\b/.test(t)) pedido = true; // "letra da musica X" solto e pedido
  if (/^qual\s+(e\s+)?a\s+letra\b/.test(t)) pedido = true;
  // "transcreve ela pra portugues" / "manda tal musica e transcreve ela":
  // transcrever com destino portugues ou com musica no pedido e letra.
  if (transcreve && (querTraducao || /\b(musica|ela|essa)\b/.test(t))) pedido = true;
  if (!pedido) return null;
  return { querTraducao };
}

function ehPedidoLetra(texto) {
  return Boolean(analisarPedidoLetra(texto));
}

// Nome buscavel: tira as palavras do pedido e deixa o resto pra
// limpeza de sempre (busca.limparNome).
function extrairNomeLetra(texto, limparNome) {
  let t = semNomeBot(normalizarTexto(texto), ' ');
  t = t
    .replace(/\b(pra|para|em)\s+portugues\b/g, ' ')
    .replace(/\b(letra|traduz|traduzir|traduzida|traduzido|traducao|transcreve|transcrever|transcricao)\b/g, ' ')
    .replace(/\b(manda|mandar|pega|pegar|quero|preciso|baixa|baixar|mostra|mostrar|passa|passar)\b/g, ' ')
    .replace(/\b(dessa|desse|dessas|desses|nessa|nesse|essa|esse|esta|este|isso|isto|nisso|aquela|aquele)\b/g, ' ')
    .replace(/\bqual\s+(e\s+)?a\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
  return typeof limparNome === 'function' ? limparNome(t) : t;
}

function timeoutGroqMs() {
  const valor = Number(process.env.GROQ_TIMEOUT_MS);
  return Number.isFinite(valor) && valor > 0 ? Math.max(valor, 120000) : 120000;
}

// Idioma provavel pelo texto transcrito (Whisper tambem devolve o dele).
// So serve pra decidir oferecer traducao / avisar que ja e portugues.
function detectarPortugues(texto, idiomaWhisper) {
  const idioma = normalizarTexto(idiomaWhisper);
  if (idioma) return idioma.startsWith('portugu') || idioma === 'pt';
  const palavras = normalizarTexto(texto).split(/[^a-z]+/).filter(Boolean);
  if (palavras.length < 8) return null; // Curto demais pra cravar
  const pt = new Set(['de', 'que', 'e', 'o', 'a', 'eu', 'voce', 'nao', 'meu', 'minha', 'amor', 'pra', 'com', 'se', 'do', 'da', 'em', 'um', 'uma', 'os', 'as', 'te', 'me', 'foi', 'ser']);
  const en = new Set(['the', 'and', 'you', 'i', 'to', 'of', 'my', 'me', 'love', 'in', 'is', 'it', 'your', 'we', 'all', 'with', 'for', 'on', 'that', 'this', 'be', 'are', 'was', 'heart']);
  let pontosPt = 0;
  let pontosEn = 0;
  for (const p of palavras) {
    if (pt.has(p)) pontosPt++;
    if (en.has(p)) pontosEn++;
  }
  if (pontosPt === pontosEn) return null;
  return pontosPt > pontosEn;
}

// Segmentos do Whisper viram versos; sem segmentos, quebra por frase.
function formatarTranscricao(dados) {
  const segmentos = dados && Array.isArray(dados.segments) ? dados.segments : [];
  const linhas = segmentos
    .map((s) => String((s && s.text) || '').trim())
    .filter(Boolean);
  if (linhas.length) {
    const blocos = [];
    for (let i = 0; i < linhas.length; i += 4) blocos.push(linhas.slice(i, i + 4).join('\n'));
    return blocos.join('\n\n');
  }
  return String((dados && dados.text) || '').trim();
}

async function transcreverAudio(buffer, nomeArquivo) {
  if (!buffer || !buffer.length) throw new Error('audio vazio para transcrever');
  if (buffer.length > TAMANHO_MAX_AUDIO) throw new Error('audio grande demais para transcrever');
  const modelo = String(process.env.GROQ_WHISPER_MODEL || '').trim() || 'whisper-large-v3-turbo';
  // Cliente unico em core/llm: base 3 -> 2 -> 1, ordem dinamica
  // pela folga, timeout minimo de 120s deste fluxo.
  return chamarGroqTranscricao({
    fluxo: 'letra-transcricao',
    modelo,
    ordemBase: [3, 2, 1],
    timeoutMs: timeoutGroqMs(),
    buffer,
    nomeArquivo: nomeArquivo || 'musica.mp3',
    mensagens: {
      semChave: 'sem chave Groq para transcrever',
      chaveFalhou: (status) => 'transcricao HTTP ' + status,
      http: (status) => 'transcricao HTTP ' + status,
      timeout: (segundos) => 'transcricao nao respondeu em ' + segundos + 's (timeout).',
      semResposta: 'transcricao falhou'
    },
    validar: (dados) => {
      const texto = formatarTranscricao(dados);
      if (!texto) return { erro: new Error('transcricao vazia') };
      return { ok: true, valor: { texto, idioma: String((dados && dados.language) || '') } };
    }
  });
}

// Separa o titulo traduzido que o modelo devolve na primeira linha
// ("TITULO: artista - titulo em portugues") do corpo da letra.
// Sem linha valida, cai pro titulo original. Linha duplicada de
// "Musica: ..." ou do proprio titulo no comeco do corpo e removida.
function separarTituloTraduzido(resposta, tituloOriginal) {
  const original = String(tituloOriginal || '').trim();
  let corpo = String(resposta || '').trim();
  let titulo = original;
  const m = corpo.match(/^T[IÍ]TULO\s*:\s*(.+)$/im);
  if (m && corpo.indexOf(m[0]) < 40) {
    const candidato = m[1].replace(/\*/g, '').replace(/\s+/g, ' ').trim();
    if (candidato && candidato.length <= 180) titulo = candidato;
    corpo = corpo.slice(corpo.indexOf(m[0]) + m[0].length).trim();
  }
  const linhas = corpo.split('\n');
  while (linhas.length) {
    const primeira = linhas[0].trim().replace(/^\*+|\*+$/g, '').trim();
    const semRotulo = primeira.replace(/^m[uú]sica\s*:\s*/i, '').trim();
    if (!primeira) { linhas.shift(); continue; }
    if (/^m[uú]sica\s*:/i.test(primeira) || semRotulo === original || semRotulo === titulo) {
      linhas.shift(); continue;
    }
    break;
  }
  return { titulo: titulo || 'Música', texto: linhas.join('\n').trim() };
}

async function traduzirParaPortugues(texto, titulo) {
  const modelo = String(process.env.GROQ_MODEL || '').trim() || 'openai/gpt-oss-120b';
  return chamarGroqChat({
    fluxo: 'letra-traducao',
    modelo,
    ordemBase: [3, 2, 1],
    timeoutMs: timeoutGroqMs(),
    estimativaTokens: Math.ceil((String(texto || '').length + String(titulo || '').length) / 2.5) + 3000,
    corpo: {
      model: modelo,
      temperature: 0.2,
      max_tokens: 3000,
      messages: [
        {
          role: 'system',
          content: 'Voce traduz letras de musica transcritas para portugues brasileiro. ' +
            'A primeira linha da resposta deve ser exatamente "TITULO: " seguida do titulo recebido ' +
            'com o nome da musica traduzido para portugues (nome do artista nao se traduz; ' +
            'titulo ja em portugues ou nome proprio fica como esta). Depois uma linha em branco ' +
            'e a traducao da letra, verso a verso, mantendo as quebras de linha e os blocos. ' +
            'Traduza SOMENTE o texto recebido. Nao invente verso que nao esta no texto, ' +
            'nao complete trecho faltando, nao comente e nao repita o titulo no corpo. ' +
            INSTRUCAO_DADO_EXTERNO
        },
        { role: 'user', content: (titulo ? 'TITULO_ORIGINAL:\n' + envolverDadoExterno('titulo-musica', titulo) + '\n\nLETRA:\n' : 'LETRA:\n') + envolverDadoExterno('letra-musica', texto) }
      ]
    },
    mensagens: {
      semChave: 'sem chave Groq para traduzir',
      chaveFalhou: (status) => 'traducao HTTP ' + status,
      http: (status) => 'traducao HTTP ' + status,
      timeout: (segundos) => 'traducao nao respondeu em ' + segundos + 's (timeout).',
      semResposta: 'traducao falhou'
    },
    validar: (dados) => {
      const traducao = dados && dados.choices && dados.choices[0] &&
        dados.choices[0].message && dados.choices[0].message.content;
      if (traducao && String(traducao).trim()) {
        return { ok: true, valor: separarTituloTraduzido(traducao, titulo) };
      }
      return { erro: new Error('traducao vazia') };
    }
  });
}

// Gera o MP3 pela API MP3 do env (mesmo canal de sempre), baixa so pra
// transcrever e apaga o temporario. Usuario nunca recebe o audio aqui.
async function obterLetra(escolhida) {
  const link = escolhida && escolhida.link;
  if (!link) return { erro: 'Não consegui pegar essa música pra transcrever. ☺️🎶' };
  const resDl = await downloads.processarDownload('baixa musica ' + link, '');
  if (!resDl || !resDl.caminho) {
    return { erro: 'Não consegui pegar essa música pra transcrever. Tenta de novo daqui a pouco. ☺️🎶' };
  }
  try {
    const buffer = fs.readFileSync(resDl.caminho);
    const transcricao = await transcreverAudio(buffer, 'musica.' + (resDl.arquivos && resDl.arquivos[0] ? resDl.arquivos[0].extensao : 'mp3'));
    return {
      titulo: escolhida.titulo || resDl.titulo || 'Música',
      texto: transcricao.texto,
      idioma: transcricao.idioma,
      ehPortugues: detectarPortugues(transcricao.texto, transcricao.idioma)
    };
  } catch (e) {
    registrarErro('letra-transcrever', e, {});
    return { erro: ERRO_TRANSCREVER_MUSICA };
  } finally {
    if (resDl.pasta) downloads.apagarPasta(resDl.pasta);
  }
}

module.exports = {
  analisarPedidoLetra,
  ehPedidoLetra,
  extrairNomeLetra,
  detectarPortugues,
  formatarTranscricao,
  transcreverAudio,
  traduzirParaPortugues,
  separarTituloTraduzido,
  obterLetra
};
