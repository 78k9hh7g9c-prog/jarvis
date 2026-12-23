// servicos/fila.js - teste sem erros.js
const filas = new Map();
const jaVistos = new Set();
const TIMEOUT_MS = 300000;

function jaProcessou(messageId) {
  if (!messageId) return false;
  if (jaVistos.has(messageId)) return true;
  jaVistos.add(messageId);
  setTimeout(() => jaVistos.delete(messageId), TIMEOUT_MS);
  return false;
}

function comTimeout(promessa, ms) {
  return Promise.race([
    promessa,
    new Promise((_, rejeitar) => setTimeout(() => rejeitar(new Error('timeout da fila')), ms))
  ]);
}

function enfileirar(chatId, fn) {
  const id = chatId || 'geral';
  const anterior = filas.get(id) || Promise.resolve();
  const proxima = anterior.then(async () => {
    try {
      return await comTimeout(fn(), TIMEOUT_MS);
    } catch (e) {
      console.error('[fila] erro', id, e);
      return null;
    }
  });
  filas.set(id, proxima);
  proxima.finally(() => {
    if (filas.get(id) === proxima) filas.delete(id);
  });
  return proxima;
}

function tamanhoFila(chatId) {
  return filas.has(chatId || 'geral') ? 1 : 0;
}

module.exports = { enfileirar, jaProcessou, tamanhoFila };
