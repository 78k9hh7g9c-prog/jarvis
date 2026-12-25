// core/log-chamada.js
// Log de console minimamente util por chamada: onde, numero de telefone
// de quem chamou (nunca LID, nunca nome) e o tipo do pedido. Sem texto
// da mensagem, sem link inteiro/query e sem identificador de grupo.
// Erro da chamada fecha na mesma tela: [FIM] tipo | erro: motivo curto
// sanitizado | duracao. Erros internos entre CHAMADA e FIM carregam o
// contexto (tipo + numero) via AsyncLocalStorage, sem stack gigante.

const { AsyncLocalStorage } = require('async_hooks');

const contextoChamada = new AsyncLocalStorage();

function comContextoChamada(contexto, fn) {
  return contextoChamada.run(contexto || {}, fn);
}

function contextoAtual() {
  return contextoChamada.getStore() || null;
}

// Marca que a chamada falhou de verdade (resposta de falha ja enviada),
// mesmo sem excecao escapar do orquestrador.
function marcarErroFatal(motivo) {
  const ctx = contextoAtual();
  if (ctx && !ctx.motivoFatal) ctx.motivoFatal = sanitizarMotivoErro(motivo);
}

// Motivo curto e seguro: primeira linha, sem URL/query assinada, sem
// segredo/token, sem JID/LID e sem sequencia longa de digitos.
function sanitizarMotivoErro(erro) {
  let texto = String((erro && erro.message) || erro || 'erro desconhecido')
    .split('\n')[0]
    .replace(/https?:\/\/\S+/gi, '[link]')
    .replace(/\b[\w.+-]+@[\w.-]+\b/g, '[id]')
    .replace(/\b(bearer|token|api[_-]?key|authorization|senha|password|secret)\b\s*[:=]?\s*\S+/gi, '$1 [oculto]')
    .replace(/\b[A-Za-z0-9_-]{28,}\b/g, '[oculto]')
    .replace(/\d{9,}/g, '[numero]')
    .replace(/\s+/g, ' ')
    .trim();
  if (/timeout|timed out|aborted|aborterror/i.test(texto)) texto = 'timeout';
  else if (/\b429\b/.test(texto)) texto = 'limite da API (429)';
  if (!texto) texto = 'erro desconhecido';
  return texto.slice(0, 120).trim();
}

// Numero so sai de JID de telefone (@s.whatsapp.net). LID (@lid) e
// digito solto nunca viram "numero": sem telefone resolvido, o log diz
// "sem numero" em vez de cuspir o LID.
function numeroDeJidTelefone(jid) {
  const texto = String(jid || '').trim();
  const m = texto.match(/^(\d{7,15})(?::\d+)?@s\.whatsapp\.net$/i);
  return m ? m[1] : '';
}

function numeroDoRemetente(dados) {
  if (!dados) return '';
  const candidatos = [
    dados.remetente,
    dados.remetenteAlt,
    dados.participant,
    dados.participantAlt,
    dados.quem
  ];
  // No PV o chat e a propria pessoa; em grupo o chatId e o grupo, fora.
  if (!dados.ehGrupo) candidatos.push(dados.chatId);
  // pessoas[0] e o remetente (montarPessoas poe ele primeiro); os demais
  // sao citado/mencionados e nao entram.
  const primeira = Array.isArray(dados.pessoas) ? dados.pessoas[0] : null;
  if (primeira && Array.isArray(primeira.jids)) candidatos.push(...primeira.jids);
  for (const jid of candidatos) {
    const numero = numeroDeJidTelefone(jid);
    if (numero) return numero;
  }
  return '';
}

// Tipo e rotulo curto do nosso codigo, nunca trecho da mensagem: so
// letras, espacos, parenteses, barra e hifen, com teto de tamanho.
function sanitizarTipo(tipo) {
  const limpo = String(tipo || '')
    .replace(/[^A-Za-zÀ-ÿ ()/-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40)
    .trim();
  return limpo || 'conversa';
}

function formatarChamada(dados, tipo) {
  const onde = dados && dados.ehGrupo ? 'GRUPO' : 'PV';
  const numero = numeroDoRemetente(dados) || 'sem numero';
  return '[CHAMADA] ' + onde + ' | ' + numero + ' | ' + sanitizarTipo(tipo);
}

function formatarDuracao(ms) {
  const valor = Math.max(0, Number(ms) || 0);
  if (valor < 1000) return (valor / 1000).toFixed(1) + 's';
  return Math.round(valor / 1000) + 's';
}

function formatarFim(tipo, status, ms, motivo) {
  const estado = ['ok', 'erro', 'recusado'].includes(status) ? status : 'ok';
  const detalhe = estado === 'erro' ? ': ' + sanitizarMotivoErro(motivo) : '';
  return '[FIM] ' + sanitizarTipo(tipo) + ' | ' + estado + detalhe + ' | ' + formatarDuracao(ms);
}

module.exports = {
  numeroDeJidTelefone,
  numeroDoRemetente,
  sanitizarTipo,
  sanitizarMotivoErro,
  comContextoChamada,
  contextoAtual,
  marcarErroFatal,
  formatarChamada,
  formatarDuracao,
  formatarFim
};
