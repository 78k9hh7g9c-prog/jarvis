// servicos/erros.js
// Registro centralizado de falhas do Jarvis.

function limparExtras(extras) {
  if (!extras || typeof extras !== 'object') return {};

  const limpo = {};

  for (const [chave, valor] of Object.entries(extras)) {
    const nome = chave.toLowerCase();

    if (
      nome.includes('key') ||
      nome.includes('token') ||
      nome.includes('authorization') ||
      nome.includes('senha') ||
      nome.includes('password')
    ) {
      limpo[chave] = '[oculto]';
    } else {
      limpo[chave] = valor;
    }
  }

  return limpo;
}

function registrarErro(contexto, erro, extras = {}) {
  try {
    const agora = new Date().toLocaleString('pt-BR', {
      timeZone: 'America/Recife'
    });

    const mensagem = erro && erro.message ? erro.message : String(erro || 'Erro desconhecido');
    const stack = erro && erro.stack ? erro.stack : '';

    console.error(
      '[ERRO] ' + agora +
      ' | ' + String(contexto || 'sem-contexto') +
      ' | ' + mensagem
    );

    const extrasLimpos = limparExtras(extras);
    if (Object.keys(extrasLimpos).length) {
      console.error('[ERRO extras]', extrasLimpos);
    }

    if (stack) {
      console.error(stack);
    }
  } catch (_) {
    console.error('[ERRO] Falha ao registrar erro em:', contexto);
  }
}

module.exports = {
  registrarErro,
  logErro: registrarErro,
  salvarErro: registrarErro
};
