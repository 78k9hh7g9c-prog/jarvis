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

// Foto com pedido de refazer/editar (legenda ou citada): nao e
// descricao nem aula de ferramenta externa, e geracao. A visao
// descreve a foto em prompt enxuto, a mudanca pedida entra junto
// e o FLUX recria parecido (nao e edicao pixel a pixel).
function analisarPedidoRefazerFoto(textoNorm) {
  let t = String(textoNorm || '').trim();
  if (!t || /^(como|por que|porque|o que|qual|quando|onde|quem)\b/.test(t)) return null;
  const limpar = (resto) => String(resto || '').trim()
    .replace(/^(ele|ela|isso|essa foto|esta foto|a foto|na foto|nela|nele)\s+/, '').trim();

  // "sem mexer em nada mais, so coloca X" / "..., so o chapeu nele":
  // o resto depois da virgula e o pedido; sem resto, nao inventa.
  let m = t.match(/^sem (?:mexer|mudar) em (?:nada mais|mais nada|nada|outra coisa)\b[,\s]+(.+)$/);
  if (m) {
    const resto = m[1].trim();
    return analisarPedidoRefazerFoto(resto) ||
      (/^(?:so|somente|apenas)\s+.+/.test(resto)
        ? { mudanca: 'adiciona ' + resto.replace(/^(?:so|somente|apenas)\s+/, '') }
        : null);
  }

  // "so o chapeu de Papai Noel nele" / "so o chapeu, sem mexer em
  // nada mais": so X na foto e pedido de edicao, nao descricao.
  m = t.match(/^(?:so|somente|apenas)\s+(.+?)(?:\s+(?:nele|nela|nesse|nessa|neste|nesta)(?:\s+(?:foto|imagem|boneco|boneca|robo|personagem))?)?\s*(?:,?\s*sem (?:mexer|mudar) em (?:nada mais|mais nada|nada|outra coisa))?$/);
  if (m && (/\b(?:nele|nela|nesse|nessa|neste|nesta)\b/.test(t) ||
      /sem (?:mexer|mudar) em/.test(t)) &&
      !/^(?:coloca|bota|poe|adiciona|acrescenta|troca|tira|remove|deixa)\b/.test(m[1])) {
    return { mudanca: 'adiciona ' + m[1].trim() };
  }

  // "so coloca..." (print 19:35): o "so" nao pode esconder o verbo.
  const soPrefixo = /^(?:so|somente|apenas)\s+/.test(t);
  if (soPrefixo) t = t.replace(/^(?:so|somente|apenas)\s+/, '');

  m = t.match(/^(?:me )?(?:faz|fazer|gera|gerar|cria|criar|manda|mandar)(?: uma)? versao(?: dessa| desta| da foto| disso| dela| dele)?\s*(.*)$/);
  if (m) return { mudanca: limpar(m[1]) };
  m = t.match(/^(?:me )?(?:refaz|refazer|recria|recriar|edita|editar|muda|mudar|altera|alterar|transforma|transformar|reproduz|reproduzir)\s+(?:essa|esta|a|o)?\s*(?:foto|imagem|desenho|isso|ele|ela)?\s*(.*)$/);
  if (m) return { mudanca: limpar(m[1]) };
  m = t.match(/^(?:me )?(?:faz|fazer|gera|gerar|cria|criar|desenha|desenhar)\s+(?:ele|ela|isso)\s+((?:com|sem|de|vestido|vestida|usando)\s+.+)$/);
  if (m) return { mudanca: m[1].trim() };

  // "coloca/bota/poe/adiciona X nesse boneco sem mexer em nada
  // mais" (print 19:35): verbo de por + alvo na foto. A mudanca
  // sai limpa (verbo + objeto), sem o alvo nem o "sem mexer".
  m = t.match(/^(?:me )?(coloca|bota|poe|adiciona|acrescenta|troca|tira|remove|deixa)\s+(.+)$/);
  if (m) {
    const verbo = m[1];
    let objeto = m[2].trim()
      .replace(/\s*,?\s*sem (?:mexer|mudar) em (?:nada mais|mais nada|nada|outra coisa)\s*$/, '')
      .replace(/\s+(?:nesse|nessa|neste|nesta)\s+(?:foto|imagem|boneco|boneca|robo|personagem|ele|ela)\b.*$/, '')
      .replace(/\s+(?:na|no)\s+(?:foto|imagem|boneco|boneca|robo)\b.*$/, '')
      .replace(/\s+(?:nele|nela)\b.*$/, '')
      .trim();
    if (!objeto) return null;
    // "bota vermelha" e legenda descritiva, nao ordem: bota so
    // vira verbo com artigo, alvo na foto ou "so" na frente.
    if (verbo === 'bota' && !soPrefixo &&
        !/^(?:um|uma|o|a|os|as)\b/.test(objeto) &&
        !/\b(?:nele|nela|nesse|nessa|neste|nesta|na foto|na imagem|no boneco|na boneca|no robo)\b/.test(t)) {
      return null;
    }
    return { mudanca: verbo + ' ' + objeto };
  }
  return null;
}

