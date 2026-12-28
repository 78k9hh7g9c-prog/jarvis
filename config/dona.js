// config/dona.js
// Lógica: só existe uma dona. Todo o resto do bot pergunta aqui quem é ela.
// Não tem número fixo dentro do código, vem do .env para não vazar.

try { require('dotenv').config(); } catch {} // Garante .env lido mesmo fora do config.js

module.exports = {
  DONA_NUMERO: process.env.DONA_NUMERO || '', // Número completo da dona (com DDI/DDD) vindo do .env; comparação é do número inteiro
  DONA_LID: process.env.DONA_LID || '', // LID da dona vindo do .env (só dígitos ou com @lid); sem ele, LID só confirma pelo telefone alternativo exato na mesma mensagem
  DONA_NOME: process.env.DONA_NOME || 'Luares', // Como a dona é citada nas conversas
  DONA_APELIDOS: process.env.DONA_APELIDOS || 'Lu', // Apelidos da dona, separados por virgula
  BOT_NUMERO: process.env.BOT_NUMERO || '', // Número do bot vindo do .env
  MENSAGEM_SEM_PERMISSAO: "Só minha dona pode mexer na memória", // Mensagem quando não-dona tenta alterar memória
  MENSAGEM_AGENDAR_NEGADO: "Só minha dona pode agendar, pede pra ela" // Mensagem quando não-dona tenta agendar
}; // Exporta configurações e mensagens da dona
