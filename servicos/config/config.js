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

const donaNumero = pegar('DONA_NUMERO', true); // Número principal da dona (obrigatório)
const donaLid = pegar('DONA_LID', false); // LID da dona no WhatsApp (opcional)
const groqKey = pegar('GROQ_API_KEY', true); // Chave primária da API Groq (obrigatória)
const groqKey2 = pegar('GROQ_API_KEY_2', false); // Chave secundária da Groq para fallback (opcional)
const groqModel = pegar('GROQ_MODEL', false) || 'openai/gpt-oss-120b'; // Modelo padrão de texto da Groq
const geminiKey = pegar('GEMINI_API_KEY', false); // Chave da API Gemini (opcional)

// Lista de chaves Groq, sem vazio, para trocar sozinha quando a primeira travar
const groqKeys = [groqKey, groqKey2].filter(Boolean); // Filtra apenas chaves preenchidas

module.exports = {
  donaNumero,
  donaLid,
  groqKey,
  groqKey2,
  groqKeys,
  groqModel,
  geminiKey
}; // Exporta configurações carregadas
