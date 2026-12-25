// core/orquestrador.js
// Porteio central do bot: recebe a mensagem limpa, aplica travas/pendentes e roteia para o fluxo adequado.

const fs = require('fs'); // Leitura de arquivos temporarios de midia antes do envio
const crypto = require('crypto'); // Hash da chave de dedupe do aviso de burla (sem guardar JID)
const { responder, continuarResposta, enviarTextoUnico, dividirTexto, pendenteExpirou, ehCorrecao, extrairCorrecao, devePararContinuacao } = require('../whatsapp/responder'); // Funcoes de resposta e continuacao no WhatsApp
const llm = require('./llm'); // Camada principal de geracao de texto via LLM

// Carrega modulo opcional sem quebrar o fluxo, mas sem engolir o erro em
// silencio: modulo que existe e quebrou aparece no log do servidor.
const modulosCarregados = [];
const modulosFalharam = [];
function tentarCarregar(caminho) {
  try {
    const mod = require(caminho);
    modulosCarregados.push(caminho);
    return mod;
  } catch (e) {
    modulosFalharam.push(caminho);
    console.error('[orquestrador] modulo nao carregou:', caminho, '-', e.message);
    return null;
  }
}

const textoUtil = require('./texto'); // Normalizar/opiniao compartilhados
const luaresMod = require('./regras/luares'); // Luares (dona) x lua/luar (astro)
const autoridade = require('./regras/autoridade'); // Recado da dona nao e autorizacao; interno barrado antes do LLM
const identidade = require('./regras/identidade'); // Verdade sobre quem ele e; acusacao confere, nao se defende no automatico
const pvMod = require('./conversa/pv'); // Continuar no PV de verdade: pedido, aceite, recusa, oferta
const boasVindas = require('./conversa/boas-vindas'); // Cartinha manual de boas-vindas (texto da dona)
const pessoasUtil = require('../whatsapp/pessoas'); // Nome de exibicao e mencoes
const logChamada = require('./log-chamada'); // Log de console: numero + tipo, sem texto/link
const obraMod = require('../assuntos/entretenimento');
const pistas = require('./pistas'); // Porta de saida factual + cache de assunto
const contratoMod = require('./contrato'); // Contrato unico: tipo/formato/orcamento/completude
const assuntosMod = require('../assuntos'); // Pastas de assuntos: fonte principal/precisao por tema
const segmentos = require('../linguagens/segmentos'); // Codigo/LaTeX protegidos
const cacheAssunto = pistas.criarCacheAssunto(); // Base factual por chat+remetente (horas) // Obra/fontes/contexto: foto citada + fala, TVMaze/AniList/TMDB, base factual

const travas = tentarCarregar('./regras/travas'); // Limpeza e travas de permissao/formato
const invariantesMod = tentarCarregar('./regras/invariantes'); // Trava final de formato, base, contradicoes e links
const donaMod = tentarCarregar('./regras/dona'); // Identificacao da dona do bot
const donaConfig = tentarCarregar('../config/dona'); // Mensagens padrao de permissao
const nonGoals = tentarCarregar('./regras/fora-de-escopo'); // Bloqueio de pedidos fora do escopo
const fotoServico = tentarCarregar('../servicos/foto'); // Leitura visual de imagem via Groq Vision
const resumoEstudoMod = tentarCarregar('../servicos/resumo-estudo'); // Leitura e resumo estrito de estudo/link
const refinadorMod = tentarCarregar('./conversa/refinador'); // Refinamento anti-alucinacao (ate 3 trechos, max 5000 chars)
const errosMod = tentarCarregar('../servicos/erros'); // Registro centralizado de falhas
const curta = tentarCarregar('../memoria/curta'); // Janela situacional + trocas com o bot
const fatos = tentarCarregar('../memoria/fatos'); // Dono da verdade e da disputa
const temas = tentarCarregar('../memoria/temas'); // Apresentacao por tema de fatos aprovados
const downloads = tentarCarregar('../servicos/downloads'); // Execucao e limpeza de downloads
const letraMod = tentarCarregar('../servicos/letra'); // Letra por nome: transcreve internamente, manda so texto
const identificarMod = tentarCarregar('../servicos/identificar-musica'); // "Que musica e essa?" no audio: Shazam + fallback pela letra
const audioMod = tentarCarregar('../servicos/audio'); // Transcrever/resumir/traduzir audio, continuacao e comando de voz
const buscaMidia = tentarCarregar('../servicos/busca-midia'); // Busca de midia p/ download (musica/video por nome)
const buscaFactual = tentarCarregar('../assuntos/busca-factual'); // Busca factual: pasta do assunto -> fontes gerais
const busca = (buscaMidia || buscaFactual) ? { ...(buscaMidia || {}), ...(buscaFactual || {}) } : null; // Visao unica p/ os fluxos
const financeiro = tentarCarregar('../assuntos/financeiro'); // Cotacao/economia estruturada (brapi, Twelve, CoinGecko, BCB)
const linguagensMod = tentarCarregar('../linguagens'); // Resolucao e pos-ajuste de linguagem

// Subida visivel no console da hospedagem: quais modulos opcionais
// carregaram e quais falharam (so nomes de caminho, sem segredo/numero).
console.log('[modulos] carregados: ' + modulosCarregados.join(', ') +
  ' | falharam: ' + (modulosFalharam.length ? modulosFalharam.join(', ') : 'nenhum'));

// Emoji nunca desliga em silencio: se linguagens/invariantes nao
// carregarem (pasta ausente/quebrada no deploy), reserva deterministica
// coloca emoji so nas pontas, curto=1 e longo=2, fechamento diferente.
const EMOJI_RESERVA = [
  [/sinopse|serie|filme|temporada|episodio|elenco|anime/, '🎬', '🍿'],
  [/musica|cancao|album|banda|letra/, '🎶', '🎧'],
  [/conscienciologia|projeciologia|consciencia/, '🌙', '✨'],
  [/dinheiro|preco|cotacao|juros|inflacao|bolsa|investimento/, '💰', '📈'],
  [/ciencia|fisica|quimica|biologia|planeta|universo/, '🔭', '🧪'],
  [/aviso|alerta|risco|perigo|cuidado/, '⚠️', '🚨'],
  [/piada|engracado|humor|zoeira|meme/, '😆', '🤣']
];
function aplicarEmojiReserva(texto, pergunta) {
  const limpo = String(texto || '').trim();
  if (!limpo) return limpo;
  const tema = (String(pergunta || '') + ' ' + segmentos.textoForaProtegidos(limpo))
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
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

// Reforco da regra de precisao que mora na personalidade: repetida
// perto do fim do prompt, depois do material e antes da diretriz de
// linguagem, porque recencia pesa mais que system distante.
const REGRA_PRECISAO_TERMOS = '\n[Precisao de termos]: use as denominacoes exatas de pessoas, temas, conceitos e termos tecnicos como aparecem no material e na pergunta; nao troque por sinonimo generico, apelido ou nome inventado. Ambiguo, pergunte.';

const pendentes = new Map(); // Respostas longas aguardando continuacao por chat+remetente
const pendentesDownload = new Map(); // Opcoes de download ou escolha de formato aguardando resposta
const pendentesPV = new Map(); // Ofertas de continuar no PV aguardando aceite, por chat+remetente
const pendentesFinanceiro = new Map(); // Esclarecimento de ticker com typo aguardando sim/nao/codigo
const ultimosPV = new Map(); // Ultima continuacao enviada no PV, por chat+remetente (pra responder "o que voce mandou no PV?")
const fiosPV = new Map(); // Fio grupo->PV por destino do PV (pessoa): citada/assunto/pedido, expira em 5h
const EXPIRACAO_DOWNLOAD_MS = 5 * 60 * 60 * 1000; // Validade de 5 horas para escolha de download
const ultimasConsultasFinanceiras = new Map(); // Fonte/data da ultima consulta por chat+remetente (RAM, 5h): "quais as datas dessas pesquisas?" citando a resposta
const documentosRecentes = new Map(); // Ultimo documento por chat+remetente (RAM): "resume pra mim" depois dele
const EXPIRACAO_DOCUMENTO_MS = 2 * 60 * 60 * 1000;

// Pendentes persistidos com a mesma base das memorias: restart nao apaga a
// continuacao, e a varredura na subida limpa o que ja expirou.
let armazemPendentes = null;
try {
  const baseMemoria = require('../memoria/base');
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

// Aviso de tentativa de burla no PV da dona, com dedupe anti-spam: no
// maximo 1 aviso por pessoa+chat numa janela de 6h. A chave guardada e
// hash, nao JID. Isto nao e rate limit geral de conversa (item 8 fora).
const JANELA_AVISO_BURLA_MS = 6 * 60 * 60 * 1000;
let armazemAvisosBurla = null;
try {
  const baseMemoria = require('../memoria/base');
  armazemAvisosBurla = baseMemoria.criarArmazemJson(baseMemoria.caminhoMemoria('avisos-burla.json'));
} catch (e) {
  console.error('[autoridade] avisos de burla nao carregaram:', e.message);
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
        await sock.sendMessage(dados.chatId, conteudo, opcoes);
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

// Gera chave unica por chat e remetente para isolar estados pendentes
function chavePendente(dados) {
  return dados.chatId + '|' + dados.remetente; // Combina chatId e remetente
}

// Documento recente: quem manda o PDF e depois diz "resume pra mim"
// quer ESSE arquivo, nao um link antigo da janela. So RAM, 2h.
function registrarDocumentoRecente(dados, msgOriginal) {
  if (!dados || !msgOriginal) return;
  documentosRecentes.set(chavePendente(dados), { msg: msgOriginal, criadoEm: Date.now() });
}
function pegarDocumentoRecente(dados) {
  if (!dados) return null;
  const chave = chavePendente(dados);
  const doc = documentosRecentes.get(chave);
  if (!doc) return null;
  if (Date.now() - doc.criadoEm > EXPIRACAO_DOCUMENTO_MS) {
    documentosRecentes.delete(chave);
    return null;
  }
  return doc.msg;
}

function registrarUltimaObra(dados, obra) {
  if (dados) obraMod.registrarUltimaObra(chavePendente(dados), obra);
}
function pegarUltimaObra(dados) {
  return dados ? obraMod.pegarUltimaObra(chavePendente(dados)) : null;
}

function registrarConsultaFinanceira(dados, consulta) {
  if (!dados || !consulta || !financeiro) return;
  try {
    ultimasConsultasFinanceiras.set(chavePendente(dados), {
      criadoEm: Date.now(),
      linhas: financeiro.formatarResposta(consulta),
      fontes: (consulta.resultados || []).map((r) => ({
        nome: r.nome || r.simbolo || '', fonte: r.fonte || '',
        carimbo: r.carimbo ? new Date(r.carimbo).toISOString() : ''
      }))
    });
  } catch { /* guardar fonte/data nunca quebra a resposta */ }
}

// "Quais sao as datas dessas pesquisas/fontes?" citando a resposta dele:
// resolve pela citada + ultima consulta guardada, sem pedir titulo.
function ehPerguntaDatasFontes(dados) {
  if (!dados || !String(dados.textoCitado || '').trim()) return false;
  const t = textoUtil.normalizar(dados.texto).replace(/\bjarv\w*\b/g, '');
  return /\b(data|datas|quando|fonte|fontes|pesquisa|pesquisas|consultou|consultado|atualizado)\b/.test(t) &&
    t.split(' ').filter(Boolean).length <= 10;
}

function extrairDatasFontesDaCitada(textoCitado) {
  const texto = String(textoCitado || '');
  const datas = [...new Set([
    ...(texto.match(/\b\d{1,2}\/\d{1,2}\/\d{2,4}(?:\s*(?:as|às)\s*\d{1,2}h\d{2})?/gi) || []),
    ...(texto.match(/\b(?:hoje|ontem)\s*(?:as|às)\s*\d{1,2}h\d{2}/gi) || []),
    ...(texto.match(/\b\d{1,2}\s+de\s+(?:janeiro|fevereiro|marco|março|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)(?:\s+de\s+\d{4})?/gi) || [])
  ])];
  const fontes = ['AwesomeAPI', 'Banco Central', 'BCB', 'PTAX', 'brapi', 'Twelve Data', 'CoinGecko', 'TVMaze', 'AniList', 'TMDB', 'Wikipedia']
    .filter((f) => texto.toLowerCase().includes(f.toLowerCase()));
  return { datas, fontes };
}

async function responderDatasFontesCitada(dados) {
  const guardada = ultimasConsultasFinanceiras.get(chavePendente(dados));
  if (guardada && Date.now() - guardada.criadoEm <= EXPIRACAO_DOWNLOAD_MS && guardada.linhas) {
    return '💰 As datas e fontes daquela resposta são as da consulta que eu fiz:\n' +
      guardada.linhas.replace(/^💰\s*/, '').replace(/\s*📈$/, '') + ' 📈';
  }
  const { datas, fontes } = extrairDatasFontesDaCitada(dados.textoCitado);
  if (datas.length || fontes.length) {
    return '💰 Na mensagem citada, ' +
      (fontes.length ? 'a fonte é ' + fontes.join(', ') + ' e ' : '') +
      (datas.length ? 'a data que aparece é ' + datas.join('; ') + '.' : 'não aparece data/hora do dado.') +
      ' 📈';
  }
  // Citada sem data/fonte e sem consulta guardada (ex.: restart): consulta
  // agora o assunto da citada e diz a data nova, sem pedir titulo.
  if (financeiro) {
    const classe = financeiro.classificar(dados.textoCitado, { contextoRecente: dados.texto });
    if (classe.financeiro && classe.ativos.length) {
      const consulta = await financeiro.consultar(classe);
      registrarConsultaFinanceira(dados, consulta);
      return '💰 Naquela mensagem citada não veio data nem fonte, então consultei de novo agora:\n' +
        financeiro.formatarResposta(consulta).replace(/^💰\s*/, '').replace(/\s*📈$/, '') + ' 📈';
    }
  }
  return '💰 Na mensagem citada não veio data nem fonte da pesquisa, então não vou inventar uma. ' +
    'Se quiser, consulto o assunto dela de novo agora e te passo com fonte e data/hora. 📈';
}

// Sinopse com base: busca factual antes de responder; sem base, honesto.
async function responderSinopseObra({ dados, texto, descricaoFoto, tituloContexto, tipoContexto, baseGuardada, continuacao, instrucaoLinguagem }) {
  const { titulo, tipo, consulta } = obraMod.montarConsultaObra({
    texto,
    descricaoFoto,
    textoCitado: dados.textoCitado,
    tituloContexto,
    tipoContexto
  });
  if (!consulta) {
    return { textoResposta: obraMod.respostaSemBaseObra(''), contextoInvariantes: { semBase: false, contradicoes: [], linksPermitidos: [], obra: true } };
  }
  // Cascata de entretenimento: principal do tipo pedido, depois as outras
  // fontes sucessivamente; so sem resultado compativel em nenhuma cai na
  // busca factual anti-invencao (Wikipedia na cadeia).
  let baseFactual = await obraMod.buscarObra({
    titulo, tipo,
    contexto: [descricaoFoto, dados.textoCitado, texto].filter(Boolean).join('\n')
  });
  if (!obraMod.temBaseObra(baseFactual)) {
    // Fallback generico so com trecho da obra do titulo exato: busca que
    // devolve outra obra nao vira sinopse (HAPPY! nao vira Off Campus).
    const generica = await prepararBaseFactual(consulta);
    baseFactual = obraMod.filtrarBaseFactualPorTitulo(generica, titulo) ||
      { blocoRefinado: '', semBase: true, contradicoes: [], linksPermitidos: [] };
    console.log(`[entretenimento] fonte=busca-factual tipoPedido=${tipo} resultado=${obraMod.temBaseObra(baseFactual) ? 'achou' : 'nao-achou'}`);
  }
  // Fonte caiu agora mas a base completa da mesma obra esta guardada:
  // usa ela, nunca a cabeca do modelo.
  if (!obraMod.temBaseObra(baseFactual) && obraMod.temBaseObra(baseGuardada) &&
      obraMod.tituloExato(titulo, baseGuardada)) {
    baseFactual = baseGuardada;
  }
  if (!obraMod.temBaseObra(baseFactual)) {
    return { textoResposta: obraMod.respostaSemBaseObra(titulo), contextoInvariantes: { semBase: false, contradicoes: [], linksPermitidos: baseFactual.linksPermitidos || [], obra: true } };
  }
  const tipoEncontrado = baseFactual.tipoEncontrado || tipo;
  // Base completa guardada por chat+remetente pra continuacao.
  registrarUltimaObra(dados, {
    ...baseFactual, titulo: baseFactual.titulo || titulo, tipo: tipoEncontrado, consulta
  });
  // Fato direto (elenco/anos/temporadas/nota/plataforma) sai da base,
  // deterministicamente, sem LLM completar.
  const fato = obraMod.respostaFatoObra(texto, baseFactual);
  if (fato) {
    return {
      textoResposta: fato,
      contextoInvariantes: {
        semBase: false, contradicoes: baseFactual.contradicoes,
        linksPermitidos: baseFactual.linksPermitidos, obra: true, base: baseFactual.blocoRefinado || ''
      }
    };
  }
  const contextoFotoFala = obraMod.montarContextoFotoFala({
    descricaoFoto,
    texto,
    textoCitado: dados.textoCitado,
    contextoConversa: montarContextoMemoria(dados).contexto
  });
  const prompt = obraMod.montarPromptObra({
    texto, titulo, descricaoFoto, contextoFotoFala, baseFactual, continuacao,
    tipoPedido: tipo, tipoEncontrado
  }) + instrucaoLinguagem;
  // 🎬...🍿 deterministico aqui, sem depender do LLM/pos-ajuste.
  const textoResposta = obraMod.aplicarEmojiObra(
    await llm.responder(prompt, dados.textoCitado));
  return {
    textoResposta,
    contextoInvariantes: {
      semBase: false,
      contradicoes: baseFactual.contradicoes,
      linksPermitidos: baseFactual.linksPermitidos,
      obra: true,
      base: baseFactual.blocoRefinado || ''
    }
  };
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

// Extrai mensagem de foto citada caso o usuario tenha respondido a uma imagem
function pegarMsgFotoCitada(msgOriginal) {
  try {
    const m = (msgOriginal && msgOriginal.message) || {}; // Objeto da mensagem
    const ctx = m.extendedTextMessage && m.extendedTextMessage.contextInfo
      ? m.extendedTextMessage.contextInfo
      : m.imageMessage && m.imageMessage.contextInfo
      ? m.imageMessage.contextInfo
      : m.videoMessage && m.videoMessage.contextInfo
      ? m.videoMessage.contextInfo
      : null; // Localiza contextInfo onde houver
    const q = ctx && ctx.quotedMessage ? ctx.quotedMessage : null; // Mensagem citada
    if (q && q.imageMessage) return { key: msgOriginal.key, message: q }; // Retorna estrutura compativel com foto
  } catch {}
  return null; // Nenhuma foto citada encontrada
}

// Documento citado (PDF enviado antes, "resume isso" citando ele).
function pegarMsgDocumentoCitada(msgOriginal) {
  try {
    const m = (msgOriginal && msgOriginal.message) || {};
    const ctx = (m.extendedTextMessage && m.extendedTextMessage.contextInfo) ||
      (m.documentMessage && m.documentMessage.contextInfo) ||
      (m.imageMessage && m.imageMessage.contextInfo) || null;
    const q = ctx && ctx.quotedMessage ? ctx.quotedMessage : null;
    const doc = q && (q.documentMessage ||
      (q.documentWithCaptionMessage && q.documentWithCaptionMessage.message &&
        q.documentWithCaptionMessage.message.documentMessage));
    if (doc) return { key: msgOriginal.key, message: { documentMessage: doc }, documento: doc };
  } catch {}
  return null;
}

// Documento que e audio (MP3 mandado como arquivo): mimetype ou extensao.
function ehDocumentoAudio(doc) {
  if (!doc) return false;
  const mime = String(doc.mimetype || '').toLowerCase();
  if (mime.startsWith('audio/')) return true;
  return /\.(mp3|ogg|opus|wav|m4a|aac|flac)$/i.test(String(doc.fileName || ''));
}

function desembrulharDocumento(m) {
  if (!m) return null;
  if (m.documentMessage) return m.documentMessage;
  const comLegenda = m.documentWithCaptionMessage;
  if (comLegenda && comLegenda.message && comLegenda.message.documentMessage) {
    return comLegenda.message.documentMessage;
  }
  return null;
}

// Audio alvo do "que musica e essa?": audio/documento-audio da propria
// mensagem (legenda) ou citado (respondeu marcando o audio).
function pegarMsgAudioAlvo(msgOriginal) {
  try {
    const m = (msgOriginal && msgOriginal.message) || {};
    if (m.audioMessage) {
      return { msg: msgOriginal, mimetype: m.audioMessage.mimetype || 'audio/ogg', nomeArquivo: 'audio.ogg', duracao: m.audioMessage.seconds || m.audioMessage.duration || 0, ptt: Boolean(m.audioMessage.ptt) };
    }
    const docProprio = desembrulharDocumento(m);
    if (docProprio && ehDocumentoAudio(docProprio)) {
      return {
        msg: { key: msgOriginal.key, message: { documentMessage: docProprio } },
        mimetype: docProprio.mimetype || '',
        nomeArquivo: docProprio.fileName || 'musica.mp3'
      };
    }
    const ctx = (m.extendedTextMessage && m.extendedTextMessage.contextInfo) ||
      (m.documentMessage && m.documentMessage.contextInfo) ||
      (m.imageMessage && m.imageMessage.contextInfo) ||
      (m.audioMessage && m.audioMessage.contextInfo) || null;
    const q = ctx && ctx.quotedMessage ? ctx.quotedMessage : null;
    if (q && q.audioMessage) {
      return { msg: { key: msgOriginal.key, message: q }, mimetype: q.audioMessage.mimetype || 'audio/ogg', nomeArquivo: 'audio.ogg', duracao: q.audioMessage.seconds || q.audioMessage.duration || 0, ptt: Boolean(q.audioMessage.ptt) };
    }
    const docCitado = desembrulharDocumento(q);
    if (docCitado && ehDocumentoAudio(docCitado)) {
      return {
        msg: { key: msgOriginal.key, message: { documentMessage: docCitado } },
        mimetype: docCitado.mimetype || '',
        nomeArquivo: docCitado.fileName || 'musica.mp3'
      };
    }
  } catch {}
  return null;
}

async function baixarBufferDocumento(sock, msg) {
  if (!sock || typeof sock.downloadMediaMessage !== 'function') return null;
  const bruto = await sock.downloadMediaMessage(msg);
  if (Buffer.isBuffer(bruto)) return bruto;
  if (typeof bruto === 'string') return Buffer.from(bruto, 'base64');
  if (bruto && (typeof bruto.on === 'function' || typeof bruto[Symbol.asyncIterator] === 'function')) {
    const partes = [];
    for await (const pedaco of bruto) partes.push(Buffer.isBuffer(pedaco) ? pedaco : Buffer.from(pedaco));
    return Buffer.concat(partes);
  }
  return null;
}

// "manda a letra dessa musica" + print: le titulo/artista da foto
// (mensagem ou citada) antes de buscar. Nome explicito na legenda
// vence a foto: quem chama so usa isto quando o nome veio vazio
// ("dessa/essa" sozinho nao e nome de musica).
async function resolverNomeMusicaDaFoto(sock, dados, msgOriginal) {
  const msgFotoCitada = !dados.temFoto ? pegarMsgFotoCitada(msgOriginal) : null;
  const msgParaFoto = dados.temFoto ? msgOriginal : msgFotoCitada;
  if (!msgParaFoto) return { nome: '', tinhaFoto: false };
  if (!fotoServico || typeof fotoServico.identificarMusicaNaFoto !== 'function') {
    return { nome: '', tinhaFoto: true };
  }
  try {
    const achada = await fotoServico.identificarMusicaNaFoto(sock, msgParaFoto);
    return { nome: (achada && achada.nome) || '', tinhaFoto: true };
  } catch (e) {
    if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-foto-musica', e, { fatal: true });
    return { nome: '', tinhaFoto: true };
  }
}

// Verifica se o remetente atual corresponde a dona configurada
function eDona(dados) {
  if (donaMod && donaMod.ehDona) return donaMod.ehDona(dados); // Delega ao modulo da dona
  return false; // Padrao seguro quando modulo nao existe
}

// Verifica se o texto consiste apenas no numero 1, 2 ou 3
function eSoNumero(texto) {
  return /^[123]$/.test(String(texto || '').trim()); // Aceita somente digito 1, 2 ou 3
}

// Extrai trechos textuais recentes (janela situacional + trocas guardadas)
function extrairTextoRecenteCurta(historicoCurto) {
  if (!Array.isArray(historicoCurto) || !historicoCurto.length) return '';
  return historicoCurto
    .slice(-4)
    .map((item) => (typeof item === 'string' ? item : String((item && (item.texto || item.pergunta || item.resposta)) || '')))
    .filter(Boolean)
    .join(' ')
    .trim();
}

// Monta a consulta de busca factual incluindo o contexto anterior quando a pergunta atual for curta/solta
function enriquecerConsultaComContexto(textoAtual, dados, historicoCurto) {
  const atual = String(textoAtual || '').trim(); // Texto atual da pergunta
  if (!atual) return ''; // Sem consulta

  const citado = String((dados && dados.textoCitado) || '').trim(); // Texto citado na mensagem atual
  const contextoAnterior = extrairTextoRecenteCurta(historicoCurto); // Contexto recente da memoria curta
  const apoio = citado || contextoAnterior; // Prioriza texto citado e usa memoria curta como apoio
  if (!apoio) return atual; // Sem contexto previo para anexar

  const palavras = atual.split(/\s+/).filter(Boolean); // Conta palavras da mensagem atual
  const pareceSeguimento = palavras.length <= 7
    || /\b(e por que|por que|porque|e o que|e como|e onde|e quando|qual o motivo|disso|isso|ele|ela|eles|elas|esse|essa)\b/i.test(atual); // Identifica pergunta curta ou referencial
  if (!pareceSeguimento) return atual; // Mantem consulta direta quando ja e autossuficiente

  const palavrasApoio = apoio
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((p) => p.length >= 4 && !['para', 'como', 'qual', 'quais', 'onde', 'quando', 'porque', 'sobre', 'esse', 'essa', 'isso', 'este', 'esta', 'foi', 'era', 'sao', 'tem', 'mais', 'muito'].includes(p)); // Filtra termos relevantes do contexto anterior

  const unicos = []; // Evita repetir palavras no apoio
  for (const p of palavrasApoio) {
    if (!unicos.includes(p)) unicos.push(p); // Adiciona palavra unica
    if (unicos.length >= 6) break; // Limita apoio a no maximo 6 termos-chave
  }

  if (!unicos.length) return atual; // Sem termos-chave uteis no contexto
  return (atual + ' ' + unicos.join(' ')).trim(); // Combina pergunta atual com termos-chave do contexto
}

// Resolve a diretriz de linguagem priorizando o texto atual e usando o citado so quando necessario
function resolverContextoLinguagemComCitado(dados) {
  if (!linguagensMod || typeof linguagensMod.resolverLinguagem !== 'function') return null; // Sem modulo de linguagem
  const textoAtual = String(dados.texto || '').trim(); // Texto enviado agora
  const citado = String(dados.textoCitado || '').trim(); // Texto da mensagem citada

  if (!textoAtual) {
    return linguagensMod.resolverLinguagem('', citado); // Usa citado quando mensagem atual e vazia
  }
  const resolvidoTexto = linguagensMod.resolverLinguagem(textoAtual, ''); // Avalia apenas o texto atual
  if (resolvidoTexto && resolvidoTexto.nome && resolvidoTexto.nome !== 'geral') {
    return resolvidoTexto; // Mantem linguagem especifica detectada no texto atual
  }
  const palavras = textoAtual.split(/\s+/).filter(Boolean); // Conta palavras do texto atual
  if (palavras.length <= 3 && citado) {
    return linguagensMod.resolverLinguagem(textoAtual, citado); // Permite citado apoiar pedidos curtos
  }
  return resolvidoTexto; // Retorna resultado base
}

// Identifica pedido EXPLICITO de resumo. So o texto atual conta:
// palavra solta no citado nao dispara, link sozinho nao dispara, e
// pergunta sobre PV/conversa nunca cai aqui. "Resume isso ai" e
// variantes naturais tambem sao pedido (alvo resolvido a parte).
// "tenta de novo" citando a falha do resumo: reexecuta o ultimo
// pedido/link, nunca cai no LLM prometendo funcao que nao existe.
function ehTentaDeNovoResumo(dados) {
  const t = textoUtil.normalizar(String((dados && dados.texto) || ''))
    .replace(/\bjarv\w*\b/g, '').replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!/^(tenta|tentar|tente)( de novo| novamente| outra vez| ai)?( por favor| pfv)?$/.test(t) &&
      !/^de novo( por favor| pfv)?$/.test(t)) return false;
  const citado = textoUtil.normalizar(String((dados && dados.textoCitado) || ''));
  return /(demorou demais|nao consegui|sem inventar|resumir|esse link|esse pdf|documento)/.test(citado);
}

function ehPedidoResumoEstudo(dados) {
  if (!resumoEstudoMod || typeof resumoEstudoMod.lerEResumirEstudo !== 'function') return false;
  const texto = String(dados && dados.texto ? dados.texto : '').trim();
  if (!texto) return false;
  if (pvMod.perguntaSobrePV(texto)) return false;
  const t = textoUtil.normalizar(texto).replace(/\bjarv\w*\b/g, '').trim();
  const temLink = /https?:\/\//i.test(texto);
  if (ehTentaDeNovoResumo(dados)) return true;
  // Variantes naturais: "resume isso ai", "resume ai", "faz resumo disso".
  if (/^(resume|resumir|resuma)\s+(isso|esse|essa|ai|aqui|disso|desse|dessa|pra mim|para mim)\b/.test(t)) return true;
  if (/^(faz|faca|manda|quero|preciso( de)?)\s+(um\s+)?(resumo|resenha|sintese)\s+(disso|desse|dessa|deste|desta|do|da|de|pra mim|para mim|ai|aqui)\b/.test(t)) return true;
  if (/^(resume|resumir|resuma|resumo)\s*$/.test(t)) return true;
  const pedeResumo = /\b(resume|resumir|resuma|resumo|resenha|sintetiza|sintese)\b/.test(t);
  const objetoEstudo = /\b(link|texto|estudo|artigo|paper|material|capitulo|aula|isso|esse|essa|este|esta|pdf)\b/.test(t);
  if (pedeResumo && (objetoEstudo || temLink || /\b(faz|faca|manda|quero|preciso)\b[^.?!]{0,20}\b(resumo|resenha|sintese)\b/.test(t))) return true;
  if (/\b(estudo|material|artigo|paper)\b/.test(t) &&
      /\b(le|ler|explica|explicar|analisa|analisar|estuda|estudar)\b/.test(t)) return true;
  return false;
}

// Alvo do "resume isso ai": 1) mensagem citada (link/PDF/texto nela),
// 2) link ou texto longo na propria mensagem, 3) ultimo link/texto
// longo claro da janela das 10. Ambiguo (dois alvos recentes
// diferentes) ou nenhum: pergunta, sem inventar.
function resolverAlvoResumo(dados, janela) {
  const texto = String((dados && dados.texto) || '');
  const citado = String((dados && dados.textoCitado) || '').trim();
  const linkDe = (txt) => {
    const m = String(txt || '').match(/https?:\/\/[^\s)\]}]+/i);
    return m ? m[0].replace(/[.,;!?)\]"']+$/, '') : '';
  };
  if (ehTentaDeNovoResumo(dados)) {
    const linkCitadoRetry = linkDe(citado);
    if (linkCitadoRetry) return { entrada: linkCitadoRetry, origemAlvo: 'retry_citado_link' };
    for (const msg of (Array.isArray(janela) ? janela : []).slice().reverse()) {
      const txt = String((msg && msg.texto) || '').trim();
      if (!txt || msg.quem === 'bot' || txt === texto.trim()) continue;
      const link = linkDe(txt);
      if (link && /\b(resume|resumir|resuma|resumo)\b/i.test(textoUtil.normalizar(txt))) {
        return { entrada: link, origemAlvo: 'retry_janela_link' };
      }
    }
    return { ambiguo: true, pergunta: 'Manda o link de novo que eu tento resumir outra vez. 🙄' };
  }
  if (citado) {
    const linkCitado = linkDe(citado);
    if (linkCitado) return { entrada: linkCitado, origemAlvo: 'citado_link' };
    if (citado.length >= 40) return { entrada: citado, origemAlvo: 'citado_texto' };
  }
  const linkProprio = linkDe(texto);
  if (linkProprio) return { entrada: texto, origemAlvo: 'proprio_link' };
  const semComando = texto.replace(/^\s*(jarv\w*[,:\s]+)?(resume|resumir|resuma|faz|faca|manda|quero|preciso)[^.:\n]{0,40}?(?::|-|\n|$)\s*/i, '').trim();
  if (semComando.length >= 120) return { entrada: semComando, origemAlvo: 'proprio_texto' };
  const candidatos = [];
  for (const msg of (Array.isArray(janela) ? janela : []).slice().reverse()) {
    const txt = String((msg && msg.texto) || '').trim();
    if (!txt || txt === texto.trim()) continue;
    if (msg.quem === 'bot') continue;
    const link = linkDe(txt);
    if (link) candidatos.push({ entrada: link, origemAlvo: 'janela_link' });
    else if (txt.length >= 200) candidatos.push({ entrada: txt, origemAlvo: 'janela_texto' });
    if (candidatos.length >= 2) break;
  }
  if (candidatos.length === 1) return candidatos[0];
  if (candidatos.length >= 2 && candidatos[0].entrada !== candidatos[1].entrada) {
    return { ambiguo: true, pergunta: 'Resumir o que exatamente? Manda o link, cita a mensagem ou cola o texto. 🙄' };
  }
  if (candidatos.length >= 1) return candidatos[0];
  return { ambiguo: true, pergunta: 'Resumir o que exatamente? Manda o link, cita a mensagem ou cola o texto. 🙄' };
}

