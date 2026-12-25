// config/config.js
// Lógica: ler o .env e entregar arrumado para o resto do bot usar.
// Não tem chave escrita aqui dentro, só lê do process.env.
// Não tem lógica de dona aqui, dona.js fica em core/. Aqui é só configuração.

require('dotenv').config(); // Carrega variáveis do arquivo .env para process.env

// Lê uma variável do ambiente, remove espaços e avisa no console se faltar item obrigatório
function pegar(nome, obrigatorio) {
  const valor = String(process.env[nome] || '').trim(); // Obtém o valor como string sem espaços nas bordas
  if (obrigatorio && !valor) {
    console.log('Falta no .env: ' + nome); // Alerta ausência de variável obrigatória
  }
  return valor; // Retorna o valor encontrado ou string vazia
}

// Dona mora so em config/dona.js (uma fonte so, sem duplicar aqui).
const groqKey = pegar('GROQ_API_KEY', true); // Chave 1 da Groq (obrigatória); 2 e 3 o cliente em core/llm le do env
const groqModel = pegar('GROQ_MODEL', false) || 'openai/gpt-oss-120b'; // Modelo padrão de texto da Groq

module.exports = {
  groqKey,
  groqModel
}; // Exporta configurações carregadas
