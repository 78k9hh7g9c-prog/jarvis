// core/dona.js
// Lógica: reconhecer a dona em qualquer formato.
// WhatsApp entrega o remetente como JID, tipo 5581999999999@s.whatsapp.net,
// ou como LID, tipo 123456@lid. Os dois têm que ser comparados.
// Se o número estiver vazio no .env, ele retorna falso, nunca assume que é dona.

const config = require('../config/dona'); // Importa identificadores e mensagens da dona

// Mantém apenas dígitos numéricos de uma string
function soDigitos(valor) {
  return String(valor || '').replace(/\D/g, ''); // Remove caracteres não numéricos
}

// Normaliza telefone removendo prefixo internacional 00 e código de país 55 quando aplicável
function normalizarNumero(valor) {
  let d = soDigitos(valor); // Extrai apenas dígitos
  if (d.startsWith('00')) d = d.slice(2); // Remove '00' inicial se houver
  if (d.startsWith('55') && d.length >= 12) d = d.slice(2); // Remove DDI '55' do Brasil em números completos
  return d; // Retorna número normalizado
}

// Compara dois números/identificadores normalizados para verificar equivalência
function numerosIguais(a, b) {
  if (!a || !b) return false; // Falso se algum dos valores estiver vazio
  const na = normalizarNumero(a); // Normaliza primeiro valor
  const nb = normalizarNumero(b); // Normaliza segundo valor
  if (!na || !nb) return false; // Falso se normalização resultar vazia
  if (na === nb) return true; // Verdadeiro se forem idênticos
  if (na.endsWith(nb) || nb.endsWith(na)) return true; // Verdadeiro se um contém o sufixo do outro
  return false; // Caso contrário, não correspondem
}

// Extrai a parte anterior ao '@' de um JID ou LID
function tirarDominio(jid) {
  return String(jid || '').split('@')[0]; // Retorna identificador sem domínio WhatsApp
}

// Verifica se os dados da mensagem pertencem à dona configurada
function ehDona(dados) {
  if (!dados) return false; // Sem dados, nunca é dona
  const jid = dados.jid || dados.remetente || dados.participante || dados.remoteJid || ''; // Obtém JID do remetente
  const lid = dados.lid || dados.senderLid || ''; // Obtém LID do remetente
  const numero = dados.numero || dados.phone || ''; // Obtém número direto se informado

  const donaNumero = config.DONA_NUMERO || ''; // Número cadastrado da dona
  const donaLid = config.DONA_LID || ''; // LID cadastrado da dona

  if (lid && donaLid && tirarDominio(lid) === tirarDominio(donaLid)) return true; // Compara LID com LID
  if (lid && donaNumero && numerosIguais(tirarDominio(lid), donaNumero)) return true; // Compara LID com número
  if (jid && donaNumero && numerosIguais(tirarDominio(jid), donaNumero)) return true; // Compara JID com número
  if (numero && donaNumero && numerosIguais(numero, donaNumero)) return true; // Compara número explícito com número da dona
  if (jid && donaLid && tirarDominio(jid) === tirarDominio(donaLid)) return true; // Compara JID com LID

  return false; // Retorna falso se nenhum critério bater ou se não houver configuração
}

// Verifica se um JID corresponde ao próprio número do bot
function ehBot(jid, botJid) {
  const bot = botJid || config.BOT_NUMERO || ''; // Usa botJid passado ou fallback do config
  if (!jid || !bot) return false; // Retorna falso se faltar algum identificador
  return numerosIguais(tirarDominio(jid), tirarDominio(bot)); // Compara identificadores normalizados
}

module.exports = {
  ehDona,
  ehBot,
  normalizarNumero,
  numerosIguais
}; // Exporta funções de identificação
