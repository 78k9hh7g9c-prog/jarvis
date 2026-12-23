// servicos/downloads.js
// Logica: baixar midias via apis/midia.js para pasta temporaria, entregar arquivos e apagar depois.
// Regras de link/pedido alinhadas com o fluxo de citacao como explicacao.
// Sem yt-dlp, sem ffmpeg e sem cobalt.

const fs = require('fs'); // Modulo nativo para manipulacao de arquivos e pastas
const path = require('path'); // Modulo nativo para montar caminhos de arquivos
const os = require('os'); // Modulo nativo para acessar o diretorio temporario do sistema
const { buscarMidia, extrairIdYouTube } = require('../apis/midia'); // Consulta a API de midia e extrai ID do YouTube
const { registrarErro } = require('./erros'); // Registra erros no console sem salvar em disco

const TIMEOUT_MS = Number(process.env.DOWNLOAD_TIMEOUT_MS || 30000); // Tempo limite de download por item em ms
const MAX_ALBUM_ITEMS = Number(process.env.MAX_ALBUM_ITEMS || 15); // Limite maximo de itens baixados em album/carrossel
const LIMPAR_TEMP = String(process.env.TEMP_CLEANUP_ENABLED || 'true').toLowerCase() !== 'false'; // Controla se arquivos temporarios serao apagados
const BASE_TEMP = path.join(os.tmpdir(), 'jarves-midia'); // Pasta base temporaria usada pelos downloads

// Remove um arquivo temporario especifico caso a limpeza esteja ativa e o arquivo exista
function apagarArquivo(caminho) {
  if (!LIMPAR_TEMP || !caminho) return; // Sai se a limpeza estiver desativada ou sem caminho
  try {
    if (fs.existsSync(caminho)) fs.unlinkSync(caminho); // Apaga o arquivo do disco
  } catch (e) {} // Ignora falhas ao tentar apagar arquivo temporario
}

// Remove recursivamente uma pasta temporaria inteira
function apagarPasta(pasta) {
  if (!LIMPAR_TEMP || !pasta) return; // Sai se a limpeza estiver desativada ou sem pasta
  try {
    if (fs.existsSync(pasta)) fs.rmSync(pasta, { recursive: true, force: true }); // Remove pasta e conteudos
  } catch (e) {} // Ignora falhas ao remover pasta temporaria
}

// Verifica se o texto contem pedido explicito para baixar midia
function temPedidoBaixar(texto) {
  const t = String(texto || '').toLowerCase(); // Normaliza o texto para minusculas
  return (
    /\b(baixa|baixar|baixe|baixem|download)\b/i.test(t) || // Detecta verbos/palavras de download
    t.includes('faz o download') // Detecta expressao equivalente a baixar
  );
}

// Extrai a primeira URL http/https removendo pontuacao final grudada
function acharLink(s) {
  const m = String(s || '').match(/https?:\/\/[^\s\)\]>"]+/i); // Busca URL no texto
  if (!m) return ''; // Retorna vazio se nao encontrar URL
  return m[0].replace(/[.,;!?\)\]"']+$/, ''); // Limpa pontuacao/aspas/parenteses no final da URL
}

// Decide qual link usar: URL isolada, link no pedido ou link no texto citado como apoio
function extrairLink(texto, textoCitado) {
  const limpo = String(texto || '').trim(); // Remove espacos nas pontas do texto principal
  const soLink = /^https?:\/\/[^\s\)\]>"]+$/i.test(limpo); // Verifica se a mensagem inteira e apenas uma URL
  if (soLink) return acharLink(limpo); // Se for so link, retorna ele direto
  if (!temPedidoBaixar(limpo)) return ''; // Sem pedido de baixar, nao extrai link para download
  return acharLink(limpo) || acharLink(textoCitado) || ''; // Prioriza link da mensagem atual, depois do citado
}

// Indica se a mensagem deve ser tratada como solicitacao de download
function ehPedidoDownload(texto, textoCitado) {
  const limpo = String(texto || '').trim(); // Normaliza espacos do texto principal
  if (!limpo && !textoCitado) return false; // Sem conteudo util, nao e pedido de download
  if (/^https?:\/\/[^\s\)\]>"]+$/i.test(limpo)) return true; // Mensagem contendo apenas link e aceita como pedido
  if (temPedidoBaixar(limpo)) {
    return Boolean(acharLink(limpo) || acharLink(textoCitado)); // Exige algum link disponivel no texto ou citacao
  }
  return false; // Caso contrario, nao e pedido de download
}

// Identifica se o usuario pediu audio/musica
function ehMusica(texto) {
  const t = String(texto || '').toLowerCase(); // Converte para minusculas
  return (
    /\b(musica|música|mp3|audio|áudio)\b/i.test(t) || // Procura termos ligados a audio/musica
    /\b(so o som|só o som|so a musica|só a música|so audio|só audio|so o audio|só o áudio)\b/i.test(t) // Procura pedidos explicitos apenas de som/audio
  );
}

// Identifica se o usuario pediu video ou se o link e de formato curto/video
function ehVideo(texto, link = '') {
  const t = String(texto || '').toLowerCase(); // Converte o texto para minusculas
  const temShortNaUrl = /youtube\.com\/shorts\//i.test(String(link || '')); // Checa se a URL e um YouTube Shorts
  return (
    /\b(video|vídeo|mp4|clipe|reel|reels|shorts)\b/i.test(t) || // Procura palavras-chave de video
    temShortNaUrl // Considera video quando a URL e Shorts
  );
}

