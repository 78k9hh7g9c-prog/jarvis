// core/fluxos/envio.js
// Envio: reacao, midias baixadas, texto em partes e emoji reserva.

const fs = require('fs'); // Leitura de arquivos temporarios de midia antes do envio
const segmentos = require('../../linguagens/segmentos'); // Codigo/LaTeX protegidos
const { normalizarSemCorte } = require('../texto');

const EMOJI_RESERVA = [
  [/sinopse|serie|filme|temporada|episodio|elenco|anime/, '🎬', '🍿'],
  [/musica|cancao|album|banda|letra/, '🎶', '🎧'],
  [/conscienciologia|projeciologia|consciencia/, '🌙', '✨'],
  [/dinheiro|preco|cotacao|juros|inflacao|bolsa|investimento/, '💰', '📈'],
  [/ciencia|fisica|quimica|biologia|planeta|universo/, '🔭', '🧪'],
  [/aviso|alerta|risco|perigo|cuidado/, '⚠️', '🚨'],
  // Tema serio antes do humor: meme de guerra nao fecha com risada.
  [/guerra|bombardeio|morte|mortos|sofrimento|crise humanitaria|refugiados|genocidio|massacre|fome|destruicao/, '⚖️', '🕊️'],
  [/piada|engracado|humor|zoeira|meme/, '😆', '🤣']
];

function criarFluxoEnvio(deps) {
  const { pessoasUtil, errosMod, downloads, dividirTexto, enviarTextoUnico } = deps;
  return { aplicarEmojiReserva, reagirMensagem, enviarMidiasBaixadas, enviarTextoEmPartes };

// Emoji nunca desliga em silencio: se linguagens/invariantes nao
// carregarem (pasta ausente/quebrada no deploy), reserva deterministica
// coloca emoji so nas pontas, curto=1 e longo=2, fechamento diferente.
function aplicarEmojiReserva(texto, pergunta) {
  const limpo = String(texto || '').trim();
  if (!limpo) return limpo;
  const tema = normalizarSemCorte(String(pergunta || '') + ' ' + segmentos.textoForaProtegidos(limpo));
  const regra = EMOJI_RESERVA.find(([re]) => re.test(tema));
  const abertura = regra ? regra[1] : '💡';
  const fechamento = regra ? regra[2] : '✨';
  // Emoji so fora de codigo/LaTeX: interior de bloco protegido intacto.
  const semEmoji = segmentos.aplicarForaProtegidos(limpo, (parte) => parte
    .replace(/\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}(?:\uFE0F)?)*/gu, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ ([.,;:!?])/g, '$1')).trim();
  if (!semEmoji) return abertura;
  const longo = semEmoji.split(/\n\s*\n/).filter((x) => x.trim()).length >= 2 || semEmoji.length > 600;
  const comAbertura = semEmoji.startsWith('```')
    ? abertura + '\n\n' + semEmoji : abertura + ' ' + semEmoji;
  if (!longo) return comAbertura;
  return comAbertura.endsWith('```')
    ? comAbertura + '\n\n' + fechamento : comAbertura + ' ' + fechamento;
}
// Envia reacao na mensagem original sem interromper o fluxo em caso de falha
async function reagirMensagem(sock, msgOriginal, emoji) {
  try {
    if (!sock || !msgOriginal || !msgOriginal.key || !emoji) return; // Ignora quando faltam dados minimos
    await sock.sendMessage(msgOriginal.key.remoteJid, {
      react: { text: emoji, key: msgOriginal.key }
    }); // Envia emoji de reacao
  } catch {}
}

// Envia todos os arquivos baixados, cada um no tipo certo (foto como imagem,
// nao como video de 0 segundos; album/carrossel inteiro, em sequencia), e so
// limpa os temporarios depois de enviar todos.
async function enviarMidiasBaixadas(sock, dados, resDl, msgOriginal) {
  const arquivos = (Array.isArray(resDl.arquivos) && resDl.arquivos.length)
    ? resDl.arquivos
    : [{ caminho: resDl.caminho, tipo: resDl.tipo, titulo: resDl.titulo }]; // Fallback item unico
  let enviados = 0;
  let ultimoErro = null;
  try {
    for (let i = 0; i < arquivos.length; i++) {
      const arquivo = arquivos[i];
      try {
        const buffer = fs.readFileSync(arquivo.caminho); // Le arquivo baixado para memoria
        const tipo = arquivo.tipo || resDl.tipo;
        const legenda = i === 0 ? 'Aqui.' : undefined; // Legenda so no primeiro item
        const opcoes = i === 0 ? { quoted: msgOriginal } : undefined; // Cita so a primeira
        let conteudo;
        if (tipo === 'musica' || tipo === 'audio') {
          conteudo = { audio: buffer, mimetype: arquivo.mimetype || 'audio/mpeg' };
        } else if (tipo === 'image') {
          conteudo = { image: buffer, caption: legenda, mimetype: arquivo.mimetype || 'image/jpeg' };
        } else if (tipo === 'gif' && arquivo.mimetype !== 'video/mp4') {
          // GIF de verdade nao toca como video no WhatsApp; vai como documento
          conteudo = {
            document: buffer,
            mimetype: 'image/gif',
            fileName: 'gif.gif',
            caption: legenda
          };
        } else if (tipo === 'video' || tipo === 'gif') {
          conteudo = {
            video: buffer,
            caption: legenda,
            mimetype: arquivo.mimetype || 'video/mp4',
            gifPlayback: !!(arquivo.gif || tipo === 'gif') // MP4 de GIF toca em loop
          };
        } else {
          const nome = String(arquivo.titulo || 'arquivo').replace(/[^\wÀ-ÿ -]/g, '').trim().slice(0, 60) || 'arquivo';
          conteudo = {
            document: buffer,
            mimetype: arquivo.mimetype || 'application/octet-stream',
            fileName: nome + (arquivo.extensao ? '.' + arquivo.extensao : ''),
            caption: legenda
          };
        }
        if (conteudo.caption) {
          const legendaPreparada = await pessoasUtil.prepararTextoComMencoes(sock, conteudo.caption, dados);
          conteudo.caption = legendaPreparada.texto;
          if (legendaPreparada.mentions.length) conteudo.mentions = legendaPreparada.mentions;
        }
        await require('../../whatsapp/responder').enviarMidia(sock, dados.chatId, conteudo, opcoes);
        enviados++;
      } catch (e) {
        ultimoErro = e; // Um item falhar nao impede os outros do album
        if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-enviarMidia', e, { chatId: dados.chatId, fatal: true });
      }
    }
  } finally {
    if (downloads && downloads.apagarPasta) downloads.apagarPasta(resDl.pasta); // Limpa diretorio temporario
    else if (downloads && downloads.apagarArquivo) downloads.apagarArquivo(resDl.caminho); // Limpa arquivo temporario
  }
  if (!enviados) throw ultimoErro || new Error('Nao consegui enviar a midia baixada.');
  return enviados;
}
// Manda texto longo em partes sequenciais, sem repetir trecho e sem
// oferta de PV no meio (letra inteira vai de uma vez).
async function enviarTextoEmPartes(sock, dados, texto, msgOriginal) {
  const partes = dividirTexto(texto, 3500);
  for (let i = 0; i < partes.length; i++) {
    await enviarTextoUnico(sock, dados.chatId, partes[i], i === 0 ? msgOriginal : null, dados);
  }
}
}

module.exports = { criarFluxoEnvio };
