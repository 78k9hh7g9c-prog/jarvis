// core/orquestrador.js
// Porteio central do bot: recebe a mensagem limpa, aplica travas/pendentes e roteia para o fluxo adequado.

const fs = require('fs'); // Leitura de arquivos temporarios de midia antes do envio
const { responder, continuarResposta, pendenteExpirou, ehCorrecao, extrairCorrecao, devePararContinuacao } = require('../whatsapp/responder'); // Funcoes de resposta e continuacao no WhatsApp
const llm = require('./llm'); // Camada principal de geracao de texto via LLM

// Carrega modulo opcional sem quebrar o fluxo caso ainda nao exista
function tentarCarregar(caminho) {
  try {
    return require(caminho); // Tenta importar o modulo indicado
  } catch {
    return null; // Retorna nulo quando o arquivo nao existe
  }
}

const travas = tentarCarregar('./travas'); // Limpeza e travas de permissao/formato
const invariantesMod = tentarCarregar('./invariantes'); // Trava final de formato, base, contradicoes e links
const donaMod = tentarCarregar('./dona'); // Identificacao da dona do bot
const donaConfig = tentarCarregar('../config/dona'); // Mensagens padrao de permissao
const nonGoals = tentarCarregar('./non-goals'); // Bloqueio de pedidos fora do escopo
const fotoServico = tentarCarregar('../servicos/foto'); // Leitura visual de imagem via Groq Vision
const resumoEstudoMod = tentarCarregar('../servicos/resumoEstudo'); // Leitura e resumo estrito de estudo/link
const refinadorMod = tentarCarregar('./refinador'); // Refinamento anti-alucinacao (ate 3 trechos, max 5000 chars)
const errosMod = tentarCarregar('../servicos/erros'); // Registro centralizado de falhas
const curta = tentarCarregar('../ferramentas/memoria/curta'); // Memoria curta da conversa
const fatos = tentarCarregar('../ferramentas/memoria/fatos'); // Fatos persistidos do grupo/chat
const downloads = tentarCarregar('../servicos/downloads'); // Execucao e limpeza de downloads
const busca = tentarCarregar('../apis/busca'); // Busca de midia e busca factual em cadeia
const linguagensMod = tentarCarregar('../linguagens'); // Resolucao e pos-ajuste de linguagem

