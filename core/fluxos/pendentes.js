// core/fluxos/pendentes.js
// Pendentes: estado unico persistido, expiracao, chave e aviso de burla.

const crypto = require('crypto'); // Hash da chave de dedupe do aviso de burla (sem guardar JID)

function criarFluxoPendentes(deps) {
  const { pendenteExpirou, textoUtil, continuarResposta, responder, pvMod, errosMod, devePararContinuacao } = deps;
  const pendentes = new Map(); // Respostas longas aguardando continuacao por chat+remetente
  const pendentesDownload = new Map(); // Opcoes de download ou escolha de formato aguardando resposta
  const pendentesPV = new Map(); // Ofertas de continuar no PV aguardando aceite, por chat+remetente
  const pendentesFinanceiro = new Map(); // Esclarecimento de ticker com typo aguardando sim/nao/codigo
  const ultimosPV = new Map(); // Ultima continuacao enviada no PV, por chat+remetente (pra responder "o que voce mandou no PV?")
  const fiosPV = new Map(); // Fio grupo->PV por destino do PV (pessoa): citada/assunto/pedido, expira em 5h
  const EXPIRACAO_DOWNLOAD_MS = 5 * 60 * 60 * 1000; // Validade de 5 horas para escolha de download

  // Pendentes persistidos com a mesma base das memorias: restart nao apaga a
  // continuacao, e a varredura na subida limpa o que ja expirou.
  let armazemPendentes = null;
  try {
    const baseMemoria = require('../../memoria/base');
    armazemPendentes = baseMemoria.criarArmazemJson(baseMemoria.caminhoMemoria('pendentes.json'));
    const salvos = armazemPendentes.carregar();
    for (const [chave, valor] of Object.entries(salvos.pendentes || {})) {
      if (valor && !pendenteExpirou(valor)) definirPendente(pendentes, chave, valor);
    }
    for (const [chave, valor] of Object.entries(salvos.pendentesDownload || {})) {
      if (valor && !(valor.criadoEm && Date.now() - Number(valor.criadoEm) > EXPIRACAO_DOWNLOAD_MS)) {
        definirPendente(pendentesDownload, chave, valor);
      }
    }
    for (const [chave, valor] of Object.entries(salvos.pendentesPV || {})) {
      if (valor && !pendenteExpirou(valor)) definirPendente(pendentesPV, chave, valor);
    }
    for (const [chave, valor] of Object.entries(salvos.pendentesFinanceiro || {})) {
      if (valor && !pendenteExpirou(valor)) definirPendente(pendentesFinanceiro, chave, valor);
    }
    for (const [chave, valor] of Object.entries(salvos.ultimosPV || {})) {
      if (valor && !pendenteExpirou(valor)) definirPendente(ultimosPV, chave, valor);
    }
    for (const [chave, valor] of Object.entries(salvos.fiosPV || {})) {
      if (valor && !pendenteExpirou(valor)) definirPendente(fiosPV, chave, valor);
    }
  } catch (e) {
    console.error('[orquestrador] pendentes nao carregaram:', e.message);
  }

  // Aviso de tentativa de burla no PV da dona, com dedupe anti-spam: no
  // maximo 1 aviso por pessoa+chat numa janela de 6h. A chave guardada e
  // hash, nao JID. Isto nao e rate limit geral de conversa (item 8 fora).
  const JANELA_AVISO_BURLA_MS = 6 * 60 * 60 * 1000;
  let armazemAvisosBurla = null;
  try {
    const baseMemoria = require('../../memoria/base');
    armazemAvisosBurla = baseMemoria.criarArmazemJson(baseMemoria.caminhoMemoria('avisos-burla.json'));
  } catch (e) {
    console.error('[autoridade] avisos de burla nao carregaram:', e.message);
  }
  return { pendentes, pendentesDownload, pendentesPV, pendentesFinanceiro, ultimosPV, fiosPV, EXPIRACAO_DOWNLOAD_MS, salvarPendentes, avisoBurlaRecente, registrarAvisoBurla, definirPendente, apagarPendente, chavePendente, pendenteDownloadExpirou, interpretarEscolhaFormato, eSoNumero, temEsclarecimentoFinanceiroPara, tratarContinuacaoPendente };

function salvarPendentes() {
  if (!armazemPendentes) return;
  try {
    armazemPendentes.salvar({
      pendentes: Object.fromEntries(pendentes),
      pendentesDownload: Object.fromEntries(pendentesDownload),
      pendentesPV: Object.fromEntries(pendentesPV),
      pendentesFinanceiro: Object.fromEntries(pendentesFinanceiro),
      ultimosPV: Object.fromEntries(ultimosPV),
      fiosPV: Object.fromEntries(fiosPV),
      ultimaAtividade: Date.now()
    });
  } catch (e) {
    console.error('[orquestrador] pendentes nao salvaram:', e.message);
  }
}

function chaveAvisoBurla(dados) {
  return crypto.createHash('sha256')
    .update(String(dados.chatId || '') + '|' + String(dados.remetente || ''))
    .digest('hex');
}

function avisoBurlaRecente(dados) {
  if (!armazemAvisosBurla) return false;
  try {
    const salvos = armazemAvisosBurla.carregar();
    const quando = Number((salvos.avisos || {})[chaveAvisoBurla(dados)] || 0);
    return quando > 0 && (Date.now() - quando) < JANELA_AVISO_BURLA_MS;
  } catch {
    return false;
  }
}

function registrarAvisoBurla(dados) {
  if (!armazemAvisosBurla) return;
  try {
    const salvos = armazemAvisosBurla.carregar();
    const avisos = { ...(salvos.avisos || {}) };
    const agora = Date.now();
    for (const [chave, quando] of Object.entries(avisos)) {
      if (agora - Number(quando || 0) >= JANELA_AVISO_BURLA_MS) delete avisos[chave];
    }
    avisos[chaveAvisoBurla(dados)] = agora;
    const chaves = Object.keys(avisos);
    if (chaves.length > 200) {
      chaves.sort((a, b) => avisos[a] - avisos[b]);
      for (const chave of chaves.slice(0, chaves.length - 200)) delete avisos[chave];
    }
    armazemAvisosBurla.salvar({ avisos });
  } catch (e) {
    console.error('[autoridade] aviso de burla nao registrou:', e.message);
  }
}

function definirPendente(mapa, chave, valor) {
  mapa.set(chave, valor);
  salvarPendentes();
}

function apagarPendente(mapa, chave) {
  if (mapa.delete(chave)) salvarPendentes();
}

// Gera chave unica por chat e remetente para isolar estados pendentes
function chavePendente(dados) {
  return dados.chatId + '|' + dados.remetente; // Combina chatId e remetente
}

// Verifica se um pendente de download ultrapassou o limite de 5 horas
function pendenteDownloadExpirou(pendDl) {
  if (!pendDl || !pendDl.criadoEm) return false; // Sem carimbo nao expira
  return (Date.now() - Number(pendDl.criadoEm)) > EXPIRACAO_DOWNLOAD_MS; // Compara idade com 5h
}

// Interpreta escolha de formato ('musica' ou 'video') a partir de texto curto do usuario
function interpretarEscolhaFormato(texto) {
  const limpo = String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim(); // Normaliza texto sem acento e em minusculas
  if (!limpo) return ''; // Vazio nao define formato
  if (/\b(musica|mp3|audio|som)\b/.test(limpo) || /\bso\s+(o\s+)?(audio|som|musica)\b/.test(limpo)) {
    return 'musica'; // Formato audio/musica
  }
  if (/\b(video|mp4|clipe|reel|reels|shorts)\b/.test(limpo)) {
    return 'video'; // Formato video
  }
  return ''; // Nao corresponde a escolha de formato
}

// Verifica se o texto consiste apenas no numero 1, 2 ou 3
function eSoNumero(texto) {
  return /^[123]$/.test(String(texto || '').trim()); // Aceita somente digito 1, 2 ou 3
}

// Resposta ao esclarecimento de ticker ("sim", "nao", codigo certo) entra
// mesmo sem chamar o bot e mesmo sendo reacao curta ("Jarves, sim").
function temEsclarecimentoFinanceiroPara(dados) {
  if (!dados || !dados.ehGrupo) return false;
  const pendFin = pendentesFinanceiro.get(chavePendente(dados));
  if (!pendFin || pendenteExpirou(pendFin)) return false;
  const t = textoUtil.normalizar(dados.texto).replace(/\bjarv\w*\b/g, '').trim();
  return /^(sim|isso|esse|essa|pode|confirmo|nao|nunca|errado)$/.test(t) ||
    /^\s*[A-Za-z]{4}\d{1,2}\s*$/.test(String(dados.texto || ''));
}
async function tratarContinuacaoPendente(ctx) {
  let { sock, dados, msgOriginal, chave, pendente, concluirAmpulheta } = ctx;
    // Continua resposta longa anterior quando solicitado
    if (pendente && (dados.querContinuar || dados.mandaNoPV || dados.texto === '')) {
      try {
        const r = await continuarResposta(sock, dados, pendente, msgOriginal); // Avanca continuacao
        if (r.fim || r.expirado || r.parado || r.semPendente) apagarPendente(pendentes, chave); // Encerra pendente concluido
        else if (r.pendenteAtualizado) definirPendente(pendentes, chave, r.pendenteAtualizado); // Atualiza estado da continuacao
      } catch (e) {
        // PV sem destino/falha: avisa no grupo e pede pra chamar no PV.
        // Nunca cola a continuacao no grupo nem confirma envio falso.
        if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-continuacao-pv', e, { fatal: true });
        await responder(sock, dados, pvMod.MENSAGENS.falhaGrupo, msgOriginal);
      }
      await concluirAmpulheta(); // Finaliza ampulheta
      return true; 
    }

    // Interrompe continuacao pendente se o usuario pedir para parar
    if (devePararContinuacao && devePararContinuacao(dados.texto)) {
      apagarPendente(pendentes, chave); // Remove pendente ativo
      await concluirAmpulheta(); // Finaliza ampulheta
      return true; 
    }
  return false;
}

}

module.exports = { criarFluxoPendentes };
