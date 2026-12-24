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

function enfileirar(chatId, fn) {
  const id = chatId || 'geral';
  const anterior = filas.get(id) || Promise.resolve();
  const proxima = anterior.then(async () => {
    // A fila aguarda a tarefa real terminar. Antes, um Promise.race com
    // timeout liberava a proxima mensagem da mesma conversa enquanto a
    // anterior ainda rodava, gerando resposta duplicada/fora de ordem.
    // Agora o prazo so gera aviso no log; quem limita a espera sao os
    // timeouts de cada servico (Groq, downloads, busca).
    const aviso = setTimeout(() => {
      console.error('[fila] tarefa demorando mais que', TIMEOUT_MS, 'ms em', id, '- aguardando terminar');
    }, TIMEOUT_MS);
    try {
      return await fn();
    } catch (e) {
      console.error('[fila] erro', id, e);
      return null;
    } finally {
      clearTimeout(aviso);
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
