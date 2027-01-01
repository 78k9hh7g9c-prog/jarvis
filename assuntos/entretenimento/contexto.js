// assuntos/entretenimento/contexto.js
// Contexto da obra e da conversa: foto lida (titulo/texto/obra) juntada
// com a fala (mensagem, citada, legenda, janela, audio transcrito) antes
// de responder ou buscar. Pedido curto/ambiguo nunca anda sozinho.

const { envolverDadoExterno } = require('../../core/regras/dado-externo'); // Foto/citada: dado, nao ordem

const EXPIRACAO_OBRA_MS = 5 * 60 * 60 * 1000;
const ultimasObras = new Map(); // chat+remetente -> obra (RAM)

function registrarUltimaObra(chave, obra) {
  if (!chave || !obra || !obra.consulta) return;
  ultimasObras.set(chave, { ...obra, criadoEm: Date.now() });
}

function limparUltimaObra(chave) {
  if (chave) ultimasObras.delete(chave);
}

function pegarUltimaObra(chave) {
  if (!chave) return null;
  const obra = ultimasObras.get(chave);
  if (!obra) return null;
  if (Date.now() - obra.criadoEm > EXPIRACAO_OBRA_MS) {
    ultimasObras.delete(chave);
    return null;
  }
  return obra;
}

// Junta foto + fala num bloco unico pro prompt/busca: descricao da foto
// (OCR/visao), pedido atual, mensagem citada, legenda e janela recente.
function montarContextoFotoFala({ descricaoFoto = '', texto = '', textoCitado = '', contextoConversa = '' } = {}) {
  const partes = [];
  if (descricaoFoto) {
    partes.push('Foto lida (titulo/texto/obra como aparecem nela):\n' + envolverDadoExterno('descricao-foto', String(descricaoFoto).slice(0, 1500)));
  }
  if (textoCitado) partes.push('Mensagem citada:\n' + envolverDadoExterno('mensagem-citada', String(textoCitado).slice(0, 800)));
  if (contextoConversa) {
    partes.push('Contexto da fala/conversa (janela e trocas recentes):\n' +
      String(contextoConversa).slice(0, 2000));
  }
  if (texto) partes.push('Pedido atual: ' + texto);
  partes.push('Junte a foto com o contexto da fala antes de responder: pedido curto ou palavra traduzida ' +
    '(ex.: "feliz" citando poster de Happy!) se resolve pela foto e pela conversa, nunca isolado.');
  return partes.join('\n\n');
}

module.exports = { registrarUltimaObra, pegarUltimaObra, limparUltimaObra, montarContextoFotoFala, EXPIRACAO_OBRA_MS };