// Pergunta enxuta pra visao: prompt de imagem em ingles, so o
// prompt, ja com a mudanca aplicada. Marcador PROMPT-IMAGEM faz
// servicos/foto.js nao colar instrucao de descricao por cima.
function montarPerguntaVisaoRefazer(mudanca) {
  return 'PROMPT-IMAGEM: Describe this image as one short vivid English ' +
    'image-generation prompt (max 80 words): subject, style, colors, ' +
    'composition, background. Preserve the image exactly: read any ' +
    'text, logo or letters visible (on the chest, clothing, signs or ' +
    'anywhere) and quote them exactly in the prompt, letter for ' +
    'letter; never replace, translate or invent text or a logo, and ' +
    'add no new text. Keep the same face, eyes and expression, the ' +
    'same clothing, pose, composition, colors, style and background' +
    (mudanca
      ? '. Apply ONLY this change and nothing else: "' + mudanca + '"'
      : ', changing nothing') +
    '. Reply with the prompt only, no explanation.';
}

// Trava: ele mesmo gera imagem, entao sugestao de ferramenta
// externa (DALL-E/Stable/Midjourney/Canva/Photoshop) e o falso
// "nao consigo editar/gerar" nunca saem. Conversa SOBRE a
// ferramenta (sem imperativo de uso) nao e cortada.
function removerSugestaoFerramentaExterna(texto) {
  const ferramenta = /dall[\s\u00b7.-]?e|stable diffusion|midjourney|canva|photoshop|gerador de imagens?/i;
  const imperativo = /\b(use|usa|utilize|tenta|experimenta|copia|cole|colar|gere|gerar|cria|criar|faz|fazer)\b|ferramentas? como/i;
  const falsoNaoConsigo = /n[a\u00e3]o (consigo|posso) (editar|gerar|criar|refazer|desenhar) (a |essa |uma )?(imagem|foto)/i;
  return String(texto || '').split(/\n\s*\n/).filter((paragrafo) =>
    !falsoNaoConsigo.test(paragrafo) &&
    !(ferramenta.test(paragrafo) && imperativo.test(paragrafo))).join('\n\n').trim();
}

// Trava: placeholder de imagem fingida ("[imagem gerada: ...]",
// print 19:35) nunca sai como se fosse foto. Se o modelo cair na
// conversa e fingir, o placeholder vira aviso honesto de que
// nenhuma imagem foi gerada ali e como pedir de verdade.
const AVISO_IMAGEM_NAO_GERADA = 'Não gerei imagem nenhuma aqui — manda a foto com "refaz com..." ou pede "desenha..." que eu gero de verdade. 🙄';
function removerImagemFingida(texto) {
  const original = String(texto || '');
  const placeholder = /\[\s*(?:imagem|foto|desenho|ilustracao|arte)\s+(?:gerada|gerado|criada|criado|editada|editado|refeita|refeito)\b[^\]]*\]|\[\s*(?:imagem|foto)\s*:[^\]]*\]/gi;
  if (!placeholder.test(original)) return original;
  return original.replace(placeholder, AVISO_IMAGEM_NAO_GERADA)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const COOLDOWN_MS = 15000; // Uma imagem por vez por chat + respiro curto

