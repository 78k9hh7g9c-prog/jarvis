// apis/imagem.js
// Cliente cru de geracao de imagem: Cloudflare Workers AI,
// modelo FLUX.1 schnell (@cf/black-forest-labs/flux-1-schnell).
// Conta gratis: 10.000 Neurons/dia (renova a meia-noite UTC).
// Chave so no .env da hospedagem: CLOUDFLARE_ACCOUNT_ID e
// CLOUDFLARE_API_TOKEN. Sem os dois, gerarImagem rejeita com
// codigo 'sem-config' e quem chama avisa honesto, sem inventar.

const { juntarComTeto, conferirContentLength, normalizarLimiteBytes, ehArquivoGrandeDemais } = require('../servicos/download-limitado'); // Teto durante o download

const MODELO = '@cf/black-forest-labs/flux-1-schnell';
const TIMEOUT_MS = 60000;
const LIMITE_BYTES_IMAGEM = 20 * 1024 * 1024; // Teto do corpo (binario ou JSON com base64)

// Valor colado no .env pode vir com espacos ou aspas envolventes
// ("valor" / 'valor'): limpa pra chave certa nao falhar por detalhe.
function limparValor(valor) {
  let v = String(valor || '').trim();
  while (v.length >= 2 &&
    ((v[0] === '"' && v[v.length - 1] === '"') ||
     (v[0] === "'" && v[v.length - 1] === "'"))) {
    v = v.slice(1, -1).trim();
  }
  return v;
}

function credenciais(env = process.env) {
  const accountId = limparValor(env.CLOUDFLARE_ACCOUNT_ID);
  const token = limparValor(env.CLOUDFLARE_API_TOKEN);
  return { accountId, token };
}

function configurada(env = process.env) {
  const { accountId, token } = credenciais(env);
  return Boolean(accountId && token);
}

function erroImagem(codigo, mensagem) {
  const e = new Error(mensagem);
  e.codigo = codigo;
  return e;
}

// Classifica a falha da API sem expor token nem corpo cru no log:
// cota do dia (429/Neurons), conteudo recusado (filtro do modelo)
// e o resto como erro generico.
function classificarErro(status, corpo) {
  const texto = JSON.stringify(corpo || {}).toLowerCase();
  if (status === 429 || /neuron|quota|rate limit|daily.*limit|limit.*exceeded/.test(texto)) {
    return erroImagem('cota', 'limite diario de imagens da Cloudflare atingido');
  }
  if (/safety|nsfw|content.*(policy|filter|moderation)|inappropriate|blocked/.test(texto)) {
    return erroImagem('recusado', 'conteudo recusado pelo filtro do modelo de imagem');
  }
  if (status === 401 || status === 403) {
    // Chave presente mas recusada nao e "falta configurar": avisa
    // diferente pra dona conferir o que colou (conta x token).
    return erroImagem('chave-recusada', 'token da Cloudflare recusado (permissao Workers AI?)');
  }
  return erroImagem('erro', 'Cloudflare Workers AI respondeu ' + status);
}

// Prompt -> { buffer, mimetype }. opcoes: { fetchImpl, env,
// timeoutMs } (fetchImpl e gancho de teste; producao usa fetch).
async function gerarImagem(prompt, opcoes = {}) {
  const descricao = String(prompt || '').trim().slice(0, 2048);
  if (!descricao) throw erroImagem('erro', 'imagem sem descricao');
  const { accountId, token } = credenciais(opcoes.env || process.env);
  if (!accountId || !token) {
    throw erroImagem('sem-config', 'CLOUDFLARE_ACCOUNT_ID/CLOUDFLARE_API_TOKEN nao configurados');
  }
  const buscar = opcoes.fetchImpl || fetch;
  const url = 'https://api.cloudflare.com/client/v4/accounts/' +
    encodeURIComponent(accountId) + '/ai/run/' + MODELO;
  let resposta;
  try {
    resposta = await buscar(url, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ prompt: descricao, steps: 4 }),
      signal: AbortSignal.timeout(opcoes.timeoutMs || TIMEOUT_MS)
    });
  } catch (e) {
    throw erroImagem('erro', 'falha de rede ao gerar imagem: ' + e.message);
  }

  const tipo = String((resposta.headers && resposta.headers.get &&
    resposta.headers.get('content-type')) || '');
  const limiteBytes = normalizarLimiteBytes(opcoes.limiteBytes, LIMITE_BYTES_IMAGEM);
  // Corpo em fluxo com teto (content-length + contador), nunca
  // arrayBuffer()/json() inteiro antes do limite. Sem body em fluxo
  // (mock antigo de teste), cai no metodo pronto conferindo o tamanho.
  async function lerCorpoComTeto() {
    conferirContentLength(resposta.headers, limiteBytes);
    if (resposta.body &&
        (typeof resposta.body[Symbol.asyncIterator] === 'function' ||
         typeof resposta.body.on === 'function')) {
      return juntarComTeto(resposta.body, limiteBytes);
    }
    if (typeof resposta.arrayBuffer === 'function') {
      return juntarComTeto(Buffer.from(await resposta.arrayBuffer()), limiteBytes);
    }
    if (typeof resposta.text === 'function') {
      return juntarComTeto(Buffer.from(await resposta.text(), 'utf8'), limiteBytes);
    }
    return null;
  }
  let corpoBuffer;
  try {
    corpoBuffer = await lerCorpoComTeto();
  } catch (e) {
    if (ehArquivoGrandeDemais(e)) {
      throw erroImagem('erro', 'imagem grande demais da Cloudflare (passa do limite)');
    }
    throw erroImagem('erro', 'falha de rede ao gerar imagem: ' + e.message);
  }
  // Alguns modelos devolvem a imagem binaria direto; o schnell
  // devolve JSON com result.image em base64. Aceita os dois.
  if (resposta.ok && tipo.startsWith('image/')) {
    const buffer = corpoBuffer || Buffer.alloc(0);
    if (!buffer.length) throw erroImagem('erro', 'imagem vazia da Cloudflare');
    return { buffer, mimetype: tipo.split(';')[0] };
  }

  let corpo = null;
  if (corpoBuffer && corpoBuffer.length) {
    try { corpo = JSON.parse(corpoBuffer.toString('utf8')); } catch {}
  } else if (typeof resposta.json === 'function') {
    try { corpo = await resposta.json(); } catch {}
  }
  if (!resposta.ok || !corpo || corpo.success === false) {
    throw classificarErro(resposta.status, corpo);
  }
  const base64 = corpo.result && corpo.result.image;
  if (!base64) throw erroImagem('erro', 'resposta da Cloudflare sem imagem');
  let buffer;
  try {
    buffer = await juntarComTeto(String(base64), limiteBytes);
  } catch (e) {
    if (ehArquivoGrandeDemais(e)) {
      throw erroImagem('erro', 'imagem grande demais da Cloudflare (passa do limite)');
    }
    throw e;
  }
  if (!buffer || !buffer.length) throw erroImagem('erro', 'imagem vazia da Cloudflare');
  // FLUX schnell entrega JPEG no base64; PNG se a assinatura disser.
  const mimetype = buffer[0] === 0x89 && buffer[1] === 0x50 ? 'image/png' : 'image/jpeg';
  return { buffer, mimetype };
}

module.exports = { gerarImagem, configurada, limparValor, MODELO, LIMITE_BYTES_IMAGEM };
