// apis/midia/index.js
// Porta publica da midia: mesmos exports de quando era apis/midia.js.
// Por dentro: rapidapi.js (env/host/url/timeout), youtube.js
// (MP3/busca por nome) e social.js (link/extracao/tentativas).

const { registrarErro } = require('../../servicos/erros'); // Registra falhas de consulta de midia
const { normalizarHostRapidApi, normalizarUrlRapidApi } = require('./rapidapi');
const { resolverDestinoSocial, limparMemoriaFormatos, consultarMidiaSocial } = require('./social');
const {
  extrairIdYouTube,
  normalizarTipoMidia,
  consultarMp3YouTube,
  limparMemoriaBusca,
  buscarYoutubePorNome,
  resolverDestinoBusca,
  extrairResultadosBusca,
  formatarDuracao
} = require('./youtube');

// Roteia consulta de midia para MP3 do YouTube ou midia social com log de erro padronizado
async function buscarMidia(entrada, preferenciaTipo = '') {
  const videoId = extrairIdYouTube(entrada); // Verifica se entrada e video do YouTube
  if (videoId && (preferenciaTipo === 'musica' || preferenciaTipo === 'resumo')) {
    try {
      return await consultarMp3YouTube(videoId); // Audio MP3: resumo so precisa ouvir
    } catch (e) {
      registrarErro('midia-mp3', e, { videoId });
      if (preferenciaTipo !== 'resumo') throw e;
      // Resumo sem MP3: cai pra menor qualidade de video no social
      // (144p/240p/360p), nunca 720p/1080p.
    }
  }

  try {
    return await consultarMidiaSocial(entrada, preferenciaTipo); // Busca midia via endpoint social/plataforma
  } catch (eSocial) {
    registrarErro('midia-social', eSocial, { url: entrada, preferenciaTipo }); // Registra falha no servico de erros
    throw eSocial; // Repassa erro para camada chamadora
  }
}

module.exports = {
  extrairIdYouTube,
  normalizarTipoMidia,
  normalizarHostRapidApi,
  normalizarUrlRapidApi,
  resolverDestinoSocial,
  limparMemoriaFormatos,
  limparMemoriaBusca,
  consultarMp3YouTube,
  consultarMidiaSocial,
  buscarMidia,
  buscarYoutubePorNome,
  resolverDestinoBusca,
  extrairResultadosBusca,
  formatarDuracao
};