const pendentes = new Map(); // Respostas longas aguardando continuacao por chat+remetente
const pendentesDownload = new Map(); // Opcoes de download ou escolha de formato aguardando resposta
const EXPIRACAO_DOWNLOAD_MS = 5 * 60 * 60 * 1000; // Validade de 5 horas para escolha de download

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
        await sock.sendMessage(dados.chatId, conteudo, opcoes);
        enviados++;
      } catch (e) {
        ultimoErro = e; // Um item falhar nao impede os outros do album
        if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-enviarMidia', e, { chatId: dados.chatId });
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

// Verifica se o remetente atual corresponde a dona configurada
function eDona(dados) {
  if (donaMod && donaMod.ehDona) return donaMod.ehDona(dados); // Delega ao modulo da dona
  return false; // Padrao seguro quando modulo nao existe
}

// Verifica se o texto consiste apenas no numero 1, 2 ou 3
function eSoNumero(texto) {
  return /^[123]$/.test(String(texto || '').trim()); // Aceita somente digito 1, 2 ou 3
}

// Extrai trechos textuais recentes da memoria curta para apoiar perguntas de seguimento
function extrairTextoRecenteCurta(historicoCurto) {
  if (!Array.isArray(historicoCurto) || !historicoCurto.length) return ''; // Sem historico disponivel
  const ultimos = historicoCurto.slice(-2); // Pega ate os 2 registros mais recentes
  const partes = []; // Acumula textos uteis dos turnos anteriores
  for (const item of ultimos) {
    if (!item) continue; // Ignora item nulo
    if (typeof item === 'string') {
      partes.push(item); // Aceita registro em string
      continue;
    }
    if (item.pergunta) partes.push(String(item.pergunta)); // Inclui pergunta anterior
    if (item.texto) partes.push(String(item.texto)); // Inclui texto anterior
    if (item.resposta) partes.push(String(item.resposta).slice(0, 240)); // Inclui recorte inicial da resposta anterior
  }
  return partes.join(' ').trim(); // Junta contexto recente em texto simples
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

// Identifica se a mensagem pede resumo ou leitura de estudo/artigo/link/texto
function ehPedidoResumoEstudo(dados) {
  if (!resumoEstudoMod || typeof resumoEstudoMod.lerEResumirEstudo !== 'function') return false; // Sem servico carregado
  const texto = String(dados && dados.texto ? dados.texto : '').trim(); // Texto atual
  const citado = String(dados && dados.textoCitado ? dados.textoCitado : '').trim(); // Texto citado
  const combinado = (texto + ' ' + citado).trim(); // Conteudo conjunto para analise
  if (!combinado) return false; // Sem texto nao ha pedido de resumo

  const temLink = busca && typeof busca.extrairLink === 'function'
    ? Boolean(busca.extrairLink(combinado))
    : /https?:\/\//i.test(combinado); // Detecta URL presente
  const palavras = combinado.split(/\s+/).filter(Boolean); // Lista de palavras
  const temGatilhoResumo = /\b(resum\w*|resumo|estudo|artigo|paper|pesquisa|resenha)\b/i.test(combinado)
    || /\b(explica|explicar|resume|resumir)\b[\s\S]{0,40}\b(link|texto|estudo|artigo)\b/i.test(combinado); // Detecta intencao clara de resumo/estudo

  return temGatilhoResumo || (temLink && palavras.length >= 2); // Ativa quando ha gatilho de resumo ou link com contexto
}

// Busca opcoes de midia por nome usando as funcoes disponiveis no modulo de busca
async function buscarOpcoesMidiaPorNome(nome, tipo) {
  if (!busca || !nome) return []; // Sem modulo ou nome retorna vazio
  if (typeof busca.buscarPorNome === 'function') {
    const r = await busca.buscarPorNome(nome); // Usa funcao direta se existir no projeto
    return Array.isArray(r && r.opcoes) ? r.opcoes : []; // Normaliza lista de opcoes
  }
  if (tipo === 'musica' && typeof busca.buscarMusica === 'function') {
    const r = await busca.buscarMusica(nome); // Busca opcoes de musica no YouTube
    return Array.isArray(r && r.opcoes) ? r.opcoes : []; // Normaliza lista de opcoes
  }
  if (typeof busca.buscarVideo === 'function') {
    const r = await busca.buscarVideo(nome); // Busca opcoes de video no YouTube
    return Array.isArray(r && r.opcoes) ? r.opcoes : []; // Normaliza lista de opcoes
  }
  return []; // Nenhum buscador compativel encontrado
}

// Normaliza os itens crus retornados por apis/busca.js em { titulo, trecho, link }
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

// Executa busca factual no apis/busca.js, refina ate 3 trechos e prepara metadados para as invariantes
async function prepararBaseFactual(textoConsulta) {
  const estado = {
    blocoRefinado: '',
    semBase: false,
    contradicoes: [],
    linksPermitidos: []
  }; // Estado padrao repassado ao LLM e ao invariantes.js

  const consulta = String(textoConsulta || '').trim(); // Texto limpo da consulta
  if (!consulta || !busca) return estado; // Sem consulta ou modulo de busca, segue sem base externa

  let retornoBusca = null; // Guarda resposta bruta do apis/busca.js
  try {
    if (typeof busca.buscarFatos === 'function') {
      retornoBusca = await busca.buscarFatos(consulta); // Chama funcao de busca factual dedicada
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
  } else {
    estado.blocoRefinado = trechosBrutos
      .slice(0, 3)
      .map((t, i) => (i + 1) + '. ' + t.titulo + (t.link ? ' [' + t.link + ']' : '') + ': ' + t.trecho)
      .join('\n'); // Monta fallback simples caso refinador nao esteja carregado
    estado.linksPermitidos = trechosBrutos.slice(0, 3).map((t) => t.link).filter(Boolean); // Links permitidos no fallback
  }

  return estado; // Devolve bloco refinado e travas para o orquestrador
}

// Executa o fluxo principal da mensagem recebida no chat
async function orquestrar(sock, dados, msgOriginal) {
  if (!sock || !dados) return; // Ignora chamadas invalidas
  console.log('[CHAMADA] ' + new Date().toISOString() + ' | ONDE: ' + (dados.ehGrupo ? 'GRUPO' : 'PV') + ' | CHAT: ' + dados.chatId + ' | REMETENTE: ' + dados.remetente + ' | FOTO: ' + (dados.temFoto ? 'sim' : 'nao') + ' | AUDIO: ' + (dados.temAudio ? 'sim' : 'nao')); // Registra entrada no console

  const chave = chavePendente(dados); // Chave do estado pendente
  let pendente = pendentes.get(chave); // Pendente de resposta longa
  if (pendente && pendenteExpirou(pendente)) {
    pendentes.delete(chave); // Remove pendente expirado
    pendente = null; // Limpa referencia local
  }

  let pendDl = pendentesDownload.get(chave); // Pendente de escolha de download ou formato
  if (pendDl && pendenteDownloadExpirou(pendDl)) {
    pendentesDownload.delete(chave); // Remove download expirado
    pendDl = null; // Limpa referencia local
  }

  if (dados.ehGrupo && !dados.foiChamado && !pendente && !pendDl) return; // Em grupo, ignora mensagens fora do foco sem pendente

  const deveUsarAmpulheta = !dados.soReagir; // Evita sobrepor reacao simples
  if (deveUsarAmpulheta) {
    await reagirMensagem(sock, msgOriginal, '⏳'); // Marca processamento em andamento
  }

  let marcouConcluido = false; // Garante conclusao unica da reacao
  const concluirAmpulheta = async () => {
    if (deveUsarAmpulheta && !marcouConcluido) {
      marcouConcluido = true; // Impede reenvio duplicado
      await reagirMensagem(sock, msgOriginal, '✅'); // Marca processamento concluido
    }
  };

  let contextoInvariantes = {
    semBase: false,
    contradicoes: [],
    linksPermitidos: []
  }; // Metadados de validacao repassados ao modulo de invariantes

  try {
    // Escolha de formato ('musica' ou 'video') apos pergunta de formato de um link pendente
    if (pendDl && pendDl.aguardandoFormato && pendDl.link) {
      const formatoEscolhido = interpretarEscolhaFormato(dados.texto); // Identifica 'musica' ou 'video'
      if (formatoEscolhido) {
        const linkAlvo = pendDl.link; // Guarda link antes de limpar pendente
        pendentesDownload.delete(chave); // Consome pendente de formato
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
          if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-download-formato', e, { chatId: dados.chatId }); // Registra erro no log
          await responder(sock, dados, 'Nao consegui baixar essa. Pede para minha dona checar o que houve.', msgOriginal); // Responde erro amigavel
          await concluirAmpulheta(); // Finaliza ampulheta
          return;
        }
      }
    }

    // Escolha numerica de download (1, 2 ou 3) quando houver lista de opcoes pendente
    if (pendDl && Array.isArray(pendDl.opcoes) && eSoNumero(dados.texto)) {
      const idx = Number(String(dados.texto).trim()) - 1; // Converte numero para indice base zero
      const escolhida = pendDl.opcoes[idx]; // Recupera opcao escolhida
      pendentesDownload.delete(chave); // Consome pendente atual
      if (!escolhida) {
        await responder(sock, dados, 'Nao achei essa opcao. Manda de novo o nome que eu busco.', msgOriginal); // Avisa indice fora da faixa
        await concluirAmpulheta(); // Finaliza ampulheta
        return;
      }
      try {
        const tipo = pendDl.tipo || 'video'; // Tipo escolhido originalmente
        const textoParaBaixar = 'baixa ' + tipo + ' ' + escolhida.link; // Monta comando de download com link verificado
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
        if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-download-escolha', e, { chatId: dados.chatId }); // Registra erro no log
        await responder(sock, dados, 'Nao consegui baixar essa. Pede para minha dona checar o que houve.', msgOriginal); // Responde erro amigavel
        await concluirAmpulheta(); // Finaliza ampulheta
        return;
      }
    }

    // Se indicou nenhuma ou outra opcao no pendente de lista, limpa pendente e pede nova busca
    if (pendDl && Array.isArray(pendDl.opcoes) && /nenhuma|outra|nenhum/i.test(String(dados.texto || ''))) {
      pendentesDownload.delete(chave); // Limpa pendente anterior
      await responder(sock, dados, 'Beleza. Manda o nome certinho de novo que eu busco.', msgOriginal); // Pede novo termo
      await concluirAmpulheta(); // Finaliza ampulheta
      return;
    }

    // Continua resposta longa anterior quando solicitado
    if (pendente && (dados.querContinuar || dados.mandaNoPV || dados.texto === '')) {
      const r = await continuarResposta(sock, dados, pendente, msgOriginal); // Avanca continuacao
      if (r.fim || r.expirado || r.parado || r.semPendente) pendentes.delete(chave); // Encerra pendente concluido
      else if (r.pendenteAtualizado) pendentes.set(chave, r.pendenteAtualizado); // Atualiza estado da continuacao
      await concluirAmpulheta(); // Finaliza ampulheta
      return;
    }

    // Interrompe continuacao pendente se o usuario pedir para parar
    if (devePararContinuacao && devePararContinuacao(dados.texto)) {
      pendentes.delete(chave); // Remove pendente ativo
      await concluirAmpulheta(); // Finaliza ampulheta
      return;
    }

    // Trata correcao descartando continuacao antiga e isolando o texto corrigido
    if (ehCorrecao && ehCorrecao(dados.texto)) {
      pendentes.delete(chave); // Descarta resposta anterior em andamento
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
    const querAgendar = textoBaixo.includes('agendar') || textoBaixo.includes('agenda para') || textoBaixo.includes('agende'); // Detecta pedido de agendamento
    const querMexerMemoria = textoBaixo.includes('apagar memoria') || textoBaixo.includes('apagar memória') || textoBaixo.includes('limpar memoria') || textoBaixo.includes('mexer na memoria'); // Detecta alteracao de memoria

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

    const contextoLinguagem = resolverContextoLinguagemComCitado(dados); // Resolve estilo/idioma da resposta
    const instrucaoLinguagem = (contextoLinguagem && contextoLinguagem.instrucao)
      ? '\n[Diretriz de linguagem]: ' + contextoLinguagem.instrucao
      : ''; // Acrescenta diretriz quando houver

    let textoResposta = ''; // Resposta final a ser enviada

    // Fluxo dedicado de downloads antes do LLM
    try {
      if (downloads && downloads.ehPedidoDownload && downloads.ehPedidoDownload(dados.texto, dados.textoCitado)) {
        const linkDireto = busca && typeof busca.extrairLink === 'function'
          ? busca.extrairLink(dados.texto + ' ' + (dados.textoCitado || ''))
          : ''; // Checa link direto no pedido ou citado

        if (linkDireto) {
          const resDl = await downloads.processarDownload(dados.texto, dados.textoCitado); // Baixa diretamente pelo link
          if (resDl.precisaEscolha) {
            pendentesDownload.set(chave, { link: resDl.link || linkDireto, aguardandoFormato: true, criadoEm: Date.now() }); // Salva link aguardando escolha de musica/video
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
          const nome = busca && typeof busca.limparNome === 'function'
            ? busca.limparNome(dados.texto)
            : String(dados.texto || '').trim(); // Limpa nome para busca
          const tipo = busca && typeof busca.decidirTipoPorTexto === 'function'
            ? busca.decidirTipoPorTexto(dados.texto, '')
            : 'video'; // Define tipo de midia

          if (tipo === 'ambiguo') {
            await responder(sock, dados, 'Quer como musica ou como video? Responde musica ou video que eu baixo.', msgOriginal); // Pede esclarecimento de formato
            await concluirAmpulheta(); // Finaliza ampulheta
            return;
          }
          if (!nome) {
            await responder(sock, dados, 'Manda o nome da musica ou do video que eu busco.', msgOriginal); // Solicita nome ausente
            await concluirAmpulheta(); // Finaliza ampulheta
            return;
          }

          const opcoesEncontradas = await buscarOpcoesMidiaPorNome(nome, tipo); // Busca ate 3 opcoes
          if (!opcoesEncontradas.length) {
            await responder(sock, dados, 'Nao achei por esse nome. Manda o nome certinho ou manda o link.', msgOriginal); // Informa ausencia de resultados
            await concluirAmpulheta(); // Finaliza ampulheta
            return;
          }

          const tresOpcoes = opcoesEncontradas.slice(0, 3); // Garante teto de 3 opcoes
          pendentesDownload.set(chave, { opcoes: tresOpcoes, tipo, criadoEm: Date.now() }); // Salva pendente para escolha
          const lista = tresOpcoes.map((o, i) => (i + 1) + '. ' + o.titulo).join('\n'); // Formata lista numerada
          await responder(sock, dados, 'Achei essas. Qual tu quer?\n' + lista + '\nMarca essa mensagem e manda so o numero.', msgOriginal); // Envia opcoes
          await concluirAmpulheta(); // Finaliza ampulheta
          return;
        }
      }
    } catch (e) {
      if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-downloads', e, { chatId: dados.chatId }); // Registra falha de download
    }

    // Fluxo principal de foto, resumo de estudo ou conversa/busca via LLM
    try {
      const msgFotoCitada = !dados.temFoto ? pegarMsgFotoCitada(msgOriginal) : null; // Verifica foto citada
      const temFotoReal = !!(dados.temFoto || dados.temFotoCitada || msgFotoCitada); // Confirma presenca de imagem

      if (temFotoReal && (msgOriginal || msgFotoCitada)) {
        if (fotoServico && fotoServico.processarFoto) {
          const msgParaFoto = dados.temFoto ? msgOriginal : msgFotoCitada; // Seleciona mensagem com imagem
          const descricao = await fotoServico.processarFoto(sock, msgParaFoto, dados.texto); // Descreve imagem via Groq Vision
          textoResposta = await llm.responder(
            'A pessoa mandou uma foto e perguntou: ' + (dados.texto || 'o que tem aqui?') + '\n\nDescricao da foto: ' + descricao + instrucaoLinguagem,
            dados.textoCitado
          ); // Gera resposta baseada na descricao objetiva
        } else {
          textoResposta = await llm.responder((dados.texto || 'Descreva essa foto') + instrucaoLinguagem, dados.textoCitado); // Fallback direto no LLM
        }
      } else if (ehPedidoResumoEstudo(dados)) {
        const entradaEstudo = String(dados.texto || dados.textoCitado || '').trim(); // Conteudo de estudo enviado ou citado
        const resEstudo = await resumoEstudoMod.lerEResumirEstudo(entradaEstudo, {
          gerarResumo: async (promptEstrito, meta) => {
            let baseFinal = promptEstrito; // Prompt estrito padrao
            if (refinadorMod && typeof refinadorMod.refinarTrechos === 'function' && Array.isArray(meta.trechosBase)) {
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
            return llm.responder(baseFinal + instrucaoLinguagem, dados.textoCitado); // Gera resumo ancorado no material
          }
        }); // Executa leitura e resumo sem inventar dados ausentes

        if (!resEstudo || !resEstudo.ok) {
          contextoInvariantes.semBase = true; // Marca ausencia de base segura
          textoResposta = (resEstudo && resEstudo.aviso) || 'Nao consegui ler o conteudo do estudo para resumir sem inventar.'; // Devolve aviso objetivo quando nao ha base segura
        } else {
          textoResposta = resEstudo.aviso
            ? (resEstudo.aviso + '\n\n' + resEstudo.resumo).trim()
            : resEstudo.resumo; // Inclui aviso de limitacao caso a leitura tenha sido parcial
        }
      } else if (dados.temAudio && !dados.texto) {
        textoResposta = 'Recebi teu audio, mas ainda nao consigo transcrever audio sozinho. Manda em texto que eu respondo na hora.'; // Aviso claro para audio sem texto
      } else {
        let contextoExtra = ''; // Contexto adicional de memoria e busca refinada
        let historicoCurto = []; // Guarda registros recentes da memoria curta
        try {
          if (curta && curta.buscar) {
            const c = curta.buscar(dados.chatId, dados.texto); // Busca historico recente relevante
            if (Array.isArray(c) && c.length) {
              historicoCurto = c; // Preserva historico para apoiar busca de seguimento
              contextoExtra += '\nConversa recente: ' + JSON.stringify(c).slice(0, 1000); // Inclui contexto curto
            }
          }
        } catch {}
        try {
          if (fatos && fatos.buscarFatos) {
            const f = fatos.buscarFatos(dados.chatId, dados.texto); // Busca fatos relevantes registrados
            if (f && f.length) contextoExtra += '\nFatos do grupo: ' + JSON.stringify(f).slice(0, 1000); // Inclui fatos registrados
          }
        } catch {}

        const consultaBusca = enriquecerConsultaComContexto(dados.texto, dados, historicoCurto); // Puxa assunto anterior quando pergunta atual for curta ou solta
        const baseFactual = await prepararBaseFactual(consultaBusca); // Executa cadeia de busca e refinador quando aplicavel
        contextoInvariantes = {
          semBase: baseFactual.semBase,
          contradicoes: baseFactual.contradicoes,
          linksPermitidos: baseFactual.linksPermitidos
        }; // Atualiza metadados de validacao para a trava final
        if (baseFactual.blocoRefinado) {
          contextoExtra += '\n\nMaterial refinado da busca:\n' + baseFactual.blocoRefinado; // Anexa trechos refinados com separacao de fatos, inferencias, contradicoes e lacunas
        }

        const textoComContexto = dados.texto + contextoExtra + instrucaoLinguagem; // Monta mensagem completa para o LLM
        textoResposta = await llm.responder(textoComContexto, dados.textoCitado); // Chama geracao de resposta
      }
    } catch (e) {
      if (errosMod && errosMod.registrarErro) errosMod.registrarErro('orquestrador-orquestrar', e, { chatId: dados.chatId }); // Registra falha geral
      else console.error('Erro no orquestrador:', e); // Loga no console caso servico de erro nao exista
      if (String((e && e.message) || '').includes('429')) {
        textoResposta = 'Eis, acabou o token agora. Espera um pouco que eu volto a responder.'; // Aviso de limite de tokens
      } else {
        textoResposta = 'Aconteceu um erro, fala para minha dona checar o que houve.'; // Mensagem padrao de erro
      }
    }

    if (contextoLinguagem && typeof contextoLinguagem.posAjuste === 'function') {
      textoResposta = contextoLinguagem.posAjuste(textoResposta); // Aplica ajuste final de linguagem
    }
    if (travas && travas.limparFinal) {
      textoResposta = travas.limparFinal(textoResposta); // Aplica limpeza e travas existentes
    }
    if (invariantesMod && typeof invariantesMod.corrigirResposta === 'function') {
      textoResposta = invariantesMod.corrigirResposta(textoResposta, contextoInvariantes); // Aplica trava final de base, contradicoes, links e formatacao
    }

    try {
      if (curta && curta.adicionar) curta.adicionar(dados.chatId, dados.texto, textoResposta); // Salva turno na memoria curta
    } catch {}

    const resultado = await responder(sock, dados, textoResposta, msgOriginal); // Envia resposta ao WhatsApp
    if (resultado && resultado.respostaPendente) {
      pendentes.set(chave, resultado.respostaPendente); // Guarda continuacao caso resposta tenha sido dividida
    } else if (pendente) {
      pendentes.delete(chave); // Limpa pendente anterior quando concluido
    }

    await concluirAmpulheta(); // Finaliza ampulheta
  } catch (e) {
    await concluirAmpulheta(); // Garante saida da ampulheta mesmo em excecao nao tratada
    throw e; // Propaga erro para camada superior
  }
}

module.exports = { orquestrar, enviarMidiasBaixadas };