// Detector sobre o texto normalizado (sem acento/caixa, nome do
// bot ja tirado por quem chama). Devolve { descricao } com o
// assunto, { descricao: '' } quando pediu imagem sem dizer de
// que, ou null quando nao e pedido de imagem. Pergunta sobre
// imagem ("como gerar imagem?") e conversa, nao gatilho.
function analisarPedidoImagem(textoNorm) {
  // Voz fala natural: "pode gerar pra mim uma imagem... por
  // favor?" (print 19:58 caiu em recusa de fonte). Tira os
  // rodeios antes do gatilho, igual texto escrito.
  let t = String(textoNorm || '').trim()
    .replace(/\bpor favor\b/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(?:pode|consegue|conseguiria|da pra|daria pra)\s+/, '')
    .replace(/^quero que (?:voce|vc|tu)\s+/, '')
    .replace(/^(gera|gerar|cria|criar|faz|fazer|desenha|desenhar|ilustra|ilustrar|manda|mandar)\s+(?:pra mim|para mim|ai)\s+/, '$1 ')
    .replace(/\s+(?:pra mim|para mim)$/, '');
  if (!t || /^(como|por que|porque|o que|qual|quando|onde)\b/.test(t)) return null;

  const comObjeto = t.match(
    /^(?:me )?(?:gera|gerar|gere|cria|criar|crie|faz|fazer|faca|desenha|desenhar|desenhe|ilustra|ilustrar|manda|mandar|mande|quero|queria)\s+(?:uma?\s+)?(?:imagem|foto|desenho|ilustracao|arte)(?:\s+(?:de|do|da|dos|das|com|sobre)\s+|\s+)?(.+)?$/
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
const MSG_FOTO_ILEGIVEL = 'Não consegui ler essa foto pra refazer. Manda ela de novo? 🙄';

function criarFluxoImagem(deps) {
  const { textoUtil, responder, salvarTrocaCurta } = deps;
  const gerar = deps.gerarImagem || imagemApi.gerarImagem;
  const configurada = deps.configurada ||
    (deps.gerarImagem ? () => true : imagemApi.configurada);
  const traduzirPrompt = deps.traduzirPrompt || null;
  const descreverFotoPrompt = deps.descreverFotoPrompt || null;
  const pegarMsgFotoCitada = deps.pegarMsgFotoCitada || (() => null);
  const agora = deps.agora || Date.now;
  const porChat = new Map(); // chatId -> { gerando, ultimoFim }

  async function tratarImagem(ctx) {
    const { sock, dados, msgOriginal, concluirAmpulheta } = ctx;
    if (dados.temDocumento || dados.temAudio) return false;
    const semNome = textoUtil.semNomeBot(textoUtil.normalizar(dados.texto), '');
    // Foto (legenda ou citada) + refaz/edita/coloca X: geracao
    // aqui. Foto sem esse pedido segue pra conversa descrever.
    const msgFotoCitada = !dados.temFoto ? pegarMsgFotoCitada(msgOriginal) : null;
    const msgFoto = dados.temFoto ? msgOriginal : msgFotoCitada;
    const refazer = (dados.temFoto || dados.temFotoCitada || msgFotoCitada)
      ? analisarPedidoRefazerFoto(semNome) : null;
    if (dados.temFoto && !refazer) return false;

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

    const pedido = refazer
      ? { descricao: refazer.mudanca, refazer: true }
      : analisarPedidoImagem(semNome);
    if (!pedido) return false;

    const avisar = async (texto) => {
      salvarTrocaCurta(dados, texto);
      await responder(sock, dados, texto, msgOriginal);
      await concluirAmpulheta();
      return true;
    };

    if (!pedido.descricao && !pedido.refazer) return avisar(MSG_DE_QUE);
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
      if (pedido.refazer && descreverFotoPrompt && msgFoto) {
        // Visao le a foto e devolve o prompt enxuto ja com a
        // mudanca; foto ilegivel avisa honesto, sem gerar no chute.
        const daVisao = String(await descreverFotoPrompt(
          sock, msgFoto, pedido.descricao) || '').trim();
        if (!daVisao || /n[aã]o consegui (ler|descrever)/i.test(daVisao)) {
          return avisar(MSG_FOTO_ILEGIVEL);
        }
        prompt = daVisao.slice(0, 2048);
      } else if (traduzirPrompt && pedido.descricao) {
        try {
          const traduzido = String(await traduzirPrompt(pedido.descricao) || '').trim();
          if (traduzido) prompt = traduzido.slice(0, 2048);
        } catch {}
      }
      const { buffer, mimetype } = await gerar(prompt);
      const legenda = pedido.refazer
        ? 'Refiz parecido' + (pedido.descricao
            ? ': ' + pedido.descricao.slice(0, 100) : ' com a foto') + ' 🎨'
        : 'Aqui: ' + pedido.descricao.slice(0, 120) + ' 🎨';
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

module.exports = { criarFluxoImagem, analisarPedidoImagem, analisarPedidoRefazerFoto, montarPerguntaVisaoRefazer, removerSugestaoFerramentaExterna, removerImagemFingida, ehPedidoFotoFormula, COOLDOWN_MS, SYSTEM_TRADUCAO };
