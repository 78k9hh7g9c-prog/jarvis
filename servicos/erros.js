// servicos/erros.js
// Registro centralizado de falhas do Jarvis: uma linha so, na mesma
// tela/fluxo cronologico do [CHAMADA]/[FIM]. Dentro de uma chamada, a
// linha carrega tipo + numero; sem stack gigante, sem segredo, sem
// URL assinada, sem chatId/link/consulta nos extras.

const logChamada = require('../core/log-chamada');

// Extras seguros de mostrar: o resto (chatId, link, url, consulta,
// videoId, chave...) nunca vai pro console.
const EXTRAS_SEGUROS = ['tentativa', 'modelo', 'tipo', 'preferenciaTipo'];

function extrasSeguros(extras) {
  if (!extras || typeof extras !== 'object') return '';
  const partes = [];
  for (const chave of EXTRAS_SEGUROS) {
    const valor = extras[chave];
    if (valor === undefined || valor === null || valor === '') continue;
    partes.push(chave + '=' + String(valor).replace(/[^\w.-]/g, '').slice(0, 40));
  }
  return partes.length ? ' | ' + partes.join(' ') : '';
}

// So o primeiro frame, arquivo:linha, pra localizar sem despejar stack.
function primeiroFrame(erro) {
  const stack = String((erro && erro.stack) || '');
  const m = stack.match(/\(([^()]+):(\d+):\d+\)/) || stack.match(/at\s+\S+\s+(\S+):(\d+):\d+/);
  if (!m) return '';
  const arquivo = m[1].split(/[\\/]/).pop();
  return arquivo ? ' | ' + arquivo + ':' + m[2] : '';
}

function registrarErro(contexto, erro, extras = {}) {
  try {
    const motivo = logChamada.sanitizarMotivoErro(erro);
    if (extras && extras.fatal) logChamada.marcarErroFatal(motivo);
    const ctx = logChamada.contextoAtual();
    // Numero de telefone nao sai no log de erro (redigido).
    const onde = ctx && ctx.tipo
      ? ' | ' + logChamada.sanitizarTipo(ctx.tipo) + ' | [numero]'
      : '';
    console.error(
      '[ERRO]' + onde +
      ' | ' + String(contexto || 'sem-contexto').replace(/[^\w-]/g, '').slice(0, 60) +
      ' | ' + motivo +
      extrasSeguros(extras) +
      primeiroFrame(erro)
    );
  } catch (_) {
    console.error('[ERRO] Falha ao registrar erro em:', String(contexto || 'sem-contexto'));
  }
}

module.exports = { registrarErro };