// Define o tipo de midia desejado ('musica', 'video' ou 'ambiguo')
function decidirTipo(texto, link) {
  const musica = ehMusica(texto); // Verifica intencao de musica
  const video = ehVideo(texto, link); // Verifica intencao de video
  if (musica && !video) return 'musica'; // So musica -> retorna 'musica'
  if (video && !musica) return 'video'; // So video -> retorna 'video'
  if (musica && video) return 'ambiguo'; // Ambos pedidos juntos -> ambiguo
  if (extrairIdYouTube(link)) return 'ambiguo'; // Link do YouTube sem tipo explicito -> pede escolha
  return 'video'; // Padrao para outras midias sociais
}

// Detecta extensao do arquivo pela URL ou define padrao conforme o tipo de midia
function detectarExtensao(tipo, url = '') {
  const semQuery = String(url || '').split('?')[0]; // Remove parametros da query string da URL
  const match = semQuery.match(/\.([a-zA-Z0-9]{2,5})$/); // Tenta capturar extensao no final do caminho
  if (match && match[1]) return match[1].toLowerCase(); // Retorna extensao encontrada em minusculas

  const padrao = {
    musica: 'mp3', // Extensao padrao para musica
    video: 'mp4', // Extensao padrao para video
    image: 'jpg', // Extensao padrao para imagem
    gif: 'gif' // Extensao padrao para GIF
  };
  return padrao[tipo] || 'bin'; // Fallback generico caso nao haja correspondencia
}

// Gera identificador unico para a subpasta temporaria do download
function criarIdPasta() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`; // Combina timestamp e sufixo aleatorio
}

// Fluxo principal: valida pedido, consulta midia, baixa arquivos na pasta temporaria e retorna caminhos
async function processarDownload(texto, textoCitado) {
  if (!ehPedidoDownload(texto, textoCitado)) {
    return { erro: 'Sem pedido de baixar.' }; // Bloqueia se nao houver pedido valido de download
  }

  const link = extrairLink(texto, textoCitado); // Obtem a URL alvo
  if (!link) {
    return { erro: 'Sem link para baixar.' }; // Retorna erro se faltar link
  }

  const tipoPreferido = decidirTipo(texto, link); // Determina se quer musica, video ou se e ambiguo
  if (tipoPreferido === 'ambiguo') {
    return { precisaEscolha: true, link }; // Sinaliza ao chamador que precisa perguntar o formato
  }

  const pasta = path.join(BASE_TEMP, criarIdPasta()); // Cria caminho isolado para este download

  try {
    const resultado = await buscarMidia(link, tipoPreferido); // Busca metadados e URLs de midia via API
    const itensLimitados = (resultado.itens || []).slice(0, MAX_ALBUM_ITEMS); // Limita quantidade de itens

    if (!itensLimitados.length) {
      return { erro: 'Nao consegui baixar. Pede para minha dona checar o que houve.' }; // Sem itens retornados
    }

    fs.mkdirSync(pasta, { recursive: true }); // Garante a criacao da pasta temporaria
    const arquivos = []; // Lista dos arquivos salvos localmente

    for (let i = 0; i < itensLimitados.length; i++) {
      const item = itensLimitados[i]; // Item atual da midia
      const resp = await fetch(item.url, {
        signal: AbortSignal.timeout(TIMEOUT_MS) // Aplica timeout na requisicao de download do arquivo
      });

      if (!resp.ok) {
        throw new Error(`Falha ao baixar item ${i + 1} (HTTP ${resp.status})`); // Falha HTTP no download
      }

      const buffer = Buffer.from(await resp.arrayBuffer()); // Converte resposta binaria em Buffer Node.js
      const ext = item.extensao || detectarExtensao(item.tipo, item.url); // Resolve extensao do arquivo
      const caminho = path.join(pasta, `item-${i + 1}.${ext}`); // Caminho completo do arquivo temporario
      fs.writeFileSync(caminho, buffer); // Grava o arquivo na pasta temporaria

      arquivos.push({
        tipo: item.tipo,
        titulo: item.titulo || resultado.titulo || `midia-${i + 1}`,
        caminho,
        extensao: ext
      }); // Armazena metadados do arquivo salvo
    }

    const primeiro = arquivos[0]; // Referencia principal para envio imediato

    return {
      caminho: primeiro.caminho, // Caminho do primeiro arquivo baixado
      pasta, // Pasta temporaria para limpeza posterior
      tipo: resultado.tipo || primeiro.tipo, // Tipo geral ou do primeiro item
      titulo: resultado.titulo || primeiro.titulo, // Titulo da midia
      arquivos, // Todos os arquivos baixados
      totalOriginal: (resultado.itens || []).length, // Quantidade total encontrada antes do corte
      link // Link original processado
    };
  } catch (e) {
    registrarErro('downloads-processarDownload', e, { link, tipo: tipoPreferido }); // Registra erro no console
    apagarPasta(pasta); // Limpa pasta temporaria em caso de falha
    return { erro: 'Nao consegui baixar. Pede para minha dona checar o que houve.' }; // Mensagem generica de erro
  }
}

module.exports = {
  extrairLink,
  ehPedidoDownload,
  temPedidoBaixar,
  ehMusica,
  ehVideo,
  decidirTipo,
  processarDownload,
  apagarArquivo,
  apagarPasta
}; // Exporta funcoes publicas do servico de downloads
