// core/regras/dona.js
// Logica: reconhecer a dona em qualquer formato, sem brecha de sufixo.
// WhatsApp entrega o remetente como JID de telefone
// (5581999999999@s.whatsapp.net, as vezes com :dispositivo) ou como
// LID (123456@lid); o formato alternativo da MESMA pessoa vem em
// participantAlt/remetenteAlt/remoteJidAlt (PV: remoteJid e o chat,
// remoteJidAlt e a outra forma dela; grupo: participant/Alt).
// Regras (brecha 1):
// - Telefone compara o numero INTEIRO normalizado (sem 00 e sem o
//   DDI 55 quando completo): sufixo igual nao basta, numero
//   estrangeiro terminando nos digitos dela nao vira dona.
// - LID so vale amarrado confirmado: ou igual ao DONA_LID
//   configurado, ou acompanhado na mesma mensagem do telefone
//   alternativo exato dela (a amarracao que o WhatsApp entrega).
//   LID nunca compara com numero de telefone, e telefone nunca
//   compara com DONA_LID.
// - JID de grupo/canal (@g.us, @newsletter, @broadcast) nunca e
//   remetente: ignorado. Em grupo, remoteJid/remoteJidAlt sao o
//   chat, nao quem enviou: tambem ignorados.
// Se nada estiver configurado no .env, retorna falso.

const config = require('../../config/dona'); // Importa identificadores e mensagens da dona

// Mantem apenas digitos numericos de uma string
function soDigitos(valor) {
  return String(valor || '').replace(/\D/g, '');
}

// Normaliza telefone removendo prefixo internacional 00 e codigo de
// pais 55 quando aplicavel (numero completo). O resto compara inteiro.
function normalizarNumero(valor) {
  let d = soDigitos(valor);
  if (d.startsWith('00')) d = d.slice(2); // Remove '00' inicial se houver
  if (d.startsWith('55') && d.length >= 12) d = d.slice(2); // Remove DDI '55' em numero completo
  return d;
}

// Telefone exato: inteiro normalizado igual dos dois lados.
function telefonesIguais(a, b) {
  if (!a || !b) return false;
  const na = normalizarNumero(a);
  const nb = normalizarNumero(b);
  return Boolean(na && nb && na === nb);
}

// Classifica um candidato: { tipo: 'telefone'|'lid', digitos } ou
// null (grupo/canal/vazio). Sem dominio, o nome do campo decide:
// lid/senderLid e LID; o resto e telefone (numero cru configurado).
function classificarCandidato(campo, valor) {
  const bruto = String(valor || '').trim();
  if (!bruto) return null;
  const arroba = bruto.lastIndexOf('@');
  const local = (arroba >= 0 ? bruto.slice(0, arroba) : bruto).split(':')[0];
  const dominio = arroba >= 0 ? bruto.slice(arroba + 1).toLowerCase() : '';
  const digitos = soDigitos(local);
  if (!digitos) return null;
  if (dominio === 'lid') return { tipo: 'lid', digitos };
  if (dominio === 's.whatsapp.net') return { tipo: 'telefone', digitos };
  if (dominio) return null; // @g.us/@newsletter/@broadcast: nao e pessoa
  if (campo === 'lid' || campo === 'senderLid') return { tipo: 'lid', digitos };
  return { tipo: 'telefone', digitos };
}

// Verifica se os dados da mensagem pertencem a dona configurada.
// So campos de quem ENVIOU (e a forma alternativa da mesma pessoa).
function ehDona(dados) {
  if (!dados) return false; // Sem dados, nunca e dona
  const campos = [
    'jid', 'remetente', 'participante', 'participant',
    'lid', 'senderLid', 'numero', 'phone',
    'remetenteAlt', 'participantAlt'
  ];
  // remoteJid/remoteJidAlt so sao a pessoa no PV; em grupo sao o chat.
  if (dados.ehGrupo !== true) campos.push('remoteJid', 'remoteJidAlt');

  const donaNumero = config.DONA_NUMERO || ''; // Numero cadastrado da dona
  const donaLid = soDigitos(String(config.DONA_LID || '').split('@')[0].split(':')[0]);

  for (const campo of campos) {
    const candidato = classificarCandidato(campo, dados[campo]);
    if (!candidato) continue;
    if (candidato.tipo === 'lid') {
      // LID amarrado confirmado via DONA_LID exato. Sem DONA_LID, o
      // LID so confirma pelo telefone alternativo exato ao lado
      // (campo Alt da mesma mensagem, conferido neste mesmo laco).
      if (donaLid && candidato.digitos === donaLid) return true;
    } else if (donaNumero && telefonesIguais(candidato.digitos, donaNumero)) {
      return true;
    }
  }
  return false;
}

module.exports = { ehDona };