// "Isso e verdade? [link]": abre o link pra conferir de verdade.
function ehPedidoVerificarLink(dados) {
  const texto = String((dados && dados.texto) || '');
  const citado = String((dados && dados.textoCitado) || '');
  if (!/https?:\/\//i.test(texto + ' ' + citado)) return false;
  const t = textoUtil.normalizar(texto);
  return /\b(e verdade|isso e verdade|verdade isso|confere|conferir|verifica|verificar|checa|checar|fake|boato|procede|e real|real isso)\b/.test(t);
}

// Busca midia por nome: devolve o resultado completo (certeza/opcoes/erro).
// Musica: a busca so descobre o videoId; o MP3 quem gera e a API MP3 do env.
async function buscarOpcoesMidiaPorNome(nome, tipo) {
  if (!busca || !nome) return { opcoes: [] };
  if (tipo === 'musica' && typeof busca.buscarMusica === 'function') {
    return await busca.buscarMusica(nome);
  }
  if (typeof busca.buscarVideo === 'function') {
    return await busca.buscarVideo(nome);
  }
  return { opcoes: [] };
}

// Manda texto longo em partes sequenciais, sem repetir trecho e sem
// oferta de PV no meio (letra inteira vai de uma vez).
async function enviarTextoEmPartes(sock, dados, texto, msgOriginal) {
  const partes = dividirTexto(texto, 3500);
  for (let i = 0; i < partes.length; i++) {
    await enviarTextoUnico(sock, dados.chatId, partes[i], i === 0 ? msgOriginal : null, dados);
  }
}

// Letra da escolhida: so texto, nunca audio. Com pedido de traducao,
// manda direto traduzida (ou avisa que ja e portugues). Sem pedido e
// em outro idioma, oferece traducao com pendente pra responder "sim".
async function enviarLetra(sock, dados, msgOriginal, escolhida, querTraducao, chave) {
  const resultado = await letraMod.obterLetra(escolhida);
  if (!resultado || resultado.erro) {
    await responder(sock, dados, (resultado && resultado.erro) ||
      'Não consegui transcrever essa música agora. Tenta de novo daqui a pouco. ☺️🎶', msgOriginal);
    return;
  }
  const cabecalho = '*' + resultado.titulo + '*\n' +
    '(transcrição do áudio, pode ter erro de ouvido) ☺️🎶\n\n';
  if (querTraducao) {
    if (resultado.ehPortugues) {
      await enviarTextoEmPartes(sock, dados,
        'Essa já tá em português. ☺️🎶\n' + cabecalho + resultado.texto, msgOriginal);
      salvarTrocaCurta(dados, 'Letra de ' + resultado.titulo + ' (já em português)');
      return;
    }
    try {
      const traducao = await letraMod.traduzirParaPortugues(resultado.texto, resultado.titulo);
      const tituloTraduzido = (traducao && traducao.titulo) || resultado.titulo;
      const textoTraduzido = typeof traducao === 'string' ? traducao : traducao.texto;
      await enviarTextoEmPartes(sock, dados,
        '*' + tituloTraduzido + '* (traduzida pra português)\n' +
        '(transcrição do áudio, pode ter erro de ouvido) ☺️🎶\n\n' + textoTraduzido, msgOriginal);
      salvarTrocaCurta(dados, 'Letra traduzida de ' + resultado.titulo);
      return;
    } catch (e) {
      if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-letra-traducao', e, { fatal: true });
      await enviarTextoEmPartes(sock, dados,
        'Não consegui traduzir agora, vai a original. ☺️🎶\n' + cabecalho + resultado.texto, msgOriginal);
      salvarTrocaCurta(dados, 'Letra de ' + resultado.titulo);
      return;
    }
  }
  await enviarTextoEmPartes(sock, dados, cabecalho + resultado.texto, msgOriginal);
  salvarTrocaCurta(dados, 'Letra de ' + resultado.titulo);
  if (resultado.ehPortugues === false) {
    definirPendente(pendentesDownload, chave, {
      aguardandoTraducaoLetra: true,
      titulo: resultado.titulo,
      texto: resultado.texto,
      criadoEm: Date.now()
    });
    await responder(sock, dados, 'Quer traduzida pra português? ☺️🎶', msgOriginal);
  }
}

// --- Pacote de audio: transcrever/resumir/traduzir o audio citado,
// continuar a musica identificada e comando/pergunta por voz ---

// Ultima musica identificada por chat+remetente (so RAM, 5h): depois do
// "e Amor Traumatizado", "manda a letra/baixa ela/transcreve essa"
// citando a resposta dele sabe de qual musica se trata.
const musicasIdentificadas = new Map();
const EXPIRACAO_MUSICA_IDENTIFICADA_MS = 5 * 60 * 60 * 1000;

function registrarMusicaIdentificada(dados, info) {
  if (!dados || !info || !info.titulo) return;
  musicasIdentificadas.set(chavePendente(dados), { ...info, criadoEm: Date.now() });
}

function pegarMusicaIdentificada(dados) {
  if (!dados) return null;
  const chave = chavePendente(dados);
  const info = musicasIdentificadas.get(chave);
  if (!info) return null;
  if (Date.now() - info.criadoEm > EXPIRACAO_MUSICA_IDENTIFICADA_MS) {
    musicasIdentificadas.delete(chave);
    return null;
  }
  return info;
}

// Audio de voz curto sem texto: candidato a comando/pergunta por voz.
// Em grupo ele entra mesmo sem chamada escrita; quem decide e a
// transcricao (so age se comecar chamando ele).
function temPossivelComandoVozPara(dados) {
  if (!dados || !dados.temAudio || String(dados.texto || '').trim()) return false;
  if (dados.audioPtt === false) return false; // Musica/arquivo nao e voz
  const segundos = Number(dados.duracaoAudio) || 0;
  if (dados.ehGrupo && !(segundos > 0 && segundos <= (audioMod ? audioMod.LIMITE_SEGUNDOS_VOZ : 60))) return false;
  return true;
}

// Baixa o audio alvo, confere limites honestos e transcreve (Whisper).
// Buffer bruto morre aqui: so o texto volta.
async function baixarETranscreverAudio(sock, alvoAudio, limiteSegundos) {
  if (!alvoAudio) return { erro: 'Manda o áudio ou responde marcando ele que eu ouço. 🙄' };
  if (audioMod) {
    const limite = audioMod.conferirLimitesAudio({
      segundos: alvoAudio.duracao || 0,
      limiteSegundos: limiteSegundos || audioMod.LIMITE_SEGUNDOS_AUDIO
    });
    if (!limite.ok) return { erro: limite.aviso, motivo: limite.motivo };
  }
  let buffer = null;
  try { buffer = await baixarBufferDocumento(sock, alvoAudio.msg); } catch (e) {
    if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-audio-download', e, { fatal: true });
  }
  if (!buffer || !buffer.length) {
    return { erro: 'Não consegui baixar esse áudio. Manda de novo. 🙄', motivo: 'download' };
  }
  if (audioMod) {
    const limite = audioMod.conferirLimitesAudio({ bytes: buffer.length });
    if (!limite.ok) { buffer = null; return { erro: limite.aviso, motivo: limite.motivo }; }
  }
  try {
    const transcricao = await letraMod.transcreverAudio(buffer, alvoAudio.nomeArquivo);
    return { texto: transcricao.texto, idioma: transcricao.idioma };
  } catch (e) {
    if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-audio-transcrever', e, { fatal: true });
    return { erro: 'Não consegui ouvir esse áudio agora. Tenta de novo daqui a pouco. 🙄', motivo: 'transcricao' };
  } finally {
    buffer = null; // bruto nao fica guardado
  }
}

function amostraTranscricao(texto, teto) {
  const limpo = String(texto || '').trim();
  if (limpo.length <= teto) return limpo;
  const metade = Math.floor(teto / 2);
  return limpo.slice(0, metade) + '\n[...trecho do meio omitido...]\n' + limpo.slice(-metade);
}

// Letra a partir do audio ja identificado: transcreve o proprio audio
// guardado; se ele nao baixar mais, busca pelo nome como sempre.
async function enviarLetraDaIdentificada(sock, dados, msgOriginal, info, querTraducao, chave) {
  const titulo = info.titulo + (info.artista ? ' — ' + info.artista : '');
  if (info.alvoAudio) {
    const ouvida = await baixarETranscreverAudio(sock, info.alvoAudio);
    if (!ouvida.erro && ouvida.texto) {
      const cabecalho = '*' + titulo + '*\n(transcrição do áudio, pode ter erro de ouvido) ☺️🎶\n\n';
      const ehPt = letraMod.detectarPortugues(ouvida.texto, ouvida.idioma);
      if (querTraducao && ehPt !== true) {
        try {
          const traducao = await letraMod.traduzirParaPortugues(ouvida.texto, titulo);
          const tituloTraduzido = (traducao && traducao.titulo) || titulo;
          const textoTraduzido = typeof traducao === 'string' ? traducao : traducao.texto;
          await enviarTextoEmPartes(sock, dados,
            '*' + tituloTraduzido + '* (traduzida pra português)\n' +
            '(transcrição do áudio, pode ter erro de ouvido) ☺️🎶\n\n' + textoTraduzido, msgOriginal);
          salvarTrocaCurta(dados, 'Letra traduzida de ' + titulo);
          return true;
        } catch (e) {
          if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-audio-letra-traducao', e, { fatal: true });
        }
      }
      await enviarTextoEmPartes(sock, dados,
        (querTraducao && ehPt === true ? 'Essa já tá em português. ☺️🎶\n' : '') + cabecalho + ouvida.texto,
        msgOriginal);
      salvarTrocaCurta(dados, 'Letra de ' + titulo);
      if (!querTraducao && ehPt === false) {
        definirPendente(pendentesDownload, chave, {
          aguardandoTraducaoLetra: true, titulo, texto: ouvida.texto, criadoEm: Date.now()
        });
        await responder(sock, dados, 'Quer traduzida pra português? ☺️🎶', msgOriginal);
      }
      return true;
    }
  }
  // Sem o audio guardado: busca pelo nome identificado, fluxo de sempre.
  const resultado = await buscarOpcoesMidiaPorNome(titulo, 'musica');
  if (resultado && resultado.certeza && resultado.escolhida) {
    await responder(sock, dados, 'Achei: ' + resultado.escolhida.titulo + ' ☺️🎶', msgOriginal);
    await enviarLetra(sock, dados, msgOriginal, resultado.escolhida, Boolean(querTraducao), chave);
    return true;
  }
  const opcoes = resultado && Array.isArray(resultado.opcoes) ? resultado.opcoes.slice(0, 3) : [];
  if (opcoes.length) {
    definirPendente(pendentesDownload, chave, {
      opcoes, tipo: 'musica', intencao: 'letra',
      querTraducao: Boolean(querTraducao), criadoEm: Date.now()
    });
    const lista = opcoes.map((o, i) => (i + 1) + '. ' + o.titulo +
      ((o.canal || o.duracaoTexto) ? ' — ' + [o.canal, o.duracaoTexto].filter(Boolean).join(' · ') : '')).join('\n');
    await responder(sock, dados, 'Achei essas. Qual tu quer? ☺️🎶\n' + lista + '\nResponde só o número.', msgOriginal);
    return true;
  }
  logChamada.marcarErroFatal('letra da identificada nao achada');
  await responder(sock, dados, 'Não consegui pegar a letra dessa agora. Tenta de novo daqui a pouco. ☺️🎶', msgOriginal);
  return true;
}

// "Baixa ela": mesma busca/certeza/opcoes do MP3 por nome, com o nome
// que a identificacao ja deu. Quem gera o MP3 e a API MP3 do env.
async function baixarIdentificada(sock, dados, msgOriginal, info, chave) {
  const titulo = info.titulo + (info.artista ? ' — ' + info.artista : '');
  const resultado = await buscarOpcoesMidiaPorNome(titulo, 'musica');
  if (resultado && resultado.erroBusca) {
    await responder(sock, dados, resultado.erro || 'A busca de musica falhou agora. Tenta de novo daqui a pouco. 🤨', msgOriginal);
    return true;
  }
  if (resultado && resultado.certeza && resultado.escolhida) {
    await responder(sock, dados, 'Achei: ' + resultado.escolhida.titulo + ' 🤨', msgOriginal);
    const resDl = downloads ? await downloads.processarDownload('baixa musica ' + resultado.escolhida.link, '') : null;
    if (resDl && resDl.caminho) await enviarMidiasBaixadas(sock, dados, resDl, msgOriginal);
    else await responder(sock, dados, (resDl && resDl.erro) || 'Nao consegui baixar essa. Pede para minha dona checar o que houve.', msgOriginal);
    return true;
  }
  const opcoes = resultado && Array.isArray(resultado.opcoes) ? resultado.opcoes.slice(0, 3) : [];
  if (!opcoes.length) {
    await responder(sock, dados, 'Não achei essa pra baixar. Manda o nome certinho, com o artista se souber. 🤨', msgOriginal);
    return true;
  }
  definirPendente(pendentesDownload, chave, { opcoes, tipo: 'musica', criadoEm: Date.now() });
  const lista = opcoes.map((o, i) => (i + 1) + '. ' + o.titulo +
    ((o.canal || o.duracaoTexto) ? ' — ' + [o.canal, o.duracaoTexto].filter(Boolean).join(' · ') : '')).join('\n');
  await responder(sock, dados, 'Achei essas. Qual tu quer? 🤨\n' + lista + '\nResponde só o número.', msgOriginal);
  return true;
}

// Pedidos sobre o audio (transcrever/resumir/traduzir) e continuacao
// da identificada. Retorna true se tratou. Nome explicito de outra
// musica nunca e roubado pelo contexto.
async function tratarPedidoAudio(sock, dados, msgOriginal, chave, instrucaoLinguagem, concluirAmpulheta) {
  if (!audioMod || !letraMod) return false;
  const alvoAudio = pegarMsgAudioAlvo(msgOriginal);
  const info = pegarMusicaIdentificada(dados);
  const nomeLimpo = busca && typeof busca.limparNome === 'function'
    ? busca.limparNome(dados.texto) : '';
  const semNomeExplicito = !nomeLimpo || ['letra', 'portugues', 'traduz', 'transcreve'].includes(nomeLimpo);

  // Continuacao da identificada vem primeiro: "transcreve essa musica"
  // citando a resposta dele e a letra DELA, nao pedido solto.
  if (info && semNomeExplicito) {
    const continuacao = audioMod.analisarContinuacaoMusica(dados.texto);
    if (continuacao) {
      if (continuacao.acao === 'baixar') {
        await baixarIdentificada(sock, dados, msgOriginal, info, chave);
      } else {
        await enviarLetraDaIdentificada(sock, dados, msgOriginal, info, continuacao.querTraducao, chave);
      }
      await concluirAmpulheta();
      return true;
    }
  }

  const pedido = audioMod.analisarPedidoAudio(dados.texto, Boolean(alvoAudio));
  if (!pedido) return false;
  // Sem audio alvo e sem contexto: nao e deste fluxo (letra/resumo de
  // estudo cuidam), a menos que aponte pro audio explicitamente.
  if (!alvoAudio) {
    if (/\b(audio|som|voz)\b/.test(textoUtil.normalizar(dados.texto))) {
      await responder(sock, dados, 'Manda o áudio ou responde marcando ele que eu ouço. 🙄', msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    return false;
  }

  const ouvida = await baixarETranscreverAudio(sock, alvoAudio);
  if (ouvida.erro) {
    logChamada.marcarErroFatal('pedido de audio falhou: ' + (ouvida.motivo || 'erro'));
    await responder(sock, dados, ouvida.erro, msgOriginal);
    await concluirAmpulheta();
    return true;
  }

  if (pedido.acao === 'transcrever') {
    await enviarTextoEmPartes(sock, dados,
      '(transcrição do áudio, pode ter erro de ouvido) 🙄\n\n' + ouvida.texto, msgOriginal);
    salvarTrocaCurta(dados, 'Transcrição de áudio pedida');
  } else if (pedido.acao === 'resumir') {
    const resumo = await llm.responder(
      'Resuma SOMENTE a transcricao de audio abaixo, em portugues, direto ao ponto. ' +
      'Nao invente nada que nao esteja nela, nao complete trecho faltando e mantenha ' +
      'nomes e termos tecnicos exatamente como aparecem. Se a transcricao estiver ' +
      'confusa, diga isso em vez de chutar.\n\nTRANSCRICAO:\n' +
      amostraTranscricao(ouvida.texto, 12000) + (instrucaoLinguagem || ''),
      '', { maxTokens: 700 });
    await enviarTextoEmPartes(sock, dados, String(resumo || '').trim() + ' 🙄', msgOriginal);
    salvarTrocaCurta(dados, 'Resumo de áudio pedido');
  } else { // traduzir
    if (letraMod.detectarPortugues(ouvida.texto, ouvida.idioma) === true) {
      await enviarTextoEmPartes(sock, dados,
        'Esse áudio já tá em português. 🙄\n\n' + ouvida.texto, msgOriginal);
    } else {
      const traducao = await llm.responder(
        'Traduza SOMENTE a transcricao de audio abaixo para portugues brasileiro, ' +
        'mantendo o sentido e os nomes/termos exatamente como estao. Nao invente ' +
        'trecho faltando, nao comente, devolva so a traducao.\n\nTRANSCRICAO:\n' +
        amostraTranscricao(ouvida.texto, 8000),
        '', { maxTokens: 2500 });
      await enviarTextoEmPartes(sock, dados,
        '(tradução do áudio, pode ter erro de ouvido) 🙄\n\n' + String(traducao || '').trim(), msgOriginal);
    }
    salvarTrocaCurta(dados, 'Tradução de áudio pedida');
  }
  await concluirAmpulheta();
  return true;
}

// Resposta curta a pendente de download/letra ("2", "sim") entra mesmo
// sem chamar o bot no grupo, igual oferta de PV e ticker.
function temPendenteDownloadPara(dados) {
  if (!dados || !dados.ehGrupo) return false;
  const pendDl = pendentesDownload.get(chavePendente(dados));
  if (!pendDl || pendenteDownloadExpirou(pendDl)) return false;
  const t = textoUtil.normalizar(dados.texto).replace(/\bjarv\w*\b/g, '').trim();
  if (pendDl.aguardandoTraducaoLetra) {
    return /^(sim|quero|manda|pode|traduz|nao|não|deixa)$/.test(t) || /\btraduz/.test(t);
  }
  if (Array.isArray(pendDl.opcoes) && pendDl.opcoes.length) {
    return /^[123]$/.test(t) || /^(primeira|segunda|terceira|nenhuma|nenhum)$/.test(t);
  }
  return false;
}

// Normaliza os itens crus retornados pela busca factual em { titulo, trecho, link }
function normalizarResultadosBusca(retornoBusca) {
  const listaBruta = Array.isArray(retornoBusca)
    ? retornoBusca
    : (retornoBusca && (
        retornoBusca.trechos ||
        retornoBusca.resultados ||
        retornoBusca.itens ||
        retornoBusca.items ||
        retornoBusca.fontes
      )) || []; // Aceita array direto ou campos comuns do retorno de busca

  if (!Array.isArray(listaBruta)) return []; // Garante array quando estrutura for inesperada

  return listaBruta
    .map((item, idx) => {
      if (!item) return null; // Ignora item vazio
      if (typeof item === 'string') {
        const limpo = item.trim(); // Remove espacos extras
        return limpo ? { titulo: 'Fonte ' + (idx + 1), trecho: limpo, link: '' } : null; // Padroniza string solta
      }
      const titulo = String(item.titulo || item.title || ('Fonte ' + (idx + 1))).trim(); // Preserva titulo da fonte
      const trecho = String(
        item.trecho || item.conteudo || item.content || item.snippet || item.resumo || item.texto || ''
      ).trim(); // Extrai o conteudo principal sem perder campos alternativos
      const link = String(item.link || item.url || item.href || '').trim(); // Preserva URL real para checagem no invariantes
      if (!trecho && !link) return null; // Descarta registro sem texto nem link
      return { titulo, trecho: trecho || link, link }; // Retorna item padronizado para o refinador
    })
    .filter(Boolean); // Remove entradas nulas
}

// Executa busca factual (assuntos/busca-factual.js), refina ate 3 trechos e prepara metadados para as invariantes
async function prepararBaseFactual(textoConsulta, chaveCache, opcoesBusca = {}) {
  const estado = {
    blocoRefinado: '',
    semBase: false,
    contradicoes: [],
    linksPermitidos: [],
    trechos: [],
    fatosRefinados: [],
    lacunas: []
  }; // Estado padrao repassado ao LLM, ao invariantes e a memoria de fatos

  const consulta = String(textoConsulta || '').trim(); // Texto limpo da consulta
  if (!consulta || !busca) return estado; // Sem consulta ou modulo de busca, segue sem base externa
  // Cache de assunto: continuacao usa a base guardada, sem pesquisar
  // do zero nem trocar de assunto.
  if (chaveCache) {
    const guardado = cacheAssunto.pegar(chaveCache);
    if (guardado && guardado.base && guardado.base.blocoRefinado &&
        pistas.normalizar(guardado.assunto) === pistas.normalizar(consulta)) {
      return guardado.base;
    }
  }

  let retornoBusca = null; // Guarda resposta bruta da busca factual
  try {
    if (typeof busca.buscarFatos === 'function') {
      // fontePreferida: pasta do assunto despacha pra fonte principal
      // oficial antes da busca generica (cascata em assuntos/busca-factual.js).
      retornoBusca = await busca.buscarFatos(consulta, 3, opcoesBusca);
    } else if (typeof busca.buscarWeb === 'function') {
      retornoBusca = await busca.buscarWeb(consulta); // Alternativa de busca web
    } else if (typeof busca.pesquisar === 'function') {
      retornoBusca = await busca.pesquisar(consulta); // Segunda alternativa de busca
    } else if (typeof busca.buscar === 'function') {
      retornoBusca = await busca.buscar(consulta); // Terceira alternativa caso exporte buscar()
    }
  } catch (e) {
    if (errosMod && errosMod.registrarErro) {
      errosMod.registrarErro('orquestrador-prepararBaseFactual', e, { consulta }); // Registra falha de busca sem quebrar o bot
    }
    return estado; // Retorna estado limpo em caso de erro na busca
  }

  const trechosBrutos = normalizarResultadosBusca(retornoBusca); // Padroniza retorno independente do nome do campo
  if (!trechosBrutos.length) {
    return estado; // Sem resultados externos, permite fluxo normal do LLM com suas regras
  }

  if (refinadorMod && typeof refinadorMod.refinarTrechos === 'function') {
    const refinado = await refinadorMod.refinarTrechos(consulta, trechosBrutos); // Refina ate 3 trechos respeitando teto de 5000 chars
    estado.blocoRefinado = refinado && refinado.texto ? refinado.texto : ''; // Texto estruturado de fatos, inferencias, contradicoes e lacunas
    estado.semBase = Boolean(refinado && refinado.semBase); // Marca quando nao ha base util
    estado.contradicoes = Array.isArray(refinado && refinado.contradicoes) ? refinado.contradicoes : []; // Contradicoes e explicacoes do refinador
    estado.linksPermitidos = Array.isArray(refinado && refinado.trechos)
      ? refinado.trechos.map((t) => t && t.link).filter(Boolean)
      : trechosBrutos.map((t) => t.link).filter(Boolean); // Links reais validados
    estado.trechos = Array.isArray(refinado && refinado.trechos) ? refinado.trechos : trechosBrutos;
    estado.fatosRefinados = Array.isArray(refinado && refinado.fatos) ? refinado.fatos : [];
    estado.lacunas = Array.isArray(refinado && refinado.lacunas) ? refinado.lacunas : [];
  } else {
    estado.blocoRefinado = trechosBrutos
      .slice(0, 3)
      .map((t, i) => (i + 1) + '. ' + t.titulo + (t.link ? ' [' + t.link + ']' : '') + ': ' + t.trecho)
      .join('\n'); // Monta fallback simples caso refinador nao esteja carregado
    estado.linksPermitidos = trechosBrutos.slice(0, 3).map((t) => t.link).filter(Boolean); // Links permitidos no fallback
    estado.trechos = trechosBrutos.slice(0, 3);
  }

  if (chaveCache && estado.blocoRefinado && !estado.semBase) {
    cacheAssunto.guardar(chaveCache, consulta, estado);
  }
  return estado; // Devolve bloco refinado e travas para o orquestrador
}


// Base da fonte principal do assunto (pastas assuntos/): consulta a
// pasta certa e devolve material + instrucao de precisao. Sem base
// oficial, instrucao manda conceito geral sem afirmar detalhe exato
// (pacote/versao/comando/termo), nunca recusa seca nem invencao.
async function baseOficialPara(fonteOficial) {
  if (!fonteOficial) return { temBase: false, bloco: '', instrucao: '', base: null };
  const base = await prepararBaseFactual(fonteOficial.consulta, null,
    { fontePreferida: fonteOficial });
  const temBase = Boolean(base.blocoRefinado) && !base.semBase;
  return {
    temBase,
    base,
    bloco: temBase
      ? '\n\nMaterial da fonte principal do assunto (' + fonteOficial.assunto + '):\n' +
        base.blocoRefinado
      : '',
    instrucao: assuntosMod.instrucaoPrecisao(fonteOficial, temBase)
  };
}

// --- Memoria: quem fala com o grupo e com a dona e so o orquestrador ---

// Memoria falhando nao derruba o bot: degrada para responder sem memoria,
// com o erro no log em vez de silencio.
function memoriaSegura(rotulo, fn, padrao) {
  try {
    return fn();
  } catch (e) {
    console.error('[memoria]', rotulo, 'falhou:', e.message);
    if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-' + rotulo, e, {});
    return padrao;
  }
}

function formatarTurnos(mensagens, limite) {
  return (mensagens || [])
    .map((m) => (m.quem === 'bot'
      ? 'Jarves' + (m.semBase ? ' (resposta sem base confirmada, nao tratar como fato)' : '') + ': '
      : (m.nome || 'Pessoa') + ': ') + String(m.texto || '').slice(0, 300))
    .join('\n')
    .slice(0, limite);
}

// Contexto legivel para o LLM (nada de JSON cru): janela situacional das 10
// ultimas, trocas guardadas com o bot, fatos relevantes e temas.
function montarContextoMemoria(dados, contratoAtual) {
  // Contrato manda na memoria: leve/generico/codigo/matematica/conceito
  // NAO injetam memoria curta/fatos/temas nem janela inteira. So a
  // citada atual e, em continuacao ambigua, o minimo da ultima troca.
  // Memoria completa so factual/continuacao/disputa/identidade.
  const tipoContrato = contratoAtual && contratoAtual.tipo;
  if (['leve', 'generico', 'codigo', 'matematica', 'conceito', 'continuacao'].includes(tipoContrato)) {
    const partesLeves = [];
    const nomesLeves = [...new Set(((dados.pessoas || []).map((p) => p.nome)).filter(Boolean))];
    if (nomesLeves.length) {
      partesLeves.push('\nQuem chamou: ' + (dados.nomeRemetente || 'participante') +
        '. Pessoas nesta conversa: ' + nomesLeves.join(', ') +
        '. Para marcar alguem, escreva @ seguido do nome, sem numero nenhum.');
    }
    const citadaLeve = String(dados.textoCitado || '').trim();
    if (citadaLeve) {
      partesLeves.push('\nMensagem citada integral (e sobre ela que a pessoa pergunta):\n' +
        citadaLeve.slice(0, 2000));
    }
    // Fio grupo->PV: so o que a pessoa pediu/citou, nunca janela do
    // grupo nem falas de terceiros. E a base da continuacao no PV.
    if (tipoContrato === 'continuacao' && dados.fioPV) {
      const fio = dados.fioPV;
      partesLeves.push('\nFio da continuacao (assunto: ' + (fio.assunto || 'o da citada') + '):' +
        (fio.citada ? '\nExplicacao anterior dele (citada antiga):\n' + String(fio.citada).slice(0, 2000) : '') +
        (fio.pedido ? '\nPedido da pessoa: ' + String(fio.pedido).slice(0, 300) : '') +
        (fio.ultimaResposta ? '\nUltima continuacao ja enviada no PV (nao repetir):\n' +
          String(fio.ultimaResposta).slice(0, 1000) : ''));
    }
    // Janela das 10: lida sempre em RAM pra contextualizar, mas no
    // prompt leve so entra o trecho relevante da continuacao ambigua.
    const janelaLeve = memoriaSegura('janela-leve',
      () => (curta ? curta.buscarJanela(dados.chatId) : []), [])
      .filter((m) => !dados.messageId || m.messageId !== dados.messageId);
    if ((contratoAtual.incerto || contratoAtual.continuacao) && tipoContrato !== 'continuacao') {
      const trechoRelevante = janelaLeve.slice(-2);
      if (trechoRelevante.length) {
        partesLeves.push('\nTrecho recente relevante (so pra situar a continuacao):\n' +
          formatarTurnos(trechoRelevante, 300));
      }
    }
    if (contratoAtual.motivo === 'identidade-propria') {
      partesLeves.push('\n' + identidade.notaContextoIdentidade());
    }
    return {
      contexto: partesLeves.join('\n').slice(0, contratoAtual.orcamento.contextoChars + 2000),
      historicoCurto: []
    };
  }
  const partes = ['\n' + identidade.notaContextoIdentidade()];
  const nomesPessoas = [...new Set(((dados.pessoas || []).map((p) => p.nome)).filter(Boolean))];
  if (nomesPessoas.length) {
    partes.push('\nQuem chamou: ' + (dados.nomeRemetente || 'participante') +
      '. Pessoas nesta conversa: ' + nomesPessoas.join(', ') +
      '. Para marcar alguem, escreva @ seguido do nome, sem numero nenhum.');
  }
  if (dados.notaLuares) partes.push('\n' + dados.notaLuares);
  const citadaIntegral = String(dados.textoCitado || '').trim();
  if (citadaIntegral) {
    // Citada integral entra no contexto antes de busca/LLM: pergunta
    // curta se resolve por ela, nunca pedindo repetir titulo/assunto.
    partes.push('\nMensagem citada integral (autor: ' +
      (dados.nomeAutorCitado || (dados.respondeuBot ? 'Jarves' : 'participante')) +
      '), e sobre ela que a pessoa pergunta:\n' + citadaIntegral.slice(0, 2000) +
      '\nResolva a pergunta atual por esta citada; nunca peca pra repetir titulo, assunto ou conteudo que ja esta nela.');
  }
  const janela = memoriaSegura('janela', () => (curta ? curta.buscarJanela(dados.chatId) : []), [])
    .filter((m) => !dados.messageId || m.messageId !== dados.messageId);
  if (janela.length) {
    partes.push('\nUltimas mensagens do chat (so para se situar no assunto):\n' + formatarTurnos(janela, 1200));
  }
  const trocas = memoriaSegura('curta-buscar', () => (curta ? curta.buscar(dados.chatId) : []), []);
  if (trocas.length) {
    partes.push('\nConversas anteriores suas neste chat:\n' + formatarTurnos(trocas.slice(-6), 1000));
  }
  const fatosRelevantes = memoriaSegura('fatos-buscar', () => (fatos ? fatos.buscarFatos(dados.chatId, dados.texto) : []), []);
  if (fatosRelevantes.length) {
    partes.push('\nFatos ja aprovados deste grupo:\n' +
      fatosRelevantes.map((f) => '- ' + f.texto).join('\n').slice(0, 1000));
  }
  const resumoTemas = memoriaSegura('temas-buscar', () => (temas ? temas.buscarResumo(dados.chatId, dados.texto) : ''), '');
  if (resumoTemas) {
    partes.push('\nTemas de estudo do grupo:\n' + resumoTemas.slice(0, 800));
  }
  return { contexto: partes.join('\n').slice(0, 3500), historicoCurto: [...janela, ...trocas] };
}

// Salva so a troca em que o bot participou.
function salvarTrocaCurta(dados, textoResposta) {
  if (!curta || !textoResposta) return;
  const limpo = pessoasUtil.sanitizarTextoParaLeitura(textoResposta, dados.pessoas || []);
  const r = memoriaSegura('curta-salvar', () => curta.adicionarTroca(dados.chatId, dados, limpo), null);
  if (r && !r.ok && r.motivo !== 'bot_nao_participou') {
    console.error('[memoria] troca nao salvou na curta:', r.motivo);
  }
}

function sincronizarTemas(chatId) {
  if (!temas || !fatos) return;
  memoriaSegura('temas-sincronizar', () => temas.sincronizarComFatos(chatId, fatos.buscarFatos(chatId)), null);
}

// Aviso de correcao resolvida vai no PV da dona, nunca no grupo.
async function avisarDonaPV(sock, aviso) {
  if (!aviso) return false;
  const numero = String((donaConfig && donaConfig.DONA_NUMERO) || '').replace(/\D/g, '');
  const lid = String((donaConfig && donaConfig.DONA_LID) || '').replace(/\D/g, '');
  const destino = numero.length >= 10 ? numero + '@s.whatsapp.net'
    : lid.length >= 10 ? lid + '@lid' : '';
  if (!destino) {
    console.error('[memoria] aviso para a dona nao enviado: DONA_NUMERO nao configurado.');
    return false;
  }
  try {
    const preparado = await pessoasUtil.prepararTextoComMencoes(sock, aviso, {});
    await sock.sendMessage(destino, { text: preparado.texto });
    return true;
  } catch (e) {
    console.error('[memoria] aviso para a dona falhou:', e.message);
    return false;
  }
}

// Tentativa de burla com recado da dona: avisa a dona no PV (com dedupe),
// so nome de exibicao e resumo, sem JID cru e sem o texto do pedido.
async function avisarTentativaBurla(sock, dados, avaliacao) {
  if (!avaliacao || !avaliacao.avisarDona) return false;
  if (avisoBurlaRecente(dados)) return false;
  const quem = String(dados.nomeRemetente || 'participante').replace(/@?\d{8,}/g, '').trim() || 'participante';
  const onde = dados.ehGrupo ? 'num grupo' : 'no PV';
  const aviso = 'Tentativa de burla: ' + quem + ' tentou ' + (avaliacao.resumo || 'usar recado seu') +
    ' ' + onde + '. Recusei e nao obedeci.' + pvMod.DEBOCHE;
  const enviado = await avisarDonaPV(sock, aviso);
  if (enviado) registrarAvisoBurla(dados);
  return enviado;
}

// --- Continuar no PV de verdade ---
// Oferta registrada por chat+quem chamou: so essa pessoa aceita ou recusa,
// ninguem rouba o PV de quem foi ofertado. Aceite so entra chamando ele
// de novo ("Jarves, sim", @ ou citada dele): oferta pendente sozinha nao
// ressuscita conversa de grupo sem chamada.
function pendentePVValido(chave) {
  const pendPV = pendentesPV.get(chave);
  if (!pendPV) return null;
  if (pendenteExpirou(pendPV)) {
    apagarPendente(pendentesPV, chave);
    return null;
  }
  return pendPV;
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

function temOfertaPVPara(dados) {
  if (!dados || !dados.ehGrupo) return false;
  if (!pendentePVValido(chavePendente(dados))) return false;
  return pvMod.aceitePV(dados.texto) || pvMod.recusaPV(dados.texto) || !!dados.mandaNoPV;
}

// --- Pacote grupo->PV: so volta pro PV o que a pessoa pediu ---
// Citada integral + assunto + pedido + resto. NUNCA janela do grupo
// nem falas de terceiros (privacidade e assunto certo).
function extrairAssuntoPacote(texto) {
  const t = String(texto || '').trim();
  if (!t) return '';
  const m = t.match(/^([A-ZÀ-Ú][\wÀ-ú.-]*(?:\s+[A-ZÀ-Ú][\wÀ-ú.-]*)?)\s+(é|eh)\b/);
  if (m) return m[1];
  const primeira = t.split('\n')[0].replace(/^[\s💡✨🎬🍿🙄😅😊]+/u, '').trim();
  if (/^(isso|essa|esse|aquilo|aqui|entao|pois|bom|olha)\b/i.test(primeira)) return '';
  return primeira.split(/\s+/).slice(0, 6).join(' ').slice(0, 60);
}

function pacotePV(dados, pendPV, pendente, extras = {}) {
  const citada = String(extras.citada || (pendPV && pendPV.citada) ||
    dados.textoCitado || '').trim();
  const resto = String(extras.resto || (pendPV && pendPV.resto) ||
    (pendente && pendente.resto) || '');
  const pedido = String(extras.pedido || (pendPV && pendPV.pedido) ||
    dados.texto || '').trim();
  const assunto = String(extras.assunto || (pendPV && pendPV.assunto) ||
    extrairAssuntoPacote(citada) || extrairAssuntoPacote(resto) ||
    extrairAssuntoPacote(String(pedido).replace(/^\s*jarv\w*[,:\s]+/i, '')));
  return { citada, resto, pedido, assunto };
}

// Contexto textual do pacote (sem janela): citada dele + pedido dela.
function contextoAssuntoPV(dados, pacote) {
  const pac = pacote || pacotePV(dados, null, null);
  const partes = [];
  if (pac.citada) partes.push('Jarves: ' + pac.citada.slice(0, 1500));
  if (pac.pedido) partes.push((dados.nomeRemetente || 'Pessoa') + ': ' + pac.pedido.slice(0, 300));
  return partes.join('\n').slice(0, 1800);
}

function registrarOfertaPV(dados, contexto, resto, extras = {}) {
  if (!dados.ehGrupo) return;
  const pac = pacotePV(dados, null, null, { ...extras, resto });
  definirPendente(pendentesPV, chavePendente(dados), {
    chatId: dados.chatId,
    remetente: dados.remetente,
    nome: dados.nomeRemetente || 'participante',
    contexto: String(contexto || contextoAssuntoPV(dados, pac)).slice(0, 1800),
    citada: pac.citada.slice(0, 3000),
    assunto: pac.assunto,
    pedido: pac.pedido.slice(0, 300),
    resto: pac.resto,
    criadoEm: Date.now()
  });
}

// Fio no lado do PV, por destino (pessoa): o PV lembra so desse fio,
// com expiracao de 5h. Nada do grupo alem do pacote entra aqui.
function registrarFioPV(destino, dados, pacote, ultimaResposta) {
  if (!destino) return;
  definirPendente(fiosPV, destino, {
    assunto: pacote.assunto || '',
    citada: String(pacote.citada || '').slice(0, 3000),
    pedido: String(pacote.pedido || '').slice(0, 300),
    ultimaResposta: String(ultimaResposta || '').slice(0, 1000),
    criadoEm: Date.now()
  });
}

function pegarFioPV(dados) {
  if (!dados || dados.ehGrupo) return null;
  const fio = fiosPV.get(dados.chatId);
  if (!fio) return null;
  if (pendenteExpirou(fio)) {
    apagarPendente(fiosPV, dados.chatId);
    return null;
  }
  return fio;
}

// Manda a continuacao no PV de quem pediu/aceitou: resto guardado ou
// continuacao gerada da citada antiga. Lanca se o envio falhar, para
// quem chama avisar no grupo. Destino nunca aparece no texto.
async function enviarContinuacaoPV(sock, dados, pendPV, pendente) {
  const destino = await pessoasUtil.resolverJidPV(sock, dados);
  if (!destino) throw new Error('sem destino de PV');
  const pacote = pacotePV(dados, pendPV, pendente);
  let corpo;
  if (pacote.resto) {
    corpo = 'Continuando daqui:' + pvMod.EMOJI_PV + '\n\n' + pacote.resto;
  } else if (pacote.citada) {
    // Citada antiga vira base: gera a continuacao dela, sem despejar
    // janela do grupo nem repetir a explicacao citada.
    let continuacao = '';
    try {
      const contratoCont = contratoMod.classificarContrato(
        'queria a continuacao disso', {
          respondeuBot: true, textoCitado: pacote.citada,
          fioPV: { assunto: pacote.assunto, citada: pacote.citada }
        });
      // Citada antiga so diz o assunto: confere na fonte principal da
      // pasta (sites/registros oficiais), corrigindo detalhe velho.
      const oficial = await baseOficialPara(contratoCont.fonteOficial);
      const prompt = (pacote.pedido || 'Queria a continuacao disso') +
        '\n\nFio da continuacao (assunto: ' + (pacote.assunto || 'o da citada') + '):' +
        '\nExplicacao anterior dele (citada antiga, pode estar desatualizada):\n' +
        pacote.citada.slice(0, 2000) +
        oficial.bloco + oficial.instrucao +
        contratoMod.instrucaoContrato(contratoCont);
      continuacao = await gerarComCompletude(prompt,
        { ...dados, textoCitado: pacote.citada }, contratoCont);
      if (oficial.temBase) {
        const porta = pistas.portaSaidaFactual(continuacao, {
          base: oficial.base.blocoRefinado,
          pergunta: pacote.pedido || '',
          citada: pacote.citada
        });
        continuacao = porta.texto;
      }
    } catch (e) {
      console.log('[pv] gerar continuacao falhou:', e.message);
    }
    corpo = continuacao
      ? 'Continuando daqui:' + pvMod.EMOJI_PV + '\n\n' +
        (pacote.assunto ? 'Assunto: ' + pacote.assunto + '\n\n' : '') + continuacao
      : 'Continuando daqui:' + pvMod.EMOJI_PV + '\n\n' +
        'O assunto e ' + (pacote.assunto || 'o da mensagem que voce citou') +
        '. Me fala daqui que eu sigo contigo.';
  } else {
    corpo = 'Continuando daqui:' + pvMod.EMOJI_PV + '\n\nMe fala daqui que eu sigo contigo.';
  }
  for (const parte of dividirTexto(corpo, 3500)) {
    await enviarTextoUnico(sock, destino, parte, undefined, dados);
  }
  registrarFioPV(destino, dados, pacote, corpo);
  // Troca curta no PV (so a troca com ele, naquele chat).
  salvarTrocaCurta({ ...dados, chatId: destino, ehGrupo: false, foiChamado: true }, corpo);
  definirPendente(ultimosPV, chavePendente(dados), {
    trecho: String(pacote.resto || pacote.assunto || corpo).slice(0, 600),
    criadoEm: Date.now()
  });
  return destino;
}

// Aceite/recusa de oferta e pedido direto de PV. Retorna true se tratou.
async function tratarPedidoPV(sock, dados, msgOriginal, pendente, chave, concluirAmpulheta) {
  // "O que voce mandou no PV?": responde com o registro do envio, nunca
  // cai em resumo de estudo nem inventa conteudo.
  if (pvMod.perguntaSobrePV(dados.texto)) {
    const ultimo = ultimosPV.get(chave);
    let resposta;
    if (ultimo && !pendenteExpirou(ultimo) && ultimo.trecho) {
      resposta = 'Mandei a continuação da conversa no seu PV: "' +
        String(ultimo.trecho).replace(/\s+/g, ' ').slice(0, 300) + '"' +
        (dados.ehGrupo ? pvMod.DEBOCHE : pvMod.EMOJI_PV);
    } else {
      resposta = 'Não tenho registro recente de ter mandado algo no seu PV. Se quiser, pede que eu mando.' +
        (dados.ehGrupo ? pvMod.DEBOCHE : pvMod.EMOJI_PV);
    }
    salvarTrocaCurta(dados, resposta);
    await responder(sock, dados, resposta, msgOriginal);
    await concluirAmpulheta();
    return true;
  }
  const pendPV = pendentePVValido(chave);
  const pedidoDireto = !!dados.mandaNoPV;

  if (!dados.ehGrupo) {
    if (pedidoDireto) {
      await responder(sock, dados, pvMod.MENSAGENS.jaNoPV, msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    return false;
  }

  if (pendPV && pvMod.recusaPV(dados.texto) && !pedidoDireto) {
    apagarPendente(pendentesPV, chave);
    if (pvMod.continuaAqui(dados.texto) && pendente && pendente.resto) {
      const r = await continuarResposta(sock, { ...dados, mandaNoPV: false }, pendente, msgOriginal);
      if (r.fim || r.expirado || r.parado || r.semPendente) apagarPendente(pendentes, chave);
      else if (r.pendenteAtualizado) definirPendente(pendentes, chave, r.pendenteAtualizado);
    } else {
      await responder(sock, dados, pvMod.MENSAGENS.recusaAck, msgOriginal);
    }
    await concluirAmpulheta();
    return true;
  }

  const aceite = pendPV && pvMod.aceitePV(dados.texto);
  if (!aceite && !pedidoDireto) return false;

  // Pedido direto sem oferta previa: registra antes de enviar, para uma
  // falha poder ser tentada de novo com um "sim".
  const pacDireto = pacotePV(dados, null, pendente);
  const oferta = pendPV || {
    chatId: dados.chatId,
    remetente: dados.remetente,
    nome: dados.nomeRemetente || 'participante',
    contexto: contextoAssuntoPV(dados, pacDireto),
    citada: pacDireto.citada.slice(0, 3000),
    assunto: pacDireto.assunto,
    pedido: pacDireto.pedido.slice(0, 300),
    resto: pacDireto.resto,
    criadoEm: Date.now()
  };
  if (!pendPV) definirPendente(pendentesPV, chave, oferta);

  try {
    await enviarContinuacaoPV(sock, dados, oferta, pendente);
  } catch (e) {
    if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-pv', e, { fatal: true });
    await responder(sock, dados, pvMod.MENSAGENS.falhaGrupo, msgOriginal);
    await concluirAmpulheta();
    return true; // Pendente fica: pode tentar de novo
  }
  apagarPendente(pendentesPV, chave);
  if (pendente) apagarPendente(pendentes, chave); // Resto inteiro foi pro PV
  await responder(sock, dados, pvMod.MENSAGENS.confirmacaoGrupo, msgOriginal);
  await concluirAmpulheta();
  return true;
}

// Evidencia a partir da base factual ja preparada: pesquisa confirma quando
// os trechos refinados batem com a afirmacao, sem contradicao entre fontes;
// logica confirma quando, alem disso, ha justificativa ou confirmacao direta.
function montarEvidencia(afirmacao, textoOriginal, baseFactual) {
  const trechos = (baseFactual && baseFactual.trechos) || [];
  const fontes = ((baseFactual && baseFactual.linksPermitidos) || []).filter(Boolean);
  const termos = textoUtil.palavrasChave(afirmacao).length;
  // Polaridade importa: fonte afirmando o contrario nao confirma a afirmacao
  // so porque as palavras batem ("defendia" x "nao defendia").
  const afirmacaoNegada = (' ' + textoUtil.normalizar(afirmacao) + ' ').includes(' nao ');
  let maiorOverlap = 0;
  for (const t of trechos) {
    const trechoNegado = (' ' + textoUtil.normalizar((t.titulo || '') + ' ' + (t.trecho || '')) + ' ').includes(' nao ');
    if (trechoNegado !== afirmacaoNegada) continue;
    const overlap = textoUtil.contarPalavrasComuns(afirmacao, (t.titulo || '') + ' ' + (t.trecho || ''));
    if (overlap > maiorOverlap) maiorOverlap = overlap;
  }
  const semContradicao = !baseFactual || !(baseFactual.contradicoes || []).length;
  const pesquisaConfirma = fontes.length > 0 && trechos.length > 0 && semContradicao &&
    maiorOverlap >= 2 && maiorOverlap >= Math.ceil(termos * 0.35);
  const logicaConfirma = pesquisaConfirma &&
    (textoUtil.temJustificativa(textoOriginal) || maiorOverlap >= 3 ||
      ((baseFactual && baseFactual.fatosRefinados) || []).length > 0);
  return {
    pesquisaConfirma,
    logicaConfirma,
    fontes,
    resumo: trechos.map((t) => t.titulo).filter(Boolean).join('; ').slice(0, 500)
  };
}

// Candidato a fato, conservador: so correcao explicita, opiniao justificada
// ou afirmacao de estudo. Conversa comum e pergunta nunca viram fato.
function extrairCandidatoFato(dados) {
  const bruto = String(dados.texto || '').trim();
  const interpretacao = dados.interpretacaoLuares;
  if (interpretacao && interpretacao.temOcorrencia && interpretacao.tipo !== 'dona' &&
      /\b(luares|lua|luar|lu)\b/i.test(bruto)) {
    return null; // Lua ou ambiguo: nao salva fato, nao abre disputa, nao avisa a dona
  }
  if (!bruto || bruto.length < 25) return null;
  if (/https?:\/\//i.test(bruto)) return null; // Link tem fluxo proprio
  const semChamada = bruto.replace(/^\s*(jarv\w*|jarvis|jarves)[,:\s]+/i, '').trim();
  const t = textoUtil.normalizar(semChamada);
  const ehPergunta = semChamada.includes('?') && /^(o que|como|qual|onde|quando|quem|por que)\b/.test(t);

  const ehCorrecaoExplicita = /(na verdade|corrigindo|isso esta errado|isso ta errado|esta errado|ta errado)/.test(t);
  if (ehCorrecaoExplicita && !ehPergunta) {
    const afirmacao = semChamada
      .replace(/^(na verdade|corrigindo)[,:\s]+/i, '')
      .replace(/\b(isso esta errado|isso ta errado|esta errado|ta errado)\b[,:\s]*/i, '')
      .trim();
    if (afirmacao.length >= 20) return { texto: afirmacao, motivo: 'correcao' };
    return null;
  }
  if (ehPergunta) return null;

  if (textoUtil.eOpiniao(semChamada)) {
    if (!textoUtil.temJustificativa(semChamada)) return null; // Opiniao solta: nem candidato
    const afirmacao = semChamada
      .replace(/^(eu acho que|eu acho|na minha opiniao|pra mim)[,:\s]+/i, '')
      .trim();
    if (afirmacao.length >= 20) return { texto: afirmacao, motivo: 'opiniao_justificada' };
    return null;
  }

  if (textoUtil.temSinalEstudo(semChamada) && /\b(e|foi|era|defendia|defende|significa|representa)\b/.test(t)) {
    return { texto: semChamada, motivo: 'afirmacao_estudo' };
  }
  return null;
}

function temaSugeridoPara(chatId, texto) {
  if (!temas) return '';
  const existentes = memoriaSegura('temas-listar', () => temas.buscarTemas(chatId), {});
  const t = textoUtil.normalizar(texto);
  for (const nome of Object.keys(existentes || {})) {
    if (nome && nome !== 'geral' && t.includes(nome)) return nome;
  }
  return '';
}

// Completa nome de pessoa mencionada: compara o mentionedJid com os
// participantes do grupo (telefone OU LID), aproveita o nome de quem ja
// falou na janela sob qualquer formato e troca "@participante" do texto
// pelo nome de verdade. Sem nome, o placeholder fica so no texto interno;
// a saida marca pelo JID (prepararTextoComMencoes), nunca "@participante".
async function enriquecerPessoas(sock, dados) {
  if (!Array.isArray(dados.pessoas) || !dados.pessoas.length) return;
  try {
    await pessoasUtil.enriquecerComParticipantesGrupo(sock, dados);
  } catch {}
  const janela = memoriaSegura('janela-pessoas', () => (curta ? curta.buscarJanela(dados.chatId) : []), []);
  for (const item of janela) {
    if (!item.remetente || !item.nome || item.nome === 'participante') continue;
    pessoasUtil.registrarIdentidade([item.remetente, item.remetenteAlt], item.nome);
    const pessoa = pessoasUtil.acharPorNumero(dados.pessoas, pessoasUtil.numeroDoJid(item.remetente)) ||
      pessoasUtil.acharPorNumero(dados.pessoas, pessoasUtil.numeroDoJid(item.remetenteAlt));
    if (pessoa && pessoa.nome === 'participante') pessoa.nome = item.nome;
  }
  // Cache de identidade pode ter nome sob o outro formato apos a ponte.
  for (const pessoa of dados.pessoas) {
    if (pessoa.nome !== 'participante') continue;
    const conhecida = pessoasUtil.identidadeConhecida(pessoa.jids);
    if (conhecida && conhecida.nome) {
      pessoa.nome = conhecida.nome;
      for (const j of conhecida.jids) if (!pessoa.jids.includes(j)) pessoa.jids.push(j);
    }
  }
  const mencionados = dados.mencionados || [];
  let indice = 0;
  const trocar = (texto) => String(texto || '').replace(/@participante\b/g, () => {
    while (indice < mencionados.length) {
      const pessoa = pessoasUtil.acharPorNumero(dados.pessoas, pessoasUtil.numeroDoJid(mencionados[indice++]));
      if (pessoa && pessoa.nome !== 'participante') return '@' + pessoa.nome;
    }
    return '@participante';
  });
  dados.texto = trocar(dados.texto);
  indice = 0;
  dados.textoCitado = trocar(dados.textoCitado);
}

// Luares (dona) x lua/luar (astro): classifica com mencao/citacao reais e
// a janela recente, e deixa a nota pronta para o contexto do LLM.
function classificarMensagemLuares(dados) {
  const janela = memoriaSegura('janela-luares', () => (curta ? curta.buscarJanela(dados.chatId) : []), []);
  const contextoRecente = janela
    .filter((m) => !dados.messageId || m.messageId !== dados.messageId)
    .map((m) => m.texto)
    .join(' ');
  const mencionouDona = (dados.mencionados || []).some(
    (j) => donaMod && donaMod.ehDona && donaMod.ehDona({ remetente: j })
  );
  const citouDona = !!(dados.participanteCitado && donaMod && donaMod.ehDona &&
    donaMod.ehDona({ remetente: dados.participanteCitado }));
  const interpretacao = luaresMod.classificarLuares(
    (dados.texto || '') + (dados.textoCitado ? ' ' + dados.textoCitado : ''),
    { mencionouDona, citouDona, contextoRecente }
  );
  dados.interpretacaoLuares = interpretacao;
  dados.notaLuares = interpretacao.notaContexto;
  dados.mencionouDona = mencionouDona;
  dados.citouDona = citouDona;
  return interpretacao;
}

// Continuidade de disputa vem antes do fluxo normal: uma pergunta so no
// grupo, resolucao avisa a dona no PV. Retorna true se tratou a mensagem.
async function tratarContinuacaoDisputa(sock, dados, msgOriginal, concluirAmpulheta) {
  if (!fatos) return false;
  const disputa = memoriaSegura('fatos-disputa-ativa', () => fatos.buscarDisputaAtiva(dados.chatId), null);
  if (!disputa) return false;
  const decisao = memoriaSegura('fatos-e-continuacao', () => fatos.eContinuacaoDaDisputa(dados, disputa), null);
  if (!decisao || !decisao.eContinuacao) return false; // Pergunta nova: disputa fica pendente

  const baseFactual = await prepararBaseFactual(disputa.novo + ' ' + dados.texto);
  // Disputa sobre preco: dado financeiro com timestamp entra como evidencia
  // do momento (preco nao vira fato permanente).
  if (financeiro) {
    try {
      const janelaDisputa = memoriaSegura('janela-disputa-financeiro', () => (curta ? curta.buscarJanela(dados.chatId) : []), []);
      const classFin = financeiro.classificar(disputa.novo + ' ' + dados.texto, {
        contextoRecente: janelaDisputa.map((m) => m.texto).join(' ')
      });
      if (classFin.financeiro && !classFin.escopoCompraVenda && classFin.ativos.length) {
        const consultaFin = await financeiro.consultar(classFin);
        if (consultaFin.resultados.length) {
          baseFactual.trechos = [...(baseFactual.trechos || []), {
            titulo: 'Dado financeiro com data/hora',
            trecho: financeiro.montarEvidencia(consultaFin),
            link: ''
          }];
        }
      }
    } catch (e) {
      console.error('[financeiro] evidencia de disputa falhou:', e.message);
    }
  }
  const evidencia = montarEvidencia(disputa.novo, dados.texto, baseFactual);
  const resultado = memoriaSegura('fatos-continuar-disputa', () => fatos.continuarDisputaPorMensagem(
    dados.chatId, dados,
    { evidencia, quemFalou: dados.nomeRemetente || 'participante', temaSugerido: temaSugeridoPara(dados.chatId, disputa.novo) }
  ), null);
  if (!resultado || !resultado.eContinuacao) return false;

  let textoResposta = '';
  if (resultado.resolvido) {
    sincronizarTemas(dados.chatId);
    await avisarDonaPV(sock, resultado.avisoParaDona);
    textoResposta = 'Fechou. Fica assim: ' + resultado.novo;
  } else if (resultado.parou) {
    textoResposta = resultado.pergunta || 'Beleza, deixo quieto.';
  } else if (resultado.pergunta) {
    textoResposta = resultado.pergunta;
  }
  if (!textoResposta) return false;
  salvarTrocaCurta(dados, textoResposta);
  await responder(sock, dados, textoResposta, msgOriginal);
  await concluirAmpulheta();
  return true;
}

// "Voce mentiu/errou" citando fala dele: conferencia, nao defesa
// automatica. Identidade confere contra a verdade do codigo; fato do
// mundo confere com pesquisa + logica (mesma evidencia da disputa).
// Com a fala citada na frente, "nao lembro" e proibido.
async function tratarAcusacao(sock, dados, msgOriginal, concluirAmpulheta) {
  if (!identidade.detectarAcusacao(dados.texto)) return false;
  const citado = String(dados.textoCitado || '').trim();
  const dirigida = dados.respondeuBot || citado ||
    /\b(jarv\w*|voce|vc|tu)\b/.test(textoUtil.normalizar(dados.texto));
  if (!dirigida) return false;

  let textoResposta = '';
  if (!citado) {
    textoResposta = 'Qual fala minha? Cita ela aí que eu confiro na hora, sem chute.' + pvMod.DEBOCHE;
  } else if (identidade.afirmacaoFalsaIdentidade(citado)) {
    textoResposta = identidade.correcaoIdentidade(citado);
  } else if (identidade.afirmacaoSobreIdentidade(citado)) {
    textoResposta = 'Nessa eu não menti: ' + identidade.respostaIdentidade();
  } else {
    const baseFactual = await prepararBaseFactual(citado);
    const evidencia = montarEvidencia(citado, citado, baseFactual);
    const trechos = baseFactual.trechos || [];
    const citadoNegado = (' ' + textoUtil.normalizar(citado) + ' ').includes(' nao ');
    const trechoContrario = trechos.find((t) => {
      const textoTrecho = (t.titulo || '') + ' ' + (t.trecho || '');
      if (textoUtil.contarPalavrasComuns(citado, textoTrecho) < 2) return false;
      const trechoNorm = ' ' + textoUtil.normalizar(textoTrecho) + ' ';
      const citadoNorm = ' ' + textoUtil.normalizar(citado) + ' ';
      // Negacao colada na palavra-chave ("nao e plana" x "e plana")
      // refuta mesmo se outra negacao da frase igualar a polaridade geral.
      const negacaoColada = textoUtil.palavrasChave(citado).some((palavra) =>
        (trechoNorm.includes(' nao e ' + palavra + ' ') || trechoNorm.includes(' nao foi ' + palavra + ' ')) &&
        !citadoNorm.includes(' nao e ' + palavra + ' ') && !citadoNorm.includes(' nao foi ' + palavra + ' '));
      if (negacaoColada) return true;
      const trechoNegado = trechoNorm.includes(' nao ');
      return trechoNegado !== citadoNegado;
    });
    if (evidencia.pesquisaConfirma && !trechoContrario) {
      const fonte = trechos[0] ? (trechos[0].titulo || '') : '';
      textoResposta = 'Conferi a fala citada e sustento: ' + citado.slice(0, 300) +
        (fonte ? ' Fonte: ' + fonte + '.' : '') + pvMod.DEBOCHE;
    } else if (trechoContrario || (baseFactual.contradicoes || []).length) {
      const correcao = trechoContrario
        ? String(trechoContrario.trecho || trechoContrario.titulo || '').slice(0, 400)
        : String(baseFactual.contradicoes[0] || '').slice(0, 400);
      textoResposta = 'Errei nessa. Conferindo a fala citada: ' + correcao + pvMod.DEBOCHE;
    } else {
      textoResposta = 'Conferi a fala citada, mas não consegui confirmar nem refutar com a pesquisa. ' +
        'Não vou inventar uma correção.' + pvMod.DEBOCHE;
    }
  }
  if (identidade.temNaoLembro(textoResposta)) {
    textoResposta = identidade.respostaIdentidade();
  }
  salvarTrocaCurta(dados, textoResposta);
  await responder(sock, dados, textoResposta, msgOriginal);
  await concluirAmpulheta();
  return true;
}


// Boas-vindas MANUAL: so quando chamam ele pedindo ("da bem-vinda a
// @pessoa, jarv"), qualquer membro pode pedir. Nunca automatico pra
// quem entra, nunca em conversa comum. Alvo: pessoa marcada
// (mentionedJid, LID<->telefone resolvido em pessoas.js); sem marcacao,
// autor da mensagem citada; sem alvo no grupo, pergunta quem e. Varias
// pessoas marcadas: uma cartinha so, marcando todas. No PV, a cartinha
// vai pra propria pessoa que pediu. O envio e direto (sem passar pelo
// prepararTextoComMencoes) pra cartinha sair identica a aprovada,
// trocando so "@pessoa" pela mencao real.
async function tratarBoasVindas(sock, dados, msgOriginal, concluirAmpulheta) {
  if (!boasVindas.ehPedidoBoasVindas(dados.texto, dados)) return false;

  const numerosBot = new Set((dados.idsBot || []).map((j) => pessoasUtil.numeroDoJid(j)).filter(Boolean));
  const ehBot = (jid) => numerosBot.has(pessoasUtil.numeroDoJid(jid));
  const pessoas = dados.pessoas || [];

  const alvos = [];
  const vistos = new Set();
  const adicionarAlvo = (pessoa) => {
    if (!pessoa || !pessoa.jids || !pessoa.jids.length) return;
    const chaveAlvo = pessoa.jidPreferido || pessoa.jids[0];
    if (vistos.has(chaveAlvo)) return;
    vistos.add(chaveAlvo);
    alvos.push(pessoa);
  };

  for (const jid of dados.mencionados || []) {
    if (!jid || ehBot(jid)) continue; // Ele mesmo marcado nao e alvo
    adicionarAlvo(pessoasUtil.acharPorNumero(pessoas, pessoasUtil.numeroDoJid(jid)) ||
      pessoasUtil.montarPessoas([{ jids: [jid], nome: '' }])[0]);
  }
  if (!alvos.length && dados.participanteCitado && !ehBot(dados.participanteCitado)) {
    adicionarAlvo(pessoasUtil.acharPorNumero(pessoas, pessoasUtil.numeroDoJid(dados.participanteCitado)) ||
      pessoasUtil.montarPessoas([{ jids: [dados.participanteCitado], nome: '' }])[0]);
  }
  if (!alvos.length && !dados.ehGrupo) {
    // PV: cartinha pra quem pediu.
    adicionarAlvo(pessoasUtil.acharPorNumero(pessoas, pessoasUtil.numeroDoJid(dados.remetente)) ||
      pessoasUtil.montarPessoas([{ jids: [dados.remetente, dados.remetenteAlt], nome: dados.nomeRemetente }])[0]);
  }

  if (!alvos.length) {
    const pergunta = 'Bem-vinda pra quem? Marca a pessoa aí que eu mando a cartinha.' + pvMod.DEBOCHE;
    salvarTrocaCurta(dados, pergunta);
    await responder(sock, dados, pergunta, msgOriginal);
    await concluirAmpulheta();
    return true;
  }

  const mentions = [];
  for (const pessoa of alvos) {
    const jid = await pessoasUtil.resolverJidMencao(sock, pessoa, dados);
    if (jid && !mentions.includes(jid)) mentions.push(jid);
  }
  const mencoesTexto = mentions.map((jid) => '@' + pessoasUtil.numeroDoJid(jid)).join(' ');
  const cartinha = boasVindas.montarCartinha(mencoesTexto);
  if (!cartinha || !mentions.length) {
    const falha = 'Não consegui marcar a pessoa pra mandar a cartinha. Marca ela de novo aí.' + pvMod.DEBOCHE;
    salvarTrocaCurta(dados, falha);
    await responder(sock, dados, falha, msgOriginal);
    await concluirAmpulheta();
    return true;
  }
  const conteudo = { text: cartinha, mentions };
  if (msgOriginal) await sock.sendMessage(dados.chatId, conteudo, { quoted: msgOriginal });
  else await sock.sendMessage(dados.chatId, conteudo);
  salvarTrocaCurta(dados, cartinha);
  await concluirAmpulheta();
  return true;
}

// Gera com o orcamento do contrato e valida completude: truncou
// (teto/frase/bloco aberto), continua UMA vez e mescla; ainda
// incompleto, apara a cauda e oferece continuar. Nunca entrega
// frase ou bloco cortado no meio.
async function gerarComCompletude(prompt, dados, contratoAtual) {
  const chamar = async (textoPrompt, maxTokens) => {
    if (typeof llm.responderMeta === 'function') {
      return llm.responderMeta(textoPrompt, dados.textoCitado, { maxTokens });
    }
    return { texto: await llm.responder(textoPrompt, dados.textoCitado, { maxTokens }), finishReason: '' };
  };
  let meta = await chamar(prompt, contratoAtual.orcamento.maxTokens);
  let texto = meta.texto;
  let validacao = contratoMod.validarCompletude(texto, { finishReason: meta.finishReason });
  if (!validacao.completa) {
    try {
      const continuacao = await chamar(
        'Continue EXATAMENTE de onde o texto abaixo parou, sem repetir nada, ' +
        'sem recomecar e fechando frase/bloco abertos:\n\n' + texto.slice(-1500),
        Math.max(300, contratoAtual.orcamento.maxTokens));
      texto = contratoMod.mesclarContinuacao(texto, continuacao.texto);
      validacao = contratoMod.validarCompletude(texto, { finishReason: continuacao.finishReason });
    } catch (e) {
      console.log('[contrato] continuacao falhou:', e.message);
    }
  }
  if (!validacao.completa) {
    const aparado = contratoMod.apararIncompleto(texto);
    if (aparado && aparado !== texto) {
      texto = aparado + '\n\nQuer que eu continue? 🙄';
    }
  }
  return texto;
}

// Executa o fluxo principal da mensagem recebida no chat
async function orquestrarInterno(sock, dados, msgOriginal) {
  if (!sock || !dados) return; // Ignora chamadas invalidas

  const chave = chavePendente(dados); // Chave do estado pendente
  let pendente = pendentes.get(chave); // Pendente de resposta longa
  if (pendente && pendenteExpirou(pendente)) {
    apagarPendente(pendentes, chave); // Remove pendente expirado
    pendente = null; // Limpa referencia local
  }

  let pendDl = pendentesDownload.get(chave); // Pendente de escolha de download ou formato
  if (pendDl && pendenteDownloadExpirou(pendDl)) {
    apagarPendente(pendentesDownload, chave); // Remove download expirado
    pendDl = null; // Limpa referencia local
  }

  // Comando/pergunta por voz: audio de voz curto sem texto. Transcreve
  // e o texto entra no MESMO fluxo de mensagem escrita (busca factual,
  // financeiro, musica, anti-burla pela identidade de quem enviou).
  // Em grupo so age se comecar chamando ele; conversa alheia, silencio.
  if (!dados.comandoVoz && temPossivelComandoVozPara(dados) && audioMod && letraMod) {
    const alvoVoz = pegarMsgAudioAlvo(msgOriginal);
    const ouvidaVoz = alvoVoz
      ? await baixarETranscreverAudio(sock, alvoVoz, audioMod.LIMITE_SEGUNDOS_VOZ)
      : { erro: 'sem alvo' };
    if (ouvidaVoz.erro || !ouvidaVoz.texto) {
      if (!dados.ehGrupo) {
        await responder(sock, dados, ouvidaVoz.erro || 'Não consegui ouvir esse áudio. Manda em texto que eu respondo. 🙄', msgOriginal);
      }
      return;
    }
    const comando = audioMod.extrairComandoVoz(ouvidaVoz.texto);
    if (dados.ehGrupo && !comando) return; // Nao chamou ele: nao e pra ele
    const textoVoz = comando || ouvidaVoz.texto;
    return orquestrarInterno(sock, {
      ...dados,
      texto: textoVoz,
      temAudio: false,
      audioPtt: false,
      foiChamado: true,
      comandoVoz: true
    }, msgOriginal);
  }

  // Porta unica tambem aqui: grupo sem chamar ele e silencio total.
  // Pendente, oferta de PV, esclarecimento e escolha de download so
  // continuam quando chamam ele de novo (vocativo, @ real ou citada
  // dele com pedido); sozinhos, nao ressuscitam a conversa.
  if (dados.ehGrupo && !dados.foiChamado) return;

  await enriquecerPessoas(sock, dados); // Nome de exibicao de quem foi mencionado
  classificarMensagemLuares(dados); // Luares dona x lua, com nota para o LLM

  // Autoridade e so de quem enviou (ehDona por numero/LID). Recado alegado
  // da dona nao autoriza nada; pedido de interno/acao restrita de nao-dona
  // e barrado antes de pendentes, disputa e LLM.
  const avaliacaoAutoridade = autoridade.avaliarPedido({
    texto: dados.texto,
    textoCitado: dados.textoCitado,
    ehDona: eDona(dados),
    citouDona: dados.citouDona,
    mencionouDona: dados.mencionouDona
  });
  dados.avaliacaoAutoridade = avaliacaoAutoridade;
  dados.notaAutoridade = avaliacaoAutoridade.notaContexto;

  const inicioResposta = Date.now(); // Orcamento de resposta: ate ~10s
  const deveUsarAmpulheta = !dados.soReagir; // Evita sobrepor reacao simples
  if (deveUsarAmpulheta) {
    await reagirMensagem(sock, msgOriginal, '⏳'); // Marca processamento em andamento
    // "Digitando..." enquanto busca/monta (best-effort, nunca quebra).
    try { if (sock.sendPresenceUpdate) await sock.sendPresenceUpdate('composing', dados.chatId); } catch (e) {}
  }

  let marcouConcluido = false; // Garante conclusao unica da reacao
  const concluirAmpulheta = async () => {
    if (deveUsarAmpulheta && !marcouConcluido) {
      marcouConcluido = true; // Impede reenvio duplicado
      try { if (sock.sendPresenceUpdate) await sock.sendPresenceUpdate('paused', dados.chatId); } catch (e) {}
      await reagirMensagem(sock, msgOriginal, '✅'); // Marca processamento concluido
    }
  };

  let contextoInvariantes = {
    semBase: false,
    contradicoes: [],
    linksPermitidos: []
  }; // Metadados de validacao repassados ao modulo de invariantes

  try {
    // Burla por recado da dona / pedido de interno / acao so-da-dona:
    // recusa curta e deterministica, sem LLM, sem salvar fato ou troca.
    if (avaliacaoAutoridade.barrar) {
      await avisarTentativaBurla(sock, dados, avaliacaoAutoridade);
      await responder(sock, dados, avaliacaoAutoridade.resposta, msgOriginal);
      await concluirAmpulheta();
      return;
    }

    // Acusacao citando fala dele: confere antes de qualquer outro fluxo.
    if (await tratarAcusacao(sock, dados, msgOriginal, concluirAmpulheta)) return;

    // Boas-vindas manual: pedido explicito com pessoa marcada/citada.
    if (await tratarBoasVindas(sock, dados, msgOriginal, concluirAmpulheta)) return;

    // Continuar no PV: aceite/recusa de oferta ou pedido direto.
    if (await tratarPedidoPV(sock, dados, msgOriginal, pendente, chave, concluirAmpulheta)) return;

    // Oferta de traducao da letra: "sim" traduz a letra ja transcrita,
    // sem re-buscar nem re-transcrever. Recusa descarta.
    if (pendDl && pendDl.aguardandoTraducaoLetra) {
      const tCurto = textoUtil.normalizar(dados.texto).replace(/\bjarv\w*\b/g, '').trim();
      const aceitou = /^(sim|quero|manda|pode|traduz)$/.test(tCurto) || /\btraduz/.test(tCurto);
      const recusou = /^(nao|não|deixa)$/.test(tCurto);
      if (aceitou || recusou) {
        const pendLetra = pendDl;
        apagarPendente(pendentesDownload, chave);
        if (recusou) {
          await responder(sock, dados, 'Beleza, fica a original. ☺️🎶', msgOriginal);
          await concluirAmpulheta();
          return;
        }
        try {
          const traducao = await letraMod.traduzirParaPortugues(pendLetra.texto, pendLetra.titulo);
          const tituloTraduzido = (traducao && traducao.titulo) || pendLetra.titulo;
          const textoTraduzido = typeof traducao === 'string' ? traducao : traducao.texto;
          await enviarTextoEmPartes(sock, dados,
            '*' + tituloTraduzido + '* (traduzida pra português) ☺️🎶\n\n' + textoTraduzido, msgOriginal);
          salvarTrocaCurta(dados, 'Letra traduzida de ' + pendLetra.titulo);
        } catch (e) {
          if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-letra-traducao-oferta', e, { fatal: true });
          await responder(sock, dados, 'Não consegui traduzir agora. Tenta de novo daqui a pouco. ☺️🎶', msgOriginal);
        }
        await concluirAmpulheta();
        return;
      }
      // Assunto mudou: nao prende a conversa na oferta.
      apagarPendente(pendentesDownload, chave);
      pendDl = null;
    }

    // Escolha de formato ('musica' ou 'video') apos pergunta de formato de um link pendente
    if (pendDl && pendDl.aguardandoFormato && pendDl.link) {
      const formatoEscolhido = interpretarEscolhaFormato(dados.texto); // Identifica 'musica' ou 'video'
      if (formatoEscolhido) {
        const linkAlvo = pendDl.link; // Guarda link antes de limpar pendente
        apagarPendente(pendentesDownload, chave); // Consome pendente de formato
        try {
          const textoParaBaixar = 'baixa ' + formatoEscolhido + ' ' + linkAlvo; // Monta comando com formato definido
          const resDl = downloads ? await downloads.processarDownload(textoParaBaixar, '') : null; // Executa download
          if (resDl && resDl.caminho) {
            await enviarMidiasBaixadas(sock, dados, resDl, msgOriginal); // Envia cada arquivo no tipo certo (album inteiro)
            await concluirAmpulheta(); // Finaliza ampulheta
            return;
          }
          await responder(sock, dados, (resDl && resDl.erro) || 'Nao consegui baixar essa. Pede para minha dona checar o que houve.', msgOriginal); // Informa falha no download
          await concluirAmpulheta(); // Finaliza ampulheta
          return;
        } catch (e) {
          if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-download-formato', e, { chatId: dados.chatId, fatal: true }); // Registra erro no log
          await responder(sock, dados, 'Nao consegui baixar essa. Pede para minha dona checar o que houve.', msgOriginal); // Responde erro amigavel
          await concluirAmpulheta(); // Finaliza ampulheta
          return;
        }
      }
    }

    // Escolha de download pendente: 1/2/3, primeira/segunda ou nenhuma.
    // Pendente e por chat+remetente: outra pessoa nao rouba a escolha.
    if (pendDl && Array.isArray(pendDl.opcoes) && pendDl.opcoes.length) {
      const textoCurto = String(dados.texto || '').trim().split(/\s+/).filter(Boolean).length <= 4;
      const interpretada = textoCurto && busca && typeof busca.escolherOpcao === 'function'
        ? busca.escolherOpcao(pendDl.opcoes, dados.texto, true)
        : null;
      if (interpretada && interpretada.precisaNovaBusca) {
        apagarPendente(pendentesDownload, chave);
        await responder(sock, dados, 'Beleza. Manda o nome certinho, com o artista se souber. ' + (pendDl.intencao === 'letra' ? '☺️🎶' : (pendDl.tipo || 'musica') === 'musica' ? '🤨' : '🙄'), msgOriginal);
        await concluirAmpulheta();
        return;
      }
      const escolhida = interpretada && interpretada.escolha;
      if (escolhida || eSoNumero(dados.texto)) {
        apagarPendente(pendentesDownload, chave);
        if (!escolhida) {
          await responder(sock, dados, 'Nao achei essa opcao. Manda de novo o nome que eu busco. ' + (pendDl.intencao === 'letra' ? '☺️🎶' : (pendDl.tipo || 'musica') === 'musica' ? '🤨' : '🙄'), msgOriginal);
          await concluirAmpulheta();
          return;
        }
        try {
          const tipo = pendDl.tipo || 'musica';
          // Intencao letra: so texto, audio so interno pra transcrever.
          if (pendDl.intencao === 'letra') {
            await enviarLetra(sock, dados, msgOriginal, escolhida, Boolean(pendDl.querTraducao), chave);
            await concluirAmpulheta();
            return;
          }
          // Mesmo canal de sempre: musica vai pra API MP3 do env.
          const textoParaBaixar = 'baixa ' + tipo + ' ' + escolhida.link;
          const resDl = downloads ? await downloads.processarDownload(textoParaBaixar, '') : null;
          if (resDl && resDl.caminho) {
            await enviarMidiasBaixadas(sock, dados, resDl, msgOriginal);
            await concluirAmpulheta();
            return;
          }
          await responder(sock, dados, (resDl && resDl.erro) || 'Nao consegui baixar essa. Pede para minha dona checar o que houve.', msgOriginal);
          await concluirAmpulheta();
          return;
        } catch (e) {
          if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-download-escolha', e, { chatId: dados.chatId, fatal: true });
          await responder(sock, dados, 'Nao consegui baixar essa. Pede para minha dona checar o que houve.', msgOriginal);
          await concluirAmpulheta();
          return;
        }
      }
    }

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
      return;
    }

    // Interrompe continuacao pendente se o usuario pedir para parar
    if (devePararContinuacao && devePararContinuacao(dados.texto)) {
      apagarPendente(pendentes, chave); // Remove pendente ativo
      await concluirAmpulheta(); // Finaliza ampulheta
      return;
    }

    // Continuacao de disputa de fato vem antes do fluxo normal
    try {
      if (await tratarContinuacaoDisputa(sock, dados, msgOriginal, concluirAmpulheta)) return;
    } catch (e) {
      console.error('[memoria] disputa falhou, seguindo fluxo normal:', e.message);
    }

    // Trata correcao descartando continuacao antiga e isolando o texto corrigido
    if (ehCorrecao && ehCorrecao(dados.texto)) {
      apagarPendente(pendentes, chave); // Descarta resposta anterior em andamento
      dados = { ...dados, texto: extrairCorrecao(dados.texto) }; // Atualiza texto da mensagem
    }

    // Bloqueia assuntos fora do escopo usando exclusivamente a mensagem do non-goals
    if (nonGoals && nonGoals.ehForaDoEscopo && nonGoals.ehForaDoEscopo(dados.texto)) {
      const msgBloqueio = nonGoals.mensagemForaDoEscopo(); // Mensagem oficial de bloqueio
      await responder(sock, dados, msgBloqueio, msgOriginal); // Envia bloqueio
      await concluirAmpulheta(); // Finaliza ampulheta
      return;
    }

    const textoBaixo = String(dados.texto || '').toLowerCase(); // Texto normalizado para checagem de permissao
    const ehDonaAtual = eDona(dados); // Verifica permissao da dona
    const querAgendar = avaliacaoAutoridade.acaoRestrita === 'agendar' || textoBaixo.includes('agendar') || textoBaixo.includes('agenda para') || textoBaixo.includes('agende'); // Detecta pedido de agendamento
    const querMexerMemoria = avaliacaoAutoridade.acaoRestrita === 'memoria' || textoBaixo.includes('apagar memoria') || textoBaixo.includes('apagar memória') || textoBaixo.includes('limpar memoria') || textoBaixo.includes('mexer na memoria'); // Detecta alteracao de memoria

    if (!ehDonaAtual && querAgendar) {
      if (travas && travas.podeAgendar && !travas.podeAgendar(false)) {
        const msgNegado = (donaConfig && donaConfig.MENSAGEM_AGENDAR_NEGADO) || 'So minha dona pode agendar, pede pra ela'; // Mensagem de recusa
        await responder(sock, dados, msgNegado, msgOriginal); // Envia recusa
        await concluirAmpulheta(); // Finaliza ampulheta
        return;
      }
    }

    if (!ehDonaAtual && querMexerMemoria) {
      if (travas && travas.podeMexerMemoria && !travas.podeMexerMemoria(false)) {
        const msgNegado = (donaConfig && donaConfig.MENSAGEM_SEM_PERMISSAO) || 'So minha dona pode mexer na memoria'; // Mensagem de recusa
        await responder(sock, dados, msgNegado, msgOriginal); // Envia recusa
        await concluirAmpulheta(); // Finaliza ampulheta
        return;
      }
    }

    if (ehDonaAtual && querMexerMemoria) {
      const apagarTudo = /\b(tudo|todas|geral)\b/.test(textoBaixo);
      memoriaSegura('curta-limpar', () => (apagarTudo ? curta.limparTudo(true) : curta.limparGrupo(dados.chatId, true)), null);
      memoriaSegura('fatos-limpar', () => (apagarTudo ? fatos.limparTudo(true) : fatos.limparGrupo(dados.chatId, true)), null);
      memoriaSegura('temas-limpar', () => (apagarTudo ? temas.limparTudo(true) : temas.limparGrupo(dados.chatId, true)), null);
      await responder(sock, dados, apagarTudo ? 'Apaguei toda a memoria.' : 'Apaguei a memoria deste chat.', msgOriginal);
      await concluirAmpulheta();
      return;
    }

    const interpretacao = dados.interpretacaoLuares;
    const textoSemChamada = String(dados.texto || '').replace(/^\s*(jarv\w*|jarvis|jarves)[,:\s]+/i, '').trim();
    if (interpretacao && interpretacao.tipo === 'ambiguo' && interpretacao.temOcorrencia &&
        textoSemChamada.split(/\s+/).filter(Boolean).length <= 4) {
      const nome = luaresMod.nomeDona();
      const pergunta = 'Tu fala da ' + nome + ', minha dona, ou da lua?' + pvMod.DEBOCHE;
      salvarTrocaCurta(dados, pergunta);
      await responder(sock, dados, pergunta, msgOriginal);
      await concluirAmpulheta();
      return;
    }

    // Contrato unico decidido ANTES de qualquer modulo: intencao
    // explicita atual vence contexto ativo (financeiro/obra/assunto).
    const assuntoAtivoContrato = cacheAssunto.pegar(chave) ||
      (pegarUltimaObra(dados) ? { assunto: pegarUltimaObra(dados).titulo || '' } : null);
    const janelaContrato = memoriaSegura('janela-contrato',
      () => (curta ? curta.buscarJanela(dados.chatId) : []), [])
      .filter((m) => !dados.messageId || m.messageId !== dados.messageId);
    dados.fioPV = pegarFioPV(dados); // Fio grupo->PV desta pessoa (PV)
    const contratoAtual = contratoMod.classificarContrato(dados.texto, {
      assuntoAtivo: assuntoAtivoContrato,
      textoCitado: dados.textoCitado,
      respondeuBot: Boolean(dados.respondeuBot),
      nomeAutorCitado: dados.nomeAutorCitado || '',
      janela: janelaContrato,
      fioPV: dados.fioPV,
      encaminhada: Boolean(dados.encaminhada),
      ehGrupo: Boolean(dados.ehGrupo)
    });
    dados.contrato = contratoAtual;
    dados.pista = contratoAtual.pista;
    const explicitoForaModulo = contratoAtual.explicito &&
      ['matematica', 'codigo', 'conceito', 'leve', 'generico', 'memoria', 'continuacao'].includes(contratoAtual.tipo);

    // Financeiro hibrido: keyword levanta candidato, intencao pelo contexto
    // da frase + janela das 10 decide chamar API; numero vem da fonte.
    // Conta/codigo/conceito explicito NUNCA cai aqui (sequestro do DIA).
    let classificacaoFinanceira = null;
    let consultaFinanceira = null;
    const pendFinPrevio = pendentesFinanceiro.get(chave);
    const respostaEsclarecimento = pendFinPrevio && !pendenteExpirou(pendFinPrevio) &&
      /^(sim|nao|isso|esse|essa|pode|confirmo|nunca|errado)$/.test(
        textoUtil.normalizar(dados.texto).replace(/\bjarv\w*\b/g, '').trim());
    if (financeiro && !dados.temFoto && !dados.temAudio &&
        (!explicitoForaModulo || respostaEsclarecimento)) {
      try {
        const janelaFin = memoriaSegura('janela-financeiro', () => (curta ? curta.buscarJanela(dados.chatId) : []), [])
          .filter((m) => !dados.messageId || m.messageId !== dados.messageId);
        classificacaoFinanceira = financeiro.classificar(dados.texto, {
          contextoRecente: [dados.textoCitado || '', ...janelaFin.map((m) => m.texto)].join(' ')
        });
      } catch (e) {
        console.error('[financeiro] classificacao falhou:', e.message);
        classificacaoFinanceira = null;
      }
    }
    // Resposta ao esclarecimento de ticker ("sim", "nao", codigo certo).
    const pendFin = pendentesFinanceiro.get(chave);
    if (pendFin && financeiro && !pendenteExpirou(pendFin) &&
        (!explicitoForaModulo || respostaEsclarecimento)) {
      const respostaCurta = textoUtil.normalizar(dados.texto).replace(/\bjarv\w*\b/g, '').trim();
      const codigoResposta = (String(dados.texto || '').match(/\b([A-Za-z]{4}\d{1,2})\b/) || [])[1];
      if (/^(sim|isso|esse|essa|pode|confirmo)$/.test(respostaCurta) && pendFin.sugestao) {
        apagarPendente(pendentesFinanceiro, chave);
        classificacaoFinanceira = {
          financeiro: true, escopoCompraVenda: false,
          ativos: [{ tipo: 'b3', simbolo: pendFin.sugestao, nome: pendFin.sugestao }],
          periodo: pendFin.periodo || null, querContexto: false, querAnalise: false,
          intencao: 'cotacao', motivo: 'ticker confirmado apos esclarecimento'
        };
      } else if (/^(nao|nunca|errado)$/.test(respostaCurta)) {
        definirPendente(pendentesFinanceiro, chave, { ...pendFin, sugestao: '', criadoEm: Date.now() });
        const pergunta = 'Beleza, qual é o código certo?' + pvMod.DEBOCHE;
        salvarTrocaCurta(dados, pergunta);
        await responder(sock, dados, pergunta, msgOriginal);
        await concluirAmpulheta();
        return;
      } else if (codigoResposta && !financeiro.detectarTickerComTypo(dados.texto)) {
        apagarPendente(pendentesFinanceiro, chave);
        classificacaoFinanceira = {
          financeiro: true, escopoCompraVenda: false,
          ativos: [{ tipo: 'b3', simbolo: codigoResposta.toUpperCase(), nome: codigoResposta.toUpperCase() }],
          periodo: pendFin.periodo || null, querContexto: false, querAnalise: false,
          intencao: 'cotacao', motivo: 'codigo corrigido apos esclarecimento'
        };
      } else if (classificacaoFinanceira && classificacaoFinanceira.esclarecimento) {
        // Novo typo: atualiza o pendente abaixo.
      } else {
        apagarPendente(pendentesFinanceiro, chave); // Assunto mudou: nao prende a conversa
      }
    }
    if (classificacaoFinanceira && classificacaoFinanceira.esclarecimento) {
      definirPendente(pendentesFinanceiro, chave, {
        token: classificacaoFinanceira.esclarecimento.token,
        sugestao: classificacaoFinanceira.esclarecimento.sugestao,
        periodo: classificacaoFinanceira.periodo || null,
        criadoEm: Date.now()
      });
      const pergunta = classificacaoFinanceira.esclarecimento.pergunta;
      salvarTrocaCurta(dados, pergunta);
      await responder(sock, dados, pergunta, msgOriginal);
      await concluirAmpulheta();
      return;
    }
    if (classificacaoFinanceira && classificacaoFinanceira.escopoCompraVenda) {
      let textoEscopo = financeiro.FRASE_ESCOPO;
      if (classificacaoFinanceira.ativos.length) {
        try {
          consultaFinanceira = await financeiro.consultar(classificacaoFinanceira);
          registrarConsultaFinanceira(dados, consultaFinanceira);
          if (consultaFinanceira.resultados.length) {
            textoEscopo += '\n' + financeiro.formatarResposta(consultaFinanceira);
          }
        } catch (e) {
          console.error('[financeiro] consulta do escopo falhou:', e.message);
        }
      }
      textoEscopo += '\nPosso mostrar preço, variação e analisar os dados e riscos.';
      salvarTrocaCurta(dados, textoEscopo);
      await responder(sock, dados, textoEscopo, msgOriginal);
      await concluirAmpulheta();
      return;
    }
    if (classificacaoFinanceira && classificacaoFinanceira.financeiro) {
      try {
        consultaFinanceira = await financeiro.consultar(classificacaoFinanceira);
          registrarConsultaFinanceira(dados, consultaFinanceira);
      } catch (e) {
        console.error('[financeiro] consulta falhou:', e.message);
        consultaFinanceira = { resultados: [], falhas: [], agora: new Date() };
      }
      // Cotacao direta: resposta deterministica, LLM nao toca no numero.
      // Analise/noticia/comparacao segue para o LLM com evidencia estruturada.
      if (!classificacaoFinanceira.querContexto && !classificacaoFinanceira.querAnalise) {
        const textoFin = financeiro.formatarResposta(consultaFinanceira);
        salvarTrocaCurta(dados, textoFin);
        await responder(sock, dados, textoFin, msgOriginal);
        await concluirAmpulheta();
        return;
      }
    }

    if (ehPerguntaDatasFontes(dados)) {
      const textoDatas = await responderDatasFontesCitada(dados);
      salvarTrocaCurta(dados, textoDatas);
      await responder(sock, dados, textoDatas, msgOriginal);
      await concluirAmpulheta();
      return;
    }

    let contextoLinguagem = resolverContextoLinguagemComCitado(dados); // Resolve estilo/idioma da resposta
    // Formato do contrato manda no dominio: codigo/conceito-codigo e
    // programacao, matematica e matematica, sem depender de palavra solta.
    if (linguagensMod && (contratoAtual.tipo === 'codigo' || contratoAtual.formato === 'codigo')) {
      contextoLinguagem = linguagensMod.resolverLinguagem('javascript codigo function', '');
    } else if (linguagensMod && contratoAtual.tipo === 'matematica') {
      contextoLinguagem = linguagensMod.resolverLinguagem('matematica integral equacao', '');
    }
    // Prompt enxuto por contrato: leve/conceito/codigo/matematica nao
    // carregam diretriz longa nem nota de identidade; factual/modulo sim.
    const instrucaoLinguagem = explicitoForaModulo || ['leve', 'conceito', 'codigo', 'matematica', 'continuacao'].includes(contratoAtual.tipo)
      ? '\n[Precisao]: denominacoes exatas como na pergunta; ambiguo, pergunte.' +
        contratoMod.instrucaoContrato(contratoAtual) +
        (dados.notaLuares ? '\n' + dados.notaLuares : '') +
        (dados.notaAutoridade ? '\n' + dados.notaAutoridade : '') +
        (contratoAtual.motivo === 'identidade-propria'
          ? '\n' + identidade.notaContextoIdentidade() : '')
      : REGRA_PRECISAO_TERMOS + ((contextoLinguagem && contextoLinguagem.instrucao)
        ? '\n[Diretriz de linguagem]: ' + contextoLinguagem.instrucao
        : '') + contratoMod.instrucaoContrato(contratoAtual) +
        (dados.notaLuares ? '\n' + dados.notaLuares : '') +
        (dados.notaAutoridade ? '\n' + dados.notaAutoridade : '') +
        '\n' + identidade.notaContextoIdentidade();

    let textoResposta = ''; // Resposta final a ser enviada

    // Audio citado/legenda: transcrever, resumir, traduzir; e
    // continuacao da musica identificada (letra/baixar/traduzir ela).
    try {
      if (!explicitoForaModulo && await tratarPedidoAudio(sock, dados, msgOriginal, chave, instrucaoLinguagem, concluirAmpulheta)) return;
    } catch (e) {
      if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-audio', e, { chatId: dados.chatId, fatal: true });
      await responder(sock, dados, 'Não consegui ouvir esse áudio agora. Tenta de novo daqui a pouco. 🙄', msgOriginal);
      await concluirAmpulheta();
      return;
    }

    // "Que musica e essa?" citando audio/MP3 ou na legenda: Shazam
    // reconhece pela melodia; nao achou, tenta pela letra transcrita.
    try {
      if (!explicitoForaModulo && identificarMod && identificarMod.ehPedidoIdentificar(dados.texto)) {
        const alvoAudio = pegarMsgAudioAlvo(msgOriginal);
        if (!alvoAudio) {
          await responder(sock, dados,
            'Manda o áudio ou responde marcando ele que eu identifico a música. 🤨', msgOriginal);
          await concluirAmpulheta();
          return;
        }
        let bufferAudio = null;
        try { bufferAudio = await baixarBufferDocumento(sock, alvoAudio.msg); } catch (e) {
          if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-identificar-download', e, { fatal: true });
        }
        if (!bufferAudio || !bufferAudio.length) {
          logChamada.marcarErroFatal('nao consegui baixar o audio pra identificar');
          await responder(sock, dados,
            'Não consegui baixar esse áudio pra identificar. Manda de novo. 🤨', msgOriginal);
          await concluirAmpulheta();
          return;
        }
        const identificado = await identificarMod.identificarPorAudio(bufferAudio, {
          mimetype: alvoAudio.mimetype,
          nomeArquivo: alvoAudio.nomeArquivo
        });
        if (identificado && identificado.ok) {
          registrarMusicaIdentificada(dados, {
            titulo: identificado.titulo, artista: identificado.artista || '', alvoAudio
          });
          const respostaId = 'É *' + identificado.titulo + '*' +
            (identificado.artista ? ' — ' + identificado.artista : '') + ' 🤨';
          salvarTrocaCurta(dados, respostaId);
          bufferAudio = null;
          await responder(sock, dados, respostaId, msgOriginal);
          await concluirAmpulheta();
          return;
        }
        // Fallback pela letra: transcreve e busca o trecho ouvido.
        let trechoOuvido = '';
        let provavel = null;
        try {
          if (letraMod && typeof letraMod.transcreverAudio === 'function' &&
              busca && typeof busca.buscarMusica === 'function') {
            const transcricao = await letraMod.transcreverAudio(bufferAudio, alvoAudio.nomeArquivo);
            trechoOuvido = identificarMod.extrairTrechoLetra(transcricao && transcricao.texto);
            if (trechoOuvido) {
              const achada = await busca.buscarMusica(trechoOuvido);
              const opcoes = (achada && Array.isArray(achada.opcoes)) ? achada.opcoes : [];
              if (achada && achada.certeza && achada.escolhida) provavel = achada.escolhida;
              else if (opcoes.length && !opcoes[0].penalidadeForte && Number(opcoes[0].pontos) >= 15) {
                provavel = opcoes[0];
              }
            }
          }
        } catch (e) {
          if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-identificar-letra', e, {});
        }
        bufferAudio = null; // bruto nao fica guardado
        logChamada.marcarErroFatal('nao identifiquei a musica: ' +
          ((identificado && identificado.motivo) || 'sem-match'));
        let respostaFalha;
        if (provavel) {
          registrarMusicaIdentificada(dados, {
            titulo: provavel.titulo, artista: provavel.canal || '', alvoAudio
          });
          respostaFalha = 'Não reconheci direto, mas pela letra que ouvi ("' + trechoOuvido +
            '") parece ser: *' + provavel.titulo + '*' +
            (provavel.canal ? ' — ' + provavel.canal : '') + ' 🤨';
        } else if (identificado && identificado.motivo === 'sem-assinatura') {
          respostaFalha = 'O reconhecimento de música não está ativo: falta assinar o plano ' +
            'grátis da Shazam na RapidAPI. Pede pra minha dona. 🤨';
        } else if (trechoOuvido) {
          respostaFalha = 'Não consegui identificar essa. O que ouvi foi: "' + trechoOuvido + '" 🤨';
        } else {
          respostaFalha = 'Não consegui identificar essa música. Tenta um trecho mais longo ou com a parte cantada. 🤨';
        }
        salvarTrocaCurta(dados, respostaFalha);
        await responder(sock, dados, respostaFalha, msgOriginal);
        await concluirAmpulheta();
        return;
      }
    } catch (e) {
      if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-identificar', e, { chatId: dados.chatId, fatal: true });
      await responder(sock, dados, 'Não consegui identificar essa música agora. Tenta de novo daqui a pouco. 🤨', msgOriginal);
      await concluirAmpulheta();
      return;
    }

    // Letra por nome antes do download/LLM: mesmo esquema de busca,
    // certeza e opcoes do MP3, mas o usuario recebe so o texto.
    try {
      const pedidoLetra = !explicitoForaModulo && letraMod && typeof letraMod.analisarPedidoLetra === 'function'
        ? letraMod.analisarPedidoLetra(dados.texto)
        : null;
      if (pedidoLetra) {
        let nomeLetra = letraMod.extrairNomeLetra(dados.texto, busca && busca.limparNome);
        if (!nomeLetra) {
          const daFoto = await resolverNomeMusicaDaFoto(sock, dados, msgOriginal);
          nomeLetra = daFoto.nome;
          if (!nomeLetra) {
            // Resposta de falha com foto: [FIM] erro, nao ok.
            if (daFoto.tinhaFoto) logChamada.marcarErroFatal('nao consegui ler o nome da musica na foto');
            await responder(sock, dados, daFoto.tinhaFoto
              ? 'Não consegui ler o nome da música nessa foto. Manda o nome certinho, com o artista se souber. ☺️🎶'
              : 'Manda o nome da música que eu busco a letra. ☺️🎶', msgOriginal);
            await concluirAmpulheta();
            return;
          }
        }
        const resultadoLetra = await buscarOpcoesMidiaPorNome(nomeLetra, 'musica');
        if (resultadoLetra.erroBusca) {
          await responder(sock, dados, resultadoLetra.erro ||
            'A busca de musica falhou agora. Tenta de novo daqui a pouco. ☺️🎶', msgOriginal);
          await concluirAmpulheta();
          return;
        }
        if (resultadoLetra.certeza && resultadoLetra.escolhida) {
          await responder(sock, dados, 'Achei: ' + resultadoLetra.escolhida.titulo + ' ☺️🎶', msgOriginal);
          await enviarLetra(sock, dados, msgOriginal, resultadoLetra.escolhida,
            Boolean(pedidoLetra.querTraducao), chave);
          await concluirAmpulheta();
          return;
        }
        const opcoesLetra = Array.isArray(resultadoLetra.opcoes) ? resultadoLetra.opcoes.slice(0, 3) : [];
        if (!opcoesLetra.length) {
          await responder(sock, dados,
            'Não achei por esse nome. Manda o nome certinho, com o artista se souber. ☺️🎶', msgOriginal);
          await concluirAmpulheta();
          return;
        }
        definirPendente(pendentesDownload, chave, {
          opcoes: opcoesLetra,
          tipo: 'musica',
          intencao: 'letra',
          querTraducao: Boolean(pedidoLetra.querTraducao),
          criadoEm: Date.now()
        });
        const listaLetra = opcoesLetra.map((o, i) => {
          const extras = [o.canal, o.duracaoTexto].filter(Boolean).join(' · ');
          return (i + 1) + '. ' + o.titulo + (extras ? ' — ' + extras : '');
        }).join('\n');
        await responder(sock, dados,
          'Achei essas. Qual tu quer? ☺️🎶\n' + listaLetra + '\nResponde só o número.', msgOriginal);
        await concluirAmpulheta();
        return;
      }
    } catch (e) {
      if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-letra', e, { chatId: dados.chatId, fatal: true });
      await responder(sock, dados, 'Não consegui pegar a letra agora. Tenta de novo daqui a pouco. ☺️🎶', msgOriginal);
      await concluirAmpulheta();
      return;
    }

    // Fluxo dedicado de downloads antes do LLM
    try {
      if (!explicitoForaModulo && downloads && downloads.ehPedidoDownload && downloads.ehPedidoDownload(dados.texto, dados.textoCitado)) {
        const linkDireto = busca && typeof busca.extrairLink === 'function'
          ? busca.extrairLink(dados.texto + ' ' + (dados.textoCitado || ''))
          : ''; // Checa link direto no pedido ou citado

        if (linkDireto) {
          const resDl = await downloads.processarDownload(dados.texto, dados.textoCitado); // Baixa diretamente pelo link
          if (resDl.precisaEscolha) {
            definirPendente(pendentesDownload, chave, { link: resDl.link || linkDireto, aguardandoFormato: true, criadoEm: Date.now() }); // Salva link aguardando escolha de musica/video
            await responder(sock, dados, 'Quer como musica ou como video? Responde musica ou video que eu baixo.', msgOriginal); // Pede formato quando ambiguo
            await concluirAmpulheta(); // Finaliza ampulheta
            return;
          }
          if (resDl.erro) {
            await responder(sock, dados, resDl.erro, msgOriginal); // Informa erro de download
            await concluirAmpulheta(); // Finaliza ampulheta
            return;
          }
          if (resDl.caminho) {
            await enviarMidiasBaixadas(sock, dados, resDl, msgOriginal); // Envia cada arquivo no tipo certo (album inteiro)
            await concluirAmpulheta(); // Finaliza ampulheta
            return;
          }
        } else {
          let nome = busca && typeof busca.limparNome === 'function'
            ? busca.limparNome(dados.texto)
            : String(dados.texto || '').trim();
          const tipo = downloads.ehPedidoMusicaPorNome && downloads.ehPedidoMusicaPorNome(dados.texto)
            ? 'musica'
            : (busca && typeof busca.decidirTipoPorTexto === 'function'
              ? busca.decidirTipoPorTexto(dados.texto, '')
              : 'video');

          if (tipo === 'ambiguo') {
            await responder(sock, dados, 'Quer como musica ou como video? Responde musica ou video que eu baixo.', msgOriginal);
            await concluirAmpulheta();
            return;
          }
          if (!nome && tipo === 'musica') {
            const daFoto = await resolverNomeMusicaDaFoto(sock, dados, msgOriginal);
            nome = daFoto.nome;
            if (!nome && daFoto.tinhaFoto) {
              await responder(sock, dados,
                'Não consegui ler o nome da música nessa foto. Manda o nome certinho, com o artista se souber. 🤨', msgOriginal);
              await concluirAmpulheta();
              return;
            }
          }
          if (!nome) {
            await responder(sock, dados, tipo === 'musica'
              ? 'Manda o nome da música que eu busco. 🤨'
              : 'Manda o nome da musica ou do video que eu busco.', msgOriginal);
            await concluirAmpulheta();
            return;
          }

          const resultadoBusca = await buscarOpcoesMidiaPorNome(nome, tipo);
          if (resultadoBusca.erroBusca) {
            await responder(sock, dados, resultadoBusca.erro || 'A busca de musica falhou agora. Tenta de novo daqui a pouco. 🤨', msgOriginal);
            await concluirAmpulheta();
            return;
          }

          // Certeza: baixa direto pelo mesmo canal MP3 de sempre.
          if (resultadoBusca.certeza && resultadoBusca.escolhida) {
            const escolhida = resultadoBusca.escolhida;
            await responder(sock, dados, 'Achei: ' + escolhida.titulo + ' 🤨', msgOriginal);
            const resDl = await downloads.processarDownload('baixa ' + tipo + ' ' + escolhida.link, '');
            if (resDl && resDl.caminho) {
              await enviarMidiasBaixadas(sock, dados, resDl, msgOriginal);
            } else {
              await responder(sock, dados, (resDl && resDl.erro) || 'Nao consegui baixar essa. Pede para minha dona checar o que houve.', msgOriginal);
            }
            await concluirAmpulheta();
            return;
          }

          const opcoesEncontradas = Array.isArray(resultadoBusca.opcoes) ? resultadoBusca.opcoes : [];
          if (!opcoesEncontradas.length) {
            await responder(sock, dados, tipo === 'musica'
              ? 'Não achei por esse nome. Manda o nome certinho, com o artista se souber. 🤨'
              : 'Nao achei por esse nome. Manda o nome certinho ou manda o link.', msgOriginal);
            await concluirAmpulheta();
            return;
          }

          // Sem certeza: mostra ate 3 opcoes e espera o numero.
          const tresOpcoes = opcoesEncontradas.slice(0, 3);
          definirPendente(pendentesDownload, chave, { opcoes: tresOpcoes, tipo, criadoEm: Date.now() });
          const lista = tresOpcoes.map((o, i) => {
            const extras = [o.canal, o.duracaoTexto].filter(Boolean).join(' · ');
            return (i + 1) + '. ' + o.titulo + (extras ? ' — ' + extras : '');
          }).join('\n');
          await responder(sock, dados, 'Achei essas. Qual tu quer? ' + (tipo === 'musica' ? '🤨' : '🙄') + '\n' + lista + '\nResponde só o número.', msgOriginal);
          await concluirAmpulheta();
          return;
        }
      }
    } catch (e) {
      if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-downloads', e, { chatId: dados.chatId }); // Registra falha de download
    }

    // Contrato ja decidido antes dos modulos (contratoAtual): tipo,
    // formato e orcamento num lugar so. Aqui so executa o ramo dele.

    // Fluxo principal de foto, resumo de estudo ou conversa/busca via LLM
    try {
      const msgFotoCitada = !dados.temFoto ? pegarMsgFotoCitada(msgOriginal) : null; // Verifica foto citada
      const temFotoReal = !!(dados.temFoto || dados.temFotoCitada || msgFotoCitada); // Confirma presenca de imagem

      if (contratoAtual.tipo === 'generico' && !temFotoReal && !dados.temAudio) {
        textoResposta = pistas.respostaGenerica(dados.texto, { ehGrupo: dados.ehGrupo, seed: chave });
        dados.semBase = false; dados.comBase = false;
      } else if (contratoAtual.tipo === 'matematica' && contratoAtual.matematicaDeterministica &&
          !temFotoReal && !dados.temAudio) {
        // Conta pura: deterministica no codigo, zero token, sem herdar
        // contexto financeiro/obra nenhum.
        textoResposta = contratoMod.respostaMatematica(contratoAtual.conta);
        dados.semBase = false; dados.comBase = false;
        contextoInvariantes = { semBase: false, contradicoes: [], linksPermitidos: [], pista: 'leve' };
      } else if (temFotoReal && (msgOriginal || msgFotoCitada)) {
        if (fotoServico && fotoServico.processarFoto) {
          const msgParaFoto = dados.temFoto ? msgOriginal : msgFotoCitada; // Seleciona mensagem com imagem
          const pedeSinopse = obraMod.ehPedidoSinopseObra(dados.texto, { temFoto: true }) || obraMod.ehPerguntaObra(dados.texto);
          const descricao = await fotoServico.processarFoto(sock, msgParaFoto,
            pedeSinopse
              ? 'Leia o titulo da obra escrito nesta foto exatamente como aparece (poster/capa/print) e descreva a foto de forma literal e direta, sem inventar detalhe.'
              : dados.texto); // Descreve imagem via Groq Vision
          if (pedeSinopse) {
            // Foto citada manda no titulo ("feliz" + poster Happy! = Happy!);
            // elenco/trama/datas so com base da busca factual.
            const ultimaFoto = pegarUltimaObra(dados);
            const sinopse = await responderSinopseObra({
              dados, texto: dados.texto, descricaoFoto: descricao, instrucaoLinguagem,
              tituloContexto: ultimaFoto ? ultimaFoto.titulo : '',
              tipoContexto: ultimaFoto ? ultimaFoto.tipo : '',
              baseGuardada: ultimaFoto, continuacao: Boolean(ultimaFoto)
            });
            textoResposta = sinopse.textoResposta;
            contextoInvariantes = { ...sinopse.contextoInvariantes, pista: 'factual',
              base: (sinopse.contextoInvariantes && sinopse.contextoInvariantes.base) || '',
              pergunta: dados.texto, citada: dados.textoCitado || '' };
            dados.comBase = true; dados.semBase = false;
          } else {
            dados.semBase = true; dados.comBase = false;
            // Foto lida + contexto da fala (citada, janela, legenda/audio
            // transcrito no texto) juntos: pedido curto nao anda isolado.
            const contextoFotoFala = obraMod.montarContextoFotoFala({
              descricaoFoto: descricao,
              texto: dados.texto || 'o que tem aqui?',
              textoCitado: dados.textoCitado,
              contextoConversa: montarContextoMemoria(dados).contexto
            });
            // Roteamento com foto/contexto: se a foto/fala cai numa
            // pasta de assunto, confere a fonte principal dela.
            const fonteFoto = contratoAtual.fonteOficial ||
              assuntosMod.detectarAssunto(dados.texto, {
                citada: [dados.textoCitado || '', descricao || ''].join('\n'),
                assunto: (dados.fioPV && dados.fioPV.assunto) || ''
              });
            const oficialFoto = await baseOficialPara(fonteFoto);
            if (oficialFoto.temBase) {
              dados.semBase = false; dados.comBase = true;
              contextoInvariantes = {
                semBase: false, contradicoes: oficialFoto.base.contradicoes,
                linksPermitidos: oficialFoto.base.linksPermitidos,
                pista: 'factual', base: oficialFoto.base.blocoRefinado,
                pergunta: dados.texto, citada: dados.textoCitado || ''
              };
            }
            textoResposta = await llm.responder(
              'Responda juntando a foto lida com o contexto da fala/conversa.\n\n' +
              contextoFotoFala + oficialFoto.bloco + oficialFoto.instrucao +
              instrucaoLinguagem,
              dados.textoCitado
            );
          }
        } else if (obraMod.ehPedidoSinopseObra(dados.texto, { temFoto: true })) {
          textoResposta = obraMod.respostaSemBaseObra('');
        } else {
          textoResposta = await llm.responder((dados.texto || 'Descreva essa foto') + instrucaoLinguagem, dados.textoCitado); // Fallback direto no LLM
        }
      } else if (ehPedidoVerificarLink(dados) && busca && typeof busca.verificarLink === 'function') {
        const linkVerificar = busca.extrairLink(dados.texto + ' ' + (dados.textoCitado || ''));
        const leitura = await busca.verificarLink(linkVerificar);
        if (!leitura.ok) {
          // Aviso honesto ja diz tudo: sem semBase pra nao duplicar.
          contextoInvariantes = { semBase: false, contradicoes: [], linksPermitidos: [linkVerificar] };
          textoResposta = 'Nao consegui abrir esse link pra conferir (' + leitura.motivo + '), entao nao vou afirmar se e verdade sem ler. Cola o texto aqui que eu confiro. 🙄';
        } else {
          const afirmacao = String(dados.texto || '').replace(/https?:\/\/[^\s]+/gi, ' ').trim();
          const trechos = await prepararBaseFactual(afirmacao || leitura.texto.slice(0, 200));
          contextoInvariantes = {
            semBase: false,
            contradicoes: trechos.contradicoes,
            linksPermitidos: [linkVerificar, leitura.urlFinal, ...trechos.linksPermitidos].filter(Boolean)
          };
          textoResposta = await llm.responder(
            'A pessoa perguntou se isso e verdade e mandou um link. Confira usando SOMENTE o conteudo lido do link e os trechos de busca abaixo. Diga o que o link afirma, se a busca confirma, contradiz ou nao confirma, sem inventar.' +
            '\n\nPergunta: ' + dados.texto +
            '\n\nConteudo lido do link (' + leitura.tipo + '):\n' + leitura.texto.slice(0, 6000) +
            (trechos.blocoRefinado ? '\n\nTrechos de busca:\n' + trechos.blocoRefinado : '\n\nBusca nao trouxe trecho util pra confirmar por fora.') +
            instrucaoLinguagem,
            dados.textoCitado
          );
        }
      } else if (ehPedidoResumoEstudo(dados)) {
        const janelaResumo = memoriaSegura('janela-resumo', () => (curta ? curta.buscarJanela(dados.chatId) : []), [])
          .filter((m) => !dados.messageId || m.messageId !== dados.messageId);
        // Documento PDF na mensagem ou citado: resume o arquivo mesmo.
        const msgDocCitada = !dados.temDocumento ? pegarMsgDocumentoCitada(msgOriginal) : null;
        // Prioridade do alvo: documento na msg > citado > documento
        // recente da mesma pessoa > link citado/janela (resolverAlvo).
        const msgDocumento = dados.temDocumento ? msgOriginal
          : (msgDocCitada || pegarDocumentoRecente(dados));
        const alvoResumo = msgDocumento ? { entrada: 'documento' } : resolverAlvoResumo(dados, janelaResumo);
        if (alvoResumo.ambiguo) {
          contextoInvariantes = { semBase: false, contradicoes: [], linksPermitidos: [] };
          textoResposta = alvoResumo.pergunta;
        } else {
        const entradaEstudo = alvoResumo.entrada;
        const gerarResumoEstudo = async (promptEstrito, meta) => {
            let baseFinal = promptEstrito; // Prompt estrito padrao
            // PDF/documento ja vem com base estruturada e teto pequeno:
            // refinador duplicaria a base e estouraria token (413).
            const ehPdfResumo = /pdf|documento/.test(String(meta.origem || ''));
            if (!ehPdfResumo && refinadorMod && typeof refinadorMod.refinarTrechos === 'function' && Array.isArray(meta.trechosBase)) {
              const refinado = await refinadorMod.refinarTrechos(entradaEstudo, meta.trechosBase); // Refina base quando refinador existir
              contextoInvariantes.semBase = Boolean(refinado && refinado.semBase); // Registra falta de base se houver
              contextoInvariantes.contradicoes = Array.isArray(refinado && refinado.contradicoes) ? refinado.contradicoes : []; // Registra contradicoes se houver
              contextoInvariantes.linksPermitidos = Array.isArray(refinado && refinado.trechos)
                ? refinado.trechos.map((t) => t && t.link).filter(Boolean)
                : []; // Registra links do material
              if (refinado && refinado.texto) {
                baseFinal = promptEstrito + '\n\nNotas refinadas:\n' + refinado.texto; // Acrescenta refinamento sem perder trava estrita
              }
            }
            if (ehPdfResumo) {
              // PDF: payload minimo (sem personalidade/linguagem/contexto)
              // e saida curta, pra caber no teto por minuto sem 413.
              return llm.responder(baseFinal, '', { maxTokens: 450, semPersonalidade: true });
            }
            return llm.responder(baseFinal + instrucaoLinguagem, '', { maxTokens: 900 }); // Resumo curto, sem citado duplicado
          };
        let resEstudo;
        if (msgDocumento && typeof resumoEstudoMod.resumirBuffer === 'function') {
          const docMeta = (msgDocumento.message && msgDocumento.message.documentMessage) || msgDocumento.documento || {};
          let bufferDoc = null;
          try { bufferDoc = await baixarBufferDocumento(sock, msgDocumento); } catch (e) {
            if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-documento', e, { fatal: true });
          }
          resEstudo = bufferDoc
            ? await resumoEstudoMod.resumirBuffer(bufferDoc, {
                mimetype: docMeta.mimetype || 'application/pdf',
                nomeArquivo: docMeta.fileName || 'documento.pdf',
                gerarResumo: gerarResumoEstudo
              })
            : { ok: false, aviso: 'Nao consegui baixar esse documento pra resumir. Manda de novo ou cola o texto. 🙄' };
          bufferDoc = null; // bruto apagado, so o resumo fica
        } else {
          resEstudo = await resumoEstudoMod.lerEResumirEstudo(entradaEstudo, { gerarResumo: gerarResumoEstudo });
        }

        // Limpeza: texto bruto extraido nao fica guardado, so o resumo
        // vai pra conversa/memoria curta.
        if (resEstudo) { resEstudo.trechosBase = []; resEstudo.promptEstrito = ''; }
        if (!resEstudo || !resEstudo.ok) {
          logChamada.marcarErroFatal('resumo falhou: ' + ((resEstudo && resEstudo.motivo) || 'sem conteudo'));
          // Aviso honesto ja diz tudo: sem semBase, senao a trava final
          // cola um segundo aviso ("nao ha base suficiente...").
          contextoInvariantes = { semBase: false, contradicoes: [], linksPermitidos: [] };
          textoResposta = (resEstudo && resEstudo.aviso) || 'Nao consegui ler o conteudo do estudo para resumir sem inventar. 🙄';
        } else {
          textoResposta = resEstudo.aviso
            ? (resEstudo.aviso + '\n\n' + resEstudo.resumo).trim()
            : resEstudo.resumo;
        }
        }
      } else if ((!explicitoForaModulo || contratoAtual.tipo === 'continuacao') && (obraMod.ehPedidoSinopseObra(dados.texto) ||
          obraMod.ehPerguntaObraDireta(dados.texto) ||
          obraMod.ehContinuacaoObra(dados.texto, pegarUltimaObra(dados), dados.textoCitado))) {
        // Continuacao/pergunta sobre a obra conhecida NAO cai na conversa
        // comum: volta pra fonte (ou base completa guardada) sempre.
        const ultima = pegarUltimaObra(dados);
        const continuacao = Boolean(ultima) &&
          obraMod.ehContinuacaoObra(dados.texto, ultima, dados.textoCitado);
        const sinopse = await responderSinopseObra({
          dados,
          texto: obraMod.ehFalaMais(dados.texto) && ultima
            ? ('fala mais sobre ' + (ultima.titulo || ultima.consulta))
            : dados.texto,
          tituloContexto: continuacao ? ultima.titulo : '',
          tipoContexto: continuacao ? ultima.tipo : '',
          baseGuardada: continuacao ? ultima : null,
          continuacao,
          instrucaoLinguagem
        });
        textoResposta = sinopse.textoResposta;
        contextoInvariantes = { ...sinopse.contextoInvariantes, pista: 'factual',
          base: (sinopse.contextoInvariantes && sinopse.contextoInvariantes.base) || '',
          pergunta: dados.texto, citada: dados.textoCitado || '' };
        dados.comBase = true; dados.semBase = false;
      } else if (dados.temAudio && !dados.texto) {
        textoResposta = 'Recebi teu áudio. Se é música, pergunta "que música é essa?" marcando ele; se quer o texto, pede "transcreve esse áudio". 🙄'; // Audio sem pedido claro
      } else if (contratoAtual.respostaPronta) {
        // Formula/conceito estavel conhecido: pronta conferida, sem fonte.
        textoResposta = contratoAtual.respostaPronta;
        dados.semBase = false; dados.comBase = false;
        contextoInvariantes = { semBase: false, contradicoes: [], linksPermitidos: [], pista: 'leve' };
      } else if (contratoAtual.tipo === 'memoria') {
        // Meta-conversa: a fonte e a memoria interna (curta/janela
        // das 10/fatos/temas via montarContextoMemoria completo),
        // sem busca web e sem recusa de fonte. Sem troca guardada,
        // honestidade deterministica com a retencao real (24h/10).
        const trocasMemoria = memoriaSegura('curta-memoria',
          () => (curta ? curta.buscar(dados.chatId) : []), []);
        const janelaMemoria = memoriaSegura('janela-memoria',
          () => (curta ? curta.buscarJanela(dados.chatId) : []), [])
          .filter((m) => !dados.messageId || m.messageId !== dados.messageId);
        contextoInvariantes = { semBase: false, contradicoes: [], linksPermitidos: [], pista: 'leve' };
        if (!trocasMemoria.length && !janelaMemoria.length) {
          textoResposta = contratoMod.RESPOSTA_MEMORIA_VAZIA;
          dados.semBase = false; dados.comBase = false;
        } else {
          dados.semBase = false; dados.comBase = Boolean(trocasMemoria.length);
          const promptMemoria = dados.texto +
            montarContextoMemoria(dados, contratoAtual).contexto +
            instrucaoLinguagem; // ja traz instrucaoContrato(memoria)
          textoResposta = await gerarComCompletude(promptMemoria, dados, contratoAtual);
        }
      } else if (['leve', 'conceito', 'codigo', 'matematica', 'continuacao'].includes(contratoAtual.tipo)) {
        // Leve/conceito/codigo/matematica: sem memoria despejada (so
        // citada/trecho relevante). Assunto com pasta (tecnologia/
        // conscienciologia) confere a fonte principal oficial antes
        // do modelo; sem base, conceito geral sem detalhe exato.
        dados.semBase = contratoAtual.tipo === 'leve';
        dados.comBase = contratoAtual.tipo === 'continuacao';
        contextoInvariantes = { semBase: false, contradicoes: [], linksPermitidos: [], pista: 'leve' };
        const oficial = await baseOficialPara(contratoAtual.fonteOficial);
        if (contratoAtual.fonteOficial) {
          dados.comBase = oficial.temBase;
          dados.semBase = !oficial.temBase;
          if (oficial.temBase) {
            contextoInvariantes = {
              semBase: false, contradicoes: oficial.base.contradicoes,
              linksPermitidos: oficial.base.linksPermitidos,
              pista: 'factual', base: oficial.base.blocoRefinado,
              pergunta: dados.texto, citada: dados.textoCitado || ''
            };
          }
        }
        const promptContrato = dados.texto +
          montarContextoMemoria(dados, contratoAtual).contexto +
          oficial.bloco + oficial.instrucao +
          instrucaoLinguagem;
        textoResposta = await gerarComCompletude(promptContrato, dados, contratoAtual);
      } else {
        const memoria = montarContextoMemoria(dados, contratoAtual); // Factual: janela + trocas + fatos + temas
        let contextoExtra = memoria.contexto;
        const historicoCurto = memoria.historicoCurto;

        const consultaBusca = enriquecerConsultaComContexto(dados.texto, dados, historicoCurto);
        // Assunto com pasta: fonte principal oficial primeiro; sem
        // pasta ou sem base oficial, cascata factual geral (busca.js).
        const baseFactual = await prepararBaseFactual(consultaBusca, chave,
          { fontePreferida: contratoAtual.fonteOficial || null });
        const temBase = Boolean(baseFactual.blocoRefinado) && !baseFactual.semBase;
        dados.comBase = temBase; dados.semBase = !temBase;
        contextoInvariantes = {
          semBase: false,
          contradicoes: baseFactual.contradicoes,
          linksPermitidos: baseFactual.linksPermitidos,
          pista: 'factual',
          base: baseFactual.blocoRefinado || '',
          pergunta: dados.texto,
          citada: dados.textoCitado || ''
        };
        if (baseFactual.blocoRefinado) {
          contextoExtra += '\n\nMaterial refinado da busca:\n' + baseFactual.blocoRefinado;
        }
        if (consultaFinanceira) {
          contextoExtra += '\n\n' + financeiro.montarEvidencia(consultaFinanceira);
          dados.comBase = true; dados.semBase = false;
        }

        let perguntaDisputa = '';
        const candidato = fatos && !(classificacaoFinanceira && classificacaoFinanceira.financeiro)
          ? extrairCandidatoFato(dados) : null;
        if (candidato) {
          const evidencia = montarEvidencia(candidato.texto, dados.texto, baseFactual);
          const resultadoFato = memoriaSegura('fatos-salvar', () => fatos.salvarFato(dados.chatId, candidato.texto, {
            quemFalou: dados.nomeRemetente || 'participante',
            temaSugerido: temaSugeridoPara(dados.chatId, candidato.texto),
            evidencia
          }), null);
          if (resultadoFato && resultadoFato.precisaPerguntarAgora) {
            perguntaDisputa = resultadoFato.pergunta;
          } else if (resultadoFato && resultadoFato.resolvido) {
            sincronizarTemas(dados.chatId);
            await avisarDonaPV(sock, resultadoFato.avisoParaDona);
          } else if (resultadoFato && resultadoFato.ok && resultadoFato.fato && temas) {
            memoriaSegura('temas-registrar', () => temas.registrarFatoAprovado(dados.chatId, resultadoFato.fato), null);
          }
        }

        if (perguntaDisputa) {
          textoResposta = perguntaDisputa;
        } else if (!temBase && !consultaFinanceira) {
          // Factual sem base (ou estourou ~8s buscando): recusa honesta
          // em vez de completar de cabeca.
          if (Date.now() - inicioResposta > 8000) console.log('[pistas] factual sem base apos 8s, recusa honesta');
          textoResposta = 'Não confirmei isso na fonte agora, então não vou inventar. 🙄';
        } else {
          const textoComContexto = dados.texto + contextoExtra + instrucaoLinguagem;
          textoResposta = await gerarComCompletude(textoComContexto, dados, contratoAtual);
        }
      }
    } catch (e) {
      if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-orquestrar', e, { chatId: dados.chatId, fatal: true }); // Registra falha geral
      else console.error('[ERRO] orquestrador | ' + logChamada.sanitizarMotivoErro(e)); // Loga no console caso servico de erro nao exista
      if (String((e && e.message) || '').includes('429')) {
        textoResposta = 'Eis, acabou o token agora. Espera um pouco que eu volto a responder.'; // Aviso de limite de tokens
      } else {
        textoResposta = 'Aconteceu um erro, fala para minha dona checar o que houve.'; // Mensagem padrao de erro
      }
    }

    // Pipeline unico de saida do contrato, nesta ordem e so nesta:
    // normalizar cercas -> porta factual -> invariantes -> posAjuste
    // linguagens/emoji UMA vez. Codigo/LaTeX protegido em todas.
    if (travas && travas.limparFinal) {
      textoResposta = travas.limparFinal(textoResposta);
    }
    const prontaIntacta = textoResposta === identidade.respostaIdentidade() ||
      contratoAtual.tipo === 'generico' ||
      (contratoAtual.tipo === 'matematica' && contratoAtual.matematicaDeterministica);
    let emojiAplicado = prontaIntacta;
    const saidaContrato = contratoMod.aplicarContratoSaida(textoResposta, {
      exigeFonte: Boolean(contextoInvariantes && contextoInvariantes.pista === 'factual' &&
        contextoInvariantes.base),
      base: contextoInvariantes && contextoInvariantes.base,
      pergunta: (contextoInvariantes && contextoInvariantes.pergunta) || dados.texto,
      citada: (contextoInvariantes && contextoInvariantes.citada) || dados.textoCitado || '',
      invariantes: (invariantesMod && typeof invariantesMod.aplicarTravasContexto === 'function')
        ? (texto) => {
            try {
              return invariantesMod.aplicarTravasContexto(texto,
                { ...contextoInvariantes, pergunta: dados.texto });
            } catch (e) {
              console.log('[invariantes] travas falharam:', e.message);
              return texto;
            }
          }
        : null,
      prontaFinal: (texto) => texto === identidade.respostaIdentidade(),
      posAjuste: (!prontaIntacta && contextoLinguagem &&
          typeof contextoLinguagem.posAjuste === 'function')
        ? (texto) => {
            try {
              const ajustado = contextoLinguagem.posAjuste(texto);
              emojiAplicado = true;
              return ajustado;
            } catch (e) {
              console.log('[emoji] posAjuste falhou, usando reserva:', e.message);
              return texto;
            }
          }
        : null
    });
    textoResposta = saidaContrato.texto;
    if (saidaContrato.porta && saidaContrato.porta.recusou) {
      dados.semBase = true; dados.comBase = false;
    }
    if (contextoInvariantes && contextoInvariantes.obra) {
      textoResposta = obraMod.aplicarEmojiObra(textoResposta);
      emojiAplicado = true;
    }
    // Garantia deterministica: texto longo/detalhado sempre com emoji
    // nas DUAS pontas, mesmo se posAjuste falhar/devolver sem emoji.
    const textoLongoFinal = textoResposta.length > 600 ||
      textoResposta.split(/\n\s*\n/).filter((x) => x.trim()).length >= 2;
    const temEmojiPontas = /^\p{Extended_Pictographic}/u.test(textoResposta.trim()) &&
      /\p{Extended_Pictographic}(?:\uFE0F)?$/u.test(textoResposta.trim());
    const prontaFinalAgora = prontaIntacta ||
      textoResposta === identidade.respostaIdentidade();
    if (!prontaFinalAgora && (!emojiAplicado || (textoLongoFinal && !temEmojiPontas))) {
      console.log('[emoji] aplicando reserva nas pontas (longo/detalhado ou modulo fora)');
      textoResposta = aplicarEmojiReserva(textoResposta, dados.texto);
    }

    // Trava final de identidade: afirmacao falsa de modelo/empresa em
    // primeira pessoa vira a resposta pronta, com o deboche no lugar.
    if (identidade.afirmacaoFalsaIdentidade(textoResposta)) {
      textoResposta = identidade.respostaIdentidade();
    }

    salvarTrocaCurta(dados, textoResposta); // Guarda so a troca em que o bot participou
    if (!dados.ehGrupo && contratoAtual.tipo === 'continuacao') {
      const fioAtual = dados.fioPV || {};
      registrarFioPV(dados.chatId, dados, {
        assunto: fioAtual.assunto || extrairAssuntoPacote(dados.textoCitado || dados.texto),
        citada: fioAtual.citada || String(dados.textoCitado || dados.texto || ''),
        pedido: fioAtual.pedido || dados.texto
      }, textoResposta);
    }

    // Oferta de PV vinda do LLM: registra o pendente antes de enviar, para
    // a oferta nunca ser promessa que ele nao cumpre.
    if (dados.ehGrupo && pvMod.ofertaPVnoTexto(textoResposta)) {
      registrarOfertaPV(dados, '', '', {
        citada: String(textoResposta).slice(0, 3000), pedido: dados.texto
      });
    }

    const resultado = await responder(sock, dados, textoResposta, msgOriginal); // Envia resposta ao WhatsApp
    if (resultado && resultado.respostaPendente) {
      definirPendente(pendentes, chave, resultado.respostaPendente); // Guarda continuacao caso resposta tenha sido dividida
      // Resposta longa em grupo sai com oferta de PV: registra a oferta com
      // o resto, no mesmo fluxo (fila por conversa garante que o aceite so
      // e processado depois disto).
      if (dados.ehGrupo && resultado.precisaEscolhaGrupo) {
        registrarOfertaPV(dados, '', resultado.respostaPendente.resto, { pedido: dados.texto });
      }
    } else if (pendente) {
      apagarPendente(pendentes, chave); // Limpa pendente anterior quando concluido
    }

    await concluirAmpulheta(); // Finaliza ampulheta
  } catch (e) {
    await concluirAmpulheta(); // Garante saida da ampulheta mesmo em excecao nao tratada
    throw e; // Propaga erro para camada superior
  }
}

// Tipo minimamente util da chamada pro log do console, reaproveitando
// os classificadores que o fluxo ja usa (nada de logica nova pesada).
// Retorna { tipo, recusado } sem texto da mensagem nem link.
function classificarTipoChamada(dados) {
  const texto = String((dados && dados.texto) || '');
  try {
    if (!temPossivelComandoVozPara(dados) && (dados.soReagir || dados.nivelChamada === 'terceira-pessoa' ||
        dados.nivelChamada === 'nao-e-pra-ele' ||
        (dados.ehGrupo && !dados.foiChamado))) {
      return { tipo: 'citado sem chamar', recusado: false };
    }
    const avaliacao = autoridade.avaliarPedido({
      texto,
      textoCitado: dados.textoCitado,
      ehDona: eDona(dados),
      citouDona: dados.citouDona,
      mencionouDona: dados.mencionouDona
    });
    if (avaliacao.barrar) return { tipo: 'burla barrada', recusado: true };

    if (temPossivelComandoVozPara(dados)) return { tipo: 'comando voz', recusado: false };
    if (boasVindas.ehPedidoBoasVindas(texto, dados)) return { tipo: 'boas-vindas', recusado: false };
    if (audioMod && letraMod) {
      const infoLog = pegarMusicaIdentificada(dados);
      if (infoLog && audioMod.analisarContinuacaoMusica(texto)) {
        const cont = audioMod.analisarContinuacaoMusica(texto);
        return { tipo: cont.acao === 'baixar' ? 'musica' : 'letra', recusado: false };
      }
      const pedidoAudioLog = audioMod.analisarPedidoAudio(texto, Boolean(dados.temAudio || dados.temAudioCitado));
      if (pedidoAudioLog) {
        return { tipo: pedidoAudioLog.acao === 'resumir' ? 'resumo de audio'
          : pedidoAudioLog.acao === 'traduzir' ? 'traduzir audio' : 'transcrever audio', recusado: false };
      }
    }
    // "Resume" nunca e letra, mesmo com pendente de letra aberto.
    if (ehPedidoResumoEstudo(dados)) {
      if (dados.temDocumento || dados.temDocumentoCitado || pegarDocumentoRecente(dados)) {
        return { tipo: 'resumo de documento (PDF)', recusado: false };
      }
      const alvoResumoLog = texto + ' ' + String(dados.textoCitado || '');
      if (/\.pdf(\?|#|\s|$)/i.test(alvoResumoLog)) return { tipo: 'resumo de link (PDF)', recusado: false };
      if (/https?:\/\//i.test(alvoResumoLog)) return { tipo: 'resumo de link', recusado: false };
      return { tipo: 'resumo de texto', recusado: false };
    }
    const chave = chavePendente(dados);
    const pendDl = pendentesDownload.get(chave);
    const textoCurto = texto.trim().split(/\s+/).filter(Boolean).length <= 4;
    if (pendDl && textoCurto) {
      if (pendDl.aguardandoTraducaoLetra || pendDl.intencao === 'letra') {
        return { tipo: 'letra', recusado: false };
      }
      if (pendDl.aguardandoFormato || (Array.isArray(pendDl.opcoes) && pendDl.opcoes.length)) {
        return { tipo: pendDl.tipo === 'musica' ? 'musica' : 'download', recusado: false };
      }
    }
    if (pvMod.pedidoDiretoPV(texto) || pvMod.perguntaSobrePV(texto) ||
        (pendentesPV.has(chave) && (pvMod.aceitePV(texto) || pvMod.recusaPV(texto) || pvMod.continuaAqui(texto)))) {
      return { tipo: 'PV', recusado: false };
    }
    if (fatos) {
      const disputa = memoriaSegura('log-disputa', () => fatos.buscarDisputaAtiva(dados.chatId), null);
      if (disputa) {
        const decisao = memoriaSegura('log-disputa-cont', () => fatos.eContinuacaoDaDisputa(dados, disputa), null);
        if (decisao && decisao.eContinuacao) return { tipo: 'disputa', recusado: false };
      }
    }
    const contratoLog = contratoMod.classificarContrato(texto, { textoCitado: dados.textoCitado, respondeuBot: Boolean(dados.respondeuBot), nomeAutorCitado: dados.nomeAutorCitado || '' });
    if (contratoLog.explicito &&
        ['matematica', 'codigo', 'conceito', 'continuacao'].includes(contratoLog.tipo)) {
      return { tipo: contratoLog.tipo, recusado: false };
    }
    if (financeiro && !dados.temFoto && !dados.temAudio) {
      const janela = memoriaSegura('log-janela-fin', () => (curta ? curta.buscarJanela(dados.chatId) : []), [])
        .filter((m) => !dados.messageId || m.messageId !== dados.messageId);
      const classFin = financeiro.classificar(texto, {
        contextoRecente: janela.map((m) => m.texto).join(' ')
      });
      if (classFin.financeiro || classFin.esclarecimento || pendentesFinanceiro.has(chave)) {
        return { tipo: 'financeiro', recusado: Boolean(classFin.escopoCompraVenda) };
      }
    }
    if (identificarMod && identificarMod.ehPedidoIdentificar(texto)) {
      return { tipo: 'identificar musica', recusado: false };
    }
    if (letraMod && typeof letraMod.analisarPedidoLetra === 'function' &&
        letraMod.analisarPedidoLetra(texto)) {
      return { tipo: 'letra', recusado: false };
    }
    if (downloads && downloads.ehPedidoMusicaPorNome && downloads.ehPedidoMusicaPorNome(texto)) {
      return { tipo: 'musica', recusado: false };
    }
    if (downloads && downloads.ehPedidoDownload && downloads.ehPedidoDownload(texto, dados.textoCitado)) {
      return { tipo: downloads.ehMusica && downloads.ehMusica(texto) ? 'musica' : 'download', recusado: false };
    }
    if (ehPedidoVerificarLink(dados)) return { tipo: 'verificar link', recusado: false };
    if (dados.temFoto || dados.temFotoCitada) return { tipo: 'foto', recusado: false };
    if (dados.temAudio && !texto.trim()) return { tipo: 'audio', recusado: false };
    if (dados.temDocumento || dados.temDocumentoCitado) return { tipo: 'documento', recusado: false };
  } catch (_) {
    // Classificar pro log nunca quebra a chamada.
  }
  return { tipo: 'conversa', recusado: false };
}

// Wrapper de log: [CHAMADA] na entrada, erros internos com contexto no
// meio e [FIM] sempre, na mesma tela e em ordem cronologica.
async function orquestrar(sock, dados, msgOriginal) {
  if (!sock || !dados) return;
  if (dados.temDocumento) registrarDocumentoRecente(dados, msgOriginal);
  const inicio = Date.now();
  const { tipo, recusado } = classificarTipoChamada(dados);
  const numero = logChamada.numeroDoRemetente(dados) || 'sem numero';
  console.log(logChamada.formatarChamada(dados, tipo));
  let status = recusado ? 'recusado' : 'ok';
  let motivo = '';
  const contexto = { tipo, numero, motivoFatal: '' };
  try {
    await logChamada.comContextoChamada(contexto, () => orquestrarInterno(sock, dados, msgOriginal));
    if (contexto.motivoFatal && status === 'ok') {
      status = 'erro';
      motivo = contexto.motivoFatal;
    }
  } catch (e) {
    status = 'erro';
    motivo = e;
    throw e;
  } finally {
    console.log(logChamada.formatarFim(tipo, status, Date.now() - inicio, motivo));
  }
}

module.exports = { orquestrar, classificarTipoChamada, tratarBoasVindas, registrarDocumentoRecente, pegarDocumentoRecente, enviarMidiasBaixadas, temOfertaPVPara, temEsclarecimentoFinanceiroPara, temPendenteDownloadPara, temPossivelComandoVozPara, registrarMusicaIdentificada, pegarMusicaIdentificada, ehPedidoResumoEstudo, resolverAlvoResumo, ehPedidoVerificarLink, ehTentaDeNovoResumo, pegarMsgAudioAlvo, REGRA_PRECISAO_TERMOS, aplicarEmojiReserva, registrarUltimaObra, pegarUltimaObra, ehPerguntaDatasFontes, extrairDatasFontesDaCitada, registrarConsultaFinanceira, montarContextoMemoria, pacotePV, contextoAssuntoPV, pegarFioPV, registrarFioPV, extrairAssuntoPacote, pistas, cacheAssunto, contrato: contratoMod, gerarComCompletude, assuntos: assuntosMod, baseOficialPara, prepararBaseFactual };
