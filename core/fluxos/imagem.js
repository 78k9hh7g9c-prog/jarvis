// core/fluxos/imagem.js
// Gerar imagem a pedido: "gera uma imagem de X", "desenha X".
// Grupo so chega aqui chamado (porta unica do orquestrador); PV
// sem chamar. Quem gera e a Cloudflare (apis/imagem.js); aqui
// mora o gatilho, a trava de abuso leve e o envio da foto.

const imagemApi = require('../../apis/imagem');
const formulaImagem = require('../../servicos/formula-imagem'); // Formula desenhada (LaTeX), nao IA generativa

// "Manda em formato de foto", "manda a formula em foto", "isso em
// imagem": quer a conta citada desenhada, nao imagem gerada nova.
function ehPedidoFotoFormula(textoNorm) {
  const t = String(textoNorm || '').trim();
  if (!/\b(foto|imagem)\b/.test(t)) return false;
  return /\b(formato de (foto|imagem)|em (foto|imagem)|como (foto|imagem)|foto da (formula|conta)|imagem da (formula|conta)|formula em (foto|imagem)|conta em (foto|imagem))\b/.test(t) ||
    /^(manda|envia|quero|faz|gera)( me)? (isso|essa|esse|a formula|a conta)? ?(em|como)? ?(foto|imagem)\b/.test(t);
}

const COOLDOWN_MS = 15000; // Uma imagem por vez por chat + respiro curto

// Detector sobre o texto normalizado (sem acento/caixa, nome do
// bot ja tirado por quem chama). Devolve { descricao } com o
// assunto, { descricao: '' } quando pediu imagem sem dizer de
// que, ou null quando nao e pedido de imagem. Pergunta sobre
// imagem ("como gerar imagem?") e conversa, nao gatilho.
function analisarPedidoImagem(textoNorm) {
  const t = String(textoNorm || '').trim();
  if (!t || /^(como|por que|porque|o que|qual|quando|onde)\b/.test(t)) return null;

  const comObjeto = t.match(
    /^(?:me )?(?:gera|gerar|cria|criar|faz|fazer|desenha|desenhar|ilustra|ilustrar|manda|mandar|quero|queria)\s+(?:uma?\s+)?(?:imagem|foto|desenho|ilustracao|arte)(?:\s+(?:de|do|da|dos|das|com|sobre)\s+(.+))?$/
  );
  if (comObjeto) return { descricao: (comObjeto[1] || '').trim() };

  // "desenha um gato de oculos" / "ilustra uma floresta a noite"
  const desenhaDireto = t.match(/^(?:me )?(?:desenha|desenhar|ilustra|ilustrar)\s+(?:uma?\s+)?(.+)$/);
  if (desenhaDireto) return { descricao: desenhaDireto[1].trim() };

  return null;
}

const MSG_SEM_CONFIG = 'Ainda não consigo gerar imagem: falta configurar a chave gratuita da Cloudflare na hospedagem. 🙄';
const MSG_CHAVE_RECUSADA = 'A chave da Cloudflare foi recusada. Confere se o Account ID e o token foram colados nos lugares certos no .env e reinicia. 🙄';
// Traducao do prompt enxuta: system de uma linha, sem
// personalidade/contexto/data (antes ia o prompt inteiro do bot).
const SYSTEM_TRADUCAO = 'Translate the image description to a short vivid English image prompt. Reply with the prompt only.';
const MSG_COTA = 'Bati no limite gratuito de imagens de hoje. Amanhã renova — tenta de novo depois. 🙄';
const MSG_RECUSADO = 'Essa imagem o filtro do modelo não deixou gerar. Tenta descrever de outro jeito. 🙄';
const MSG_ERRO = 'Não consegui gerar essa imagem agora. Tenta de novo daqui a pouco. 🙄';
const MSG_ESPERA = 'Calma, uma imagem por vez. 🙄';
const MSG_DE_QUE = 'Imagem de quê? Descreve aí que eu gero. 🙄';

