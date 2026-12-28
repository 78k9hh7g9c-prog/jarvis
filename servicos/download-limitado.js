// servicos/download-limitado.js
// Teto de tamanho aplicado DURANTE o download de midia, num lugar so:
// content-length conferido antes de ler o corpo e contador por pedaco
// abortando assim que passa do limite (nunca baixa inteiro pra memoria
// pra so depois descobrir que era grande demais). Quem chama escolhe o
// limite do seu fluxo; aqui so mora a mecanica.

function erroArquivoGrandeDemais(limiteBytes, bytes) {
  const erro = new Error(
    'arquivo grande demais (limite de ' + limiteBytes + ' bytes' +
    (bytes ? ', passou de ' + bytes + ' bytes' : '') + ')');
  erro.code = 'arquivo_grande_demais';
  erro.motivo = 'arquivo_grande_demais';
  erro.limiteBytes = limiteBytes;
  if (bytes) erro.bytes = bytes;
  return erro;
}

function ehArquivoGrandeDemais(erro) {
  return Boolean(erro) &&
    (erro.code === 'arquivo_grande_demais' || erro.motivo === 'arquivo_grande_demais');
}

// Limite valido: numero positivo finito; qualquer outra coisa cai no padrao.
function normalizarLimiteBytes(limiteBytes, padrao) {
  const valor = Number(limiteBytes);
  return Number.isFinite(valor) && valor > 0 ? Math.floor(valor) : padrao;
}

function pedacoParaBuffer(pedaco) {
  if (Buffer.isBuffer(pedaco)) return pedaco;
  if (pedaco instanceof ArrayBuffer) return Buffer.from(pedaco);
  if (ArrayBuffer.isView(pedaco)) {
    return Buffer.from(pedaco.buffer, pedaco.byteOffset, pedaco.byteLength);
  }
  return Buffer.from(pedaco);
}

// Content-Length declarado maior que o teto: nem comeca a ler o corpo.
// Aceita Headers (fetch, com .get) ou objeto simples (http/https, chaves
// minusculas). Sem header ou valor invalido devolve null e quem decide
// e o contador durante a leitura. Com content-encoding o tamanho
// declarado e o comprimido, entao o chamador nao deve usar isto como
// teto do corpo ja descomprimido (o contador cobre esse caso).
function conferirContentLength(headers, limiteBytes) {
  if (!headers) return null;
  const bruto = typeof headers.get === 'function'
    ? headers.get('content-length')
    : headers['content-length'];
  if (bruto === null || bruto === undefined || bruto === '') return null;
  const declarado = Number(bruto);
  if (!Number.isFinite(declarado) || declarado < 0) return null;
  if (declarado > limiteBytes) throw erroArquivoGrandeDemais(limiteBytes, declarado);
  return declarado;
}

// Junta o dado baixado em Buffer respeitando o teto:
// - stream/async iterable (Baileys 'stream', corpo http, fetch): conta
//   pedaco a pedaco, nao guarda o pedaco que estoura e interrompe a
//   iteracao ao passar (o break cancela/destroi a fonte);
// - Buffer/Uint8Array ja pronto: confere o tamanho e rejeita se passar;
// - string base64: estima o tamanho decodificado antes de decodificar.
// Devolve null para dado ausente (quem chama decide a mensagem).
async function juntarComTeto(dado, limiteBytes) {
  if (dado === null || dado === undefined) return null;
  if (Buffer.isBuffer(dado) || ArrayBuffer.isView(dado) || dado instanceof ArrayBuffer) {
    const buffer = pedacoParaBuffer(dado);
    if (buffer.length > limiteBytes) {
      throw erroArquivoGrandeDemais(limiteBytes, buffer.length);
    }
    return buffer;
  }
  if (typeof dado === 'string') {
    const limpo = dado.replace(/\s+/g, '');
    const preenchimento = limpo.endsWith('==') ? 2 : limpo.endsWith('=') ? 1 : 0;
    const estimado = Math.floor(limpo.length / 4) * 3 - preenchimento;
    if (estimado > limiteBytes) throw erroArquivoGrandeDemais(limiteBytes, estimado);
    const buffer = Buffer.from(limpo, 'base64');
    if (buffer.length > limiteBytes) {
      throw erroArquivoGrandeDemais(limiteBytes, buffer.length);
    }
    return buffer;
  }
  if (dado.data && (Buffer.isBuffer(dado.data) || ArrayBuffer.isView(dado.data))) {
    return juntarComTeto(dado.data, limiteBytes);
  }
  if (typeof dado[Symbol.asyncIterator] === 'function' ||
      typeof dado[Symbol.iterator] === 'function') {
    const partes = [];
    let total = 0;
    let estourou = 0;
    for await (const pedaco of dado) {
      const parte = pedacoParaBuffer(pedaco);
      total += parte.length;
      if (total > limiteBytes) {
        estourou = total; // Nao guarda o pedaco que estourou
        break; // Interrompe a fonte: nao baixa o resto
      }
      partes.push(parte);
    }
    if (estourou) throw erroArquivoGrandeDemais(limiteBytes, estourou);
    return Buffer.concat(partes, total);
  }
  return null;
}

module.exports = {
  erroArquivoGrandeDemais,
  ehArquivoGrandeDemais,
  normalizarLimiteBytes,
  conferirContentLength,
  juntarComTeto
};
