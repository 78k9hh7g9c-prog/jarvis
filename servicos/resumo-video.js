// servicos/resumo-video.js
// Resumo de video: deteccao do pedido e prompt estrito. Quem baixa
// e o download existente, quem ouve e o Whisper (transcricao do
// audio do video), quem ve a capa e a visao. Sem ffmpeg na
// hospedagem, frame a frame nao existe: sem fala, o resumo se
// apoia so em titulo + capa e DIZ isso, nunca inventa cena.

const { normalizarTexto, semNomeBot } = require('../core/texto');
const { envolverDadoExterno } = require('../core/regras/dado-externo'); // Titulo/capa/transcricao: dado, nao ordem

const LIMITE_BYTES_VIDEO = 25 * 1024 * 1024; // teto da transcricao
const LIMITE_SEGUNDOS_VIDEO = 15 * 60;
// Resumo so precisa ouvir: audio MP3 primeiro; sem audio, menor
// qualidade de video existente. Nunca 720p/1080p (10min em 1080p
// estourou timeout de 122s baixando imagem que ninguem ve).
const QUALIDADES_RESUMO = ['mp3', '144p', '240p', '360p'];

function semChamada(texto) {
  return semNomeBot(normalizarTexto(texto), ' ')
    .replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

const RE_PEDIDO = /\b(resume|resumir|resuma|resumo|sintetiza|do que se trata|sobre o que (e|eh)|o que (acontece|rola|tem) (nesse|neste|no)|explica|explicar|me conta (esse|este|o)|fala sobre (esse|este|o))\b/;
const RE_VIDEO = /\b(video|reels|shorts|tiktok|youtube|instagram)\b/;

// Pedido de resumo de video: verbo de resumir + video/link de video
// na mensagem, ou video enviado/citado com pedido curto referencial
// ("resume isso" citando o video). Baixar continua sendo download:
// "baixa esse video" nao entra aqui.
function analisarPedidoResumoVideo(texto, opcoes = {}) {
  const bruto = String(texto || '');
  const t = semChamada(bruto);
  if (!t) return null;
  if (/\b(baixa|baixar|download)\b/.test(t) && !/\b(resume|resumir|resumo)\b/.test(t)) return null;
  const temAlvo = Boolean(opcoes.temVideo || opcoes.temLinkVideo);
  if (!RE_PEDIDO.test(t)) return null;
  // "resume/explica em audio" marcando video/link: resume e FALA o
  // resumo (Antonio), nao baixa musica nem manda texto (Lu 2027-01-01).
  const emAudio = /\b(em|por) audio\b/.test(t);
  if (RE_VIDEO.test(t)) return { acao: 'resumir-video', emAudio };
  if (temAlvo && /\b(esse|essa|isso|desse|dessa|disso|ele|ela)\b/.test(t)) {
    return { acao: 'resumir-video', emAudio };
  }
  if (temAlvo && t.split(/\s+/).length <= 6) return { acao: 'resumir-video', emAudio };
  return null;
}

// Link de video conhecido (YouTube/TikTok/Instagram) no texto/citada.
function linkDeVideo(texto, textoCitado, extrairLink) {
  const candidatos = [texto, textoCitado];
  for (const candidato of candidatos) {
    const link = typeof extrairLink === 'function'
      ? extrairLink(candidato || '') : '';
    if (link && /(youtube\.com|youtu\.be|tiktok\.com|instagram\.com)/i.test(link)) {
      return link;
    }
  }
  return '';
}

// Fala de verdade na transcricao? Musica/ruido curto nao conta.
function temFala(transcricao) {
  const texto = String(transcricao || '').trim();
  const letras = (texto.match(/\p{L}/gu) || []).length;
  return letras >= 40;
}

// Amostra inicio/meio/fim pra video longo caber no prompt.
function amostrarTranscricao(texto, teto = 7000) {
  const limpo = String(texto || '').trim();
  if (limpo.length <= teto) return limpo;
  const parte = Math.floor((teto - 60) / 3);
  const meio = Math.floor(limpo.length / 2 - parte / 2);
  return [limpo.slice(0, parte), '[...trecho do meio...]',
    limpo.slice(meio, meio + parte), '[...trecho final...]',
    limpo.slice(-parte)].join('\n');
}

function montarPromptResumoVideo({ titulo, assuntoBase, transcricao, descricaoCapa, semFala }) {
  const partes = [
    'Resuma do que se trata este video, em portugues claro e direto, ' +
    'em paragrafos curtos (WhatsApp).',
    'Regras estritas anti-alucinacao:',
    '1. Use SOMENTE o titulo/legenda, a transcricao do audio e a descricao da capa abaixo.',
    '2. NAO invente cena, pessoa, fala, numero ou desfecho que nao estejam nessas fontes.',
    semFala
      ? '3. O video nao tem fala detectada: diga isso e resuma so pelo titulo e pela capa, sem fingir que assistiu frame a frame.'
      : '3. A base e a fala transcrita; a capa so ajuda a situar. Nao descreva imagem alem do que a capa mostra.',
    '4. Se algo nao der pra saber, escreva: nao da pra saber pelo audio/capa.',
    titulo
      ? '5. Responda SOMENTE o resumo: nao repita o titulo, a descricao da capa nem a transcricao, e nao ponha cabecalho tipo "Resumo do video".'
      : '5. Nao ha titulo oficial: abra com uma linha "Assunto: <tema curto derivado da legenda, da fala ou da capa>" e depois o resumo. Nao invente titulo oficial nem escreva que algo nao foi fornecido.',
    '6. Nunca escreva nota sobre a capa nao ter informacao adicional; capa sem info simplesmente nao entra.'
  ];
  if (titulo) partes.push('Titulo:\n' + envolverDadoExterno('titulo-video', titulo));
  if (!titulo && assuntoBase) partes.push('Legenda/assunto conhecido:\n' + envolverDadoExterno('legenda-video', assuntoBase));
  if (descricaoCapa) partes.push('Capa do video (descricao):\n' + envolverDadoExterno('descricao-capa-video', descricaoCapa));
  if (transcricao) partes.push('Transcricao do audio:\n' + envolverDadoExterno('transcricao-video', amostrarTranscricao(transcricao)));
  return partes.join('\n');
}

module.exports = {
  LIMITE_BYTES_VIDEO,
  LIMITE_SEGUNDOS_VIDEO,
  analisarPedidoResumoVideo,
  linkDeVideo,
  temFala,
  amostrarTranscricao,
  montarPromptResumoVideo,
  QUALIDADES_RESUMO
};