function criarFluxoImagem(deps) {
  const { textoUtil, responder, salvarTrocaCurta } = deps;
  const gerar = deps.gerarImagem || imagemApi.gerarImagem;
  const configurada = deps.configurada ||
    (deps.gerarImagem ? () => true : imagemApi.configurada);
  const traduzirPrompt = deps.traduzirPrompt || null;
  const agora = deps.agora || Date.now;
  const porChat = new Map(); // chatId -> { gerando, ultimoFim }

  async function tratarImagem(ctx) {
    const { sock, dados, msgOriginal, concluirAmpulheta } = ctx;
    if (dados.temFoto || dados.temDocumento || dados.temAudio) return false;
    const semNome = textoUtil.semNomeBot(textoUtil.normalizar(dados.texto), '');

    // Foto da formula citada/ultima conta: desenha o LaTeX aqui
    // mesmo, zero modelo, nunca sugere Canva/app externo.
    if (ehPedidoFotoFormula(semNome)) {
      const latex = formulaImagem.formulaDaCitada(dados.textoCitado) ||
        formulaImagem.pegarUltimaFormula(dados.chatId);
      const imagem = latex ? formulaImagem.renderizarFormula(latex) : null;
      if (imagem) {
        await require('../../whatsapp/responder').enviarMidia(sock, dados.chatId,
          { image: imagem.png, mimetype: 'image/png' },
          msgOriginal ? { quoted: msgOriginal } : undefined);
        salvarTrocaCurta(dados, '[formula em imagem]');
        await concluirAmpulheta();
        return true;
      }
      if (dados.textoCitado || /formula|conta/.test(semNome)) {
        const aviso = 'Cita a conta que eu mando a fórmula desenhada em foto. 🙄';
        salvarTrocaCurta(dados, aviso);
        await responder(sock, dados, aviso, msgOriginal);
        await concluirAmpulheta();
        return true;
      }
    }

    const pedido = analisarPedidoImagem(semNome);
    if (!pedido) return false;

    const avisar = async (texto) => {
      salvarTrocaCurta(dados, texto);
      await responder(sock, dados, texto, msgOriginal);
      await concluirAmpulheta();
      return true;
    };

    if (!pedido.descricao) return avisar(MSG_DE_QUE);
    // Sem chave nem traduz prompt: avisa honesto, zero gasto.
    // Log so diz presente/ausente, nunca o valor.
    const temConfig = configurada();
    console.log('[imagem] cloudflare=' + (temConfig ? 'presente' : 'ausente'));
    if (!temConfig) return avisar(MSG_SEM_CONFIG);

    const estado = porChat.get(dados.chatId) || { gerando: false, ultimoFim: 0 };
    if (estado.gerando || agora() - estado.ultimoFim < COOLDOWN_MS) {
      return avisar(MSG_ESPERA);
    }
    estado.gerando = true;
    porChat.set(dados.chatId, estado);
    try {
      // O FLUX entende melhor em ingles: traduz/melhorar com o
      // modelo e gasto pequeno; se falhar, vai a descricao como
      // veio (o modelo ainda entende portugues razoavelmente).
      let prompt = pedido.descricao;
      if (traduzirPrompt) {
        try {
          const traduzido = String(await traduzirPrompt(pedido.descricao) || '').trim();
          if (traduzido) prompt = traduzido.slice(0, 2048);
        } catch {}
      }
      const { buffer, mimetype } = await gerar(prompt);
      const legenda = 'Aqui: ' + pedido.descricao.slice(0, 120) + ' 🎨';
      await require('../../whatsapp/responder').enviarMidia(sock, dados.chatId,
        { image: buffer, caption: legenda, mimetype },
        { quoted: msgOriginal });
      salvarTrocaCurta(dados, '[imagem gerada: ' + pedido.descricao.slice(0, 120) + ']');
      await concluirAmpulheta();
      return true;
    } catch (e) {
      const msg = e && e.codigo === 'sem-config' ? MSG_SEM_CONFIG
        : e && e.codigo === 'chave-recusada' ? MSG_CHAVE_RECUSADA
        : e && e.codigo === 'cota' ? MSG_COTA
        : e && e.codigo === 'recusado' ? MSG_RECUSADO
        : MSG_ERRO;
      return avisar(msg);
    } finally {
      estado.gerando = false;
      estado.ultimoFim = agora();
    }
  }

  return { tratarImagem };
}

module.exports = { criarFluxoImagem, analisarPedidoImagem, ehPedidoFotoFormula, COOLDOWN_MS, SYSTEM_TRADUCAO };
