// servicos/audio.js
// Pacote de audio: pedidos sobre o audio citado/legenda (transcrever,
// resumir, traduzir), continuacao da musica identificada e comando de
// voz. So deteccao/limites aqui; quem ouve e o Whisper (servicos/letra)
// e quem responde e o orquestrador.

const LIMITE_BYTES_AUDIO = 25 * 1024 * 1024; // Teto de upload da transcricao
const LIMITE_SEGUNDOS_AUDIO = 15 * 60; // Transcrever/resumir/traduzir
const LIMITE_SEGUNDOS_VOZ = 60; // Comando/pergunta por voz e curto
const { normalizarTexto, semNomeBot, NOME_BOT_COM_DIGITOS } = require('../core/texto'); // Nome do bot mora em core/texto.js

function semChamada(texto) {
  return semNomeBot(normalizarTexto(texto), ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Pedido sobre ESTE audio: "transcreve esse audio", "resume esse
// audio", "traduz esse audio pra portugues", legenda "transcreve ai".
// Exige referencia ao audio (ou verbo solto curto): "resume isso ai"
// sem audio citado continua sendo resumo de estudo/link.
function analisarPedidoAudio(texto, temAlvoAudio) {
  const t = semChamada(texto);
  if (!t) return null;
  const refereAudio = /\b(audio|som|voz|musica)\b/.test(t) ||
    (temAlvoAudio && /\b(esse|essa|isso|desse|dessa|disso|ele|ela)\b/.test(t));
  let acao = '';
  if (/\b(transcreve|transcrever|transcricao|escreve|escrever)\b/.test(t)) acao = 'transcrever';
  else if (/\b(resume|resumir|resuma|resumo|sintetiza|sintese)\b/.test(t)) acao = 'resumir';
  else if (/\b(traduz|traduzir|traduzida|traduzido|traducao)\b/.test(t) ||
      /\b(pra|para|em)\s+portugues\b/.test(t)) acao = 'traduzir';
  if (!acao) return null;
  const curto = t.split(/\s+/).filter(Boolean).length <= 6;
  if (!refereAudio && !(temAlvoAudio && curto)) return null;
  // "transcreve a letra de X" / "traduz a letra de X" e letra por nome,
  // nao o audio citado -- a menos que aponte pra esta musica/audio.
  if (/\bletra\b/.test(t) && !/\b(essa|dessa|esse|desse)\b/.test(t)) return null;
  return { acao };
}

// Continuacao da musica recem-identificada: "manda a letra", "letra
// dela", "transcreve essa musica", "baixa ela", "manda o mp3 dela",
// "traduz ela". So referencial: nome explicito de outra musica nao
// entra (quem chama confere o nome limpo vazio).
function analisarContinuacaoMusica(texto) {
  const t = semChamada(texto);
  if (!t) return null;
  const referencial = /\b(ela|essa|dessa|isso|disso|musica|mp3)\b/.test(t) ||
    /^(manda|pega|baixa|traduz|transcreve|letra)\b/.test(t);
  if (!referencial) return null;
  if (/\b(traduz|traduzir|traduzida|traducao)\b/.test(t) ||
      /\b(pra|para|em)\s+portugues\b/.test(t)) {
    return { acao: 'traduzir', querTraducao: true };
  }
  if (/\bletra\b/.test(t) || /\b(transcreve|transcrever|transcricao)\b/.test(t)) {
    return { acao: 'letra', querTraducao: false };
  }
  if (/\b(baixa|baixar|baixe|manda|mandar|pega|pegar|quero)\b/.test(t) &&
      /\b(ela|essa|dessa|musica|mp3|audio)\b/.test(t)) {
    return { acao: 'baixar', querTraducao: false };
  }
  return null;
}

// Comando/pergunta por voz: so conta se a transcricao COMECA chamando
// ele ("Jarves, quanto e...?", "ei Jarves baixa..."). Mencao no meio
// da conversa alheia ("falei pro Jarves ontem") nao dispara nada.
function extrairComandoVoz(transcricao) {
  const bruto = String(transcricao || '').replace(/\s+/g, ' ').trim();
  if (!bruto) return '';
  const m = bruto.match(new RegExp(String.raw`^(?:ei|oi|ola|opa|entao)?[\s,!:.-]*${NOME_BOT_COM_DIGITOS}[\s,!:.-]+(.+)$`, 'i')) ||
    bruto.match(new RegExp(String.raw`^(?:ei|oi|ola|opa|entao)?[\s,!:.-]*${NOME_BOT_COM_DIGITOS}[\s,!:.-]*$`, 'i'));
  if (!m) return '';
  const resto = String(m[1] || '').trim();
  return resto || 'oi';
}

function chamaJarves(transcricao) {
  return Boolean(extrairComandoVoz(transcricao));
}

// Limite honesto antes de baixar/transcrever: tamanho e duracao
// conhecidos. Sem duracao (documento), o tamanho decide.
function conferirLimitesAudio({ bytes, segundos, limiteSegundos } = {}) {
  const tetoSegundos = limiteSegundos || LIMITE_SEGUNDOS_AUDIO;
  if (bytes && bytes > LIMITE_BYTES_AUDIO) {
    return { ok: false, motivo: 'tamanho', aviso: 'Esse áudio é grande demais pra eu ouvir (passa de 25 MB). Manda um trecho menor. 🙄' };
  }
  if (segundos && segundos > tetoSegundos) {
    const minutos = Math.round(tetoSegundos / 60);
    return { ok: false, motivo: 'duracao', aviso: 'Esse áudio é longo demais pra eu ouvir (passa de ' + minutos + ' min). Manda um trecho menor. 🙄' };
  }
  return { ok: true };
}

module.exports = {
  LIMITE_BYTES_AUDIO,
  LIMITE_SEGUNDOS_AUDIO,
  LIMITE_SEGUNDOS_VOZ,
  analisarPedidoAudio,
  analisarContinuacaoMusica,
  extrairComandoVoz,
  chamaJarves,
  conferirLimitesAudio
};
