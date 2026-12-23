// apis/registry.js
// Lógica: hub central de APIs.
// O orquestrador pergunta aqui qual API usar, não importa cada arquivo direto.
// Para criar API nova, só registrar aqui.

const busca = require('./busca');

const apis = {
  busca: {
    modulo: busca,
    descricao: 'Buscar música e vídeo no YouTube por nome',
    ativo: true
  }
};

function registrarApi(nome, modulo, descricao) {
  const chave = String(nome || '').toLowerCase().trim();
  if (!chave || !modulo) return false;
  apis[chave] = { modulo, descricao: descricao || '', ativo: true };
  return true;
}

function getApi(nome) {
  const chave = String(nome || '').toLowerCase().trim();
  const entrada = apis[chave];
  if (!entrada || !entrada.ativo) return null;
  return entrada.modulo;
}

function listarApis() {
  return Object.keys(apis).filter((k) => apis[k].ativo);
}

function estaAtiva(nome) {
  return !!getApi(nome);
}

module.exports = {
  apis,
  registrarApi,
  getApi,
  listarApis,
  estaAtiva
};
