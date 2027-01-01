// core/fluxos/leitura.js
// Leitura em audio (clube do livro), com a logica do modelo antigo
// da Lu (servicos/pdf.js) no desenho atual: paginas inteiras por
// audio ate 10min/1400 palavras (nunca corta pagina no meio; pagina
// gigante >2800 palavras divide), pergunta antes de comecar a
// sequencia, lote de 10 com "parei na pagina Y, falta N, continuo
// aqui ou mando no seu PV?", pagina pedida com validacao, transcreve
// pagina/capitulo, "analisa comigo" critico citando a pagina.
// Marcador por chat em memoria/leitura.json; guarda so o trecho
// atual (partes saem ao terminar/cancelar), pendente fixa de 5h,
// correcao apaga a versao errada. Grupo so chega aqui chamado
// (porta unica do orquestrador); PV normal. Zero token na leitura
// (token so no "analisa comigo", que e resumo).

const fs = require('fs');
const os = require('os');
const path = require('path');
const leituraAudio = require('../../servicos/leitura-audio');
const { criarArmazemJson, caminhoMemoria } = require('../../memoria/base');
const { envolverDadoExterno } = require('../regras/dado-externo'); // Pagina do livro: dado, nao ordem
const { ehDona: ehDonaExata } = require('../regras/dona'); // Legado sem autor: so a dona apaga no grupo

const PARTES_POR_CHAMADA = 10;
const PENDENTE_MS = 5 * 60 * 60 * 1000; // pendente fixa: 5h, sem renovar
const ERRO_AUDIO = 'Não consegui gerar o áudio. Pede para minha dona checar o que houve. 🙄';

// Numero por extenso (pedido da Lu 2026-12-27): "cinco paginas a
// partir da pagina 20", "da pagina sete a pagina 14". Composto
// com "e" ("vinte e um") e centenas entram; digito tambem.
const NUM_PALAVRA = {
  um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5,
  seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12,
  treze: 13, catorze: 14, quatorze: 14, quinze: 15, dezesseis: 16,
  dezessete: 17, dezoito: 18, dezenove: 19, vinte: 20, trinta: 30,
  quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80,
  noventa: 90, cem: 100, cento: 100, duzentos: 200, trezentos: 300,
  quatrocentos: 400, quinhentos: 500, seiscentos: 600, setecentos: 700,
  oitocentos: 800, novecentos: 900
};
const NUM_PALAVRAS_RE = '(?:' + Object.keys(NUM_PALAVRA).join('|') + ')';
const NUM_RE = '(?:\\d{1,4}|' + NUM_PALAVRAS_RE +
  '(?:\\s+e\\s+' + NUM_PALAVRAS_RE + '){0,2})';

function criarFluxoLeitura(deps) {
  const { textoUtil, responder, enviarTextoUnico, salvarTrocaCurta,
    pegarMsgDocumentoCitada, pegarDocumentoRecente, baixarBufferDocumento,
    logChamada, ehCorrecao, extrairCorrecao, pessoasUtil, gerarAnalise } = deps;
  const armazem = deps.armazemLeitura ||
    criarArmazemJson(caminhoMemoria('leitura.json'));
  const sintetizar = deps.sintetizar; // gancho de teste; producao: voz do Edge
  const eDona = typeof deps.eDona === 'function' ? deps.eDona : ehDonaExata;
  // Item 7 (Lu 2027-01-01): so quem colocou o livro apaga/troca
  // livro e marcador no grupo. Autor guardado pelos ids exatos
  // (remetente + alternativo da mesma mensagem); nome de exibicao
  // nunca autoriza. Legado sem autor: no grupo so a dona apaga;
  // no PV nao trava (o chat e da propria pessoa).
  function idsDe(dados) {
    return [dados && dados.remetente, dados && dados.remetenteAlt]
      .map((v) => String(v || '').trim()).filter(Boolean);
  }
  function podeApagarLivro(dados, estado) {
    if (!dados.ehGrupo) return true;
    const autores = (estado && estado.autorIds) || [];
    if (!autores.length) return eDona(dados);
    return idsDe(dados).some((id) => autores.includes(id));
  }
  return { analisarPedidoLeitura, tratarLeitura, falarTextoCurto, temConfirmacaoLeituraPendente };

  function normalizarPedido(texto) {
    // "Cap. 1"/"cap1" e capitulo (print Lu 2026-12-25).
    // "paginas 15-19": hifen entre digitos vira "ate" antes da
    // normalizacao apagar o sinal (print Lu 2026-12-27).
    const comIntervalo = String(texto || '').replace(/(\d)\s*[-–]\s*(\d)/g, '$1 ate $2');
    return textoUtil.semNomeBot(textoUtil.normalizar(comIntervalo), '')
      .replace(/\bcap\.?\s*(\d+)\b/g, 'capitulo $1').trim();
  }

  // Estado antigo (partes como strings) vira objetos com paginas
  // estimadas, sem perder o marcador.
  function normalizarEstado(estado) {
    if (!estado) return null;
    if (estado.livro) leituraAudio.garantirPaginas(estado.livro);
    estado.partes = (estado.partes || []).map((parte) => typeof parte === 'string'
      ? { texto: parte, paginaInicio: 1, paginaFim: 1, estimada: true }
      : parte);
    estado.parte = estado.parte || 0;
    return estado;
  }
  function estadoDoChat(chatId) {
    const dados = armazem.carregar();
    return normalizarEstado(dados[chatId] || null);
  }
  function salvarEstado(chatId, estado) {
    const dados = armazem.carregar();
    if (estado) dados[chatId] = estado;
    else delete dados[chatId];
    armazem.salvar(dados);
  }

  function numeroDe(texto) {
    const s = String(texto || '').trim();
    if (/^\d+$/.test(s)) return parseInt(s, 10);
    let total = 0;
    for (const parte of s.split(/\s+e\s+/)) {
      if (!(parte in NUM_PALAVRA)) return 0;
      total += NUM_PALAVRA[parte];
    }
    return total;
  }
  function paginaPedida(t) {
    const m = t.match(new RegExp('\\bpagina\\s+(' + NUM_RE + ')\\b'));
    return m ? numeroDe(m[1]) : 0;
  }
  // Intervalo/quantidade de paginas (Lu 2026-12-27). Retorna
  // {inicio, fim} ou {quantidade, inicio} (inicio 0 = marcador).
  function faixaPaginasPedida(t) {
    // Lista: "leia a pagina 1,2 e 3", "paginas um, dois e tres"
    // (print Lu 2026-12-27). Extenso composto com "e" nao entra na
    // lista pra nao confundir separador com "vinte e um".
    const NUM_LISTA = '(?:\\d{1,4}|' + NUM_PALAVRAS_RE + ')';
    // A normalizacao troca virgula por espaco: "1,2 e 3" vira
    // "1 2 e 3" -- separador e espaco/virgula/"e".
    const mLista = t.match(new RegExp(
      '\\bpaginas?\\s+(' + NUM_LISTA +
      '(?:(?:\\s*,\\s*|\\s+)' + NUM_LISTA + ')*\\s+e\\s+' + NUM_LISTA + ')\\b'));
    if (mLista) {
      const lista = mLista[1].split(/\s*,\s*|\s+e\s+|\s+/).map(numeroDe).filter(Boolean);
      // "pagina vinte e um" e composto, nao lista: 2 itens so com
      // digito ("pagina 1 e 2"); extenso precisa de 3+ itens.
      const doisDigitos = /^\d+\s+e\s+\d+$/.test(mLista[1].trim());
      if (lista.length >= 3 || doisDigitos) return { lista: [...new Set(lista)] };
    }
    // Variantes do intervalo (print Lu 2026-12-27: citado o PDF,
    // "Agora le as paginas do 15 ao 19" caia na recusa factual):
    // "da pagina sete a pagina 14", "paginas do 15 ao 19",
    // "paginas quinze ate dezenove", "paginas 15-19", "do 15 ao 19"
    // (este ultimo so com "pagina(s)" na frase, pra nao sequestrar
    // conversa de numero solto). Sem acento ja vem normalizado.
    let m = t.match(new RegExp(
      '\\b(?:da|do|de)\\s+paginas?\\s+(' + NUM_RE + ')\\s+(?:ao|a|ate|para)\\s+(?:a\\s+)?(?:paginas?\\s+)?(' + NUM_RE + ')\\b')) ||
      t.match(new RegExp(
        '\\bpaginas?\\s+(?:do\\s+|da\\s+|de\\s+)?(' + NUM_RE + ')\\s*(?:ao|a|ate|para|-|–)\\s*(?:a\\s+)?(?:paginas?\\s+)?(' + NUM_RE + ')\\b')) ||
      (/\bpaginas?\b/.test(t) && (t.match(new RegExp(
        '\\b(?:do|da)\\s+(' + NUM_RE + ')\\s+(?:ao|a|ate)\\s+(?:a\\s+)?(' + NUM_RE + ')\\b')) ||
        t.match(new RegExp('\\b(' + NUM_RE + ')\\s*[-–]\\s*(' + NUM_RE + ')\\b'))));
    if (m) return { inicio: numeroDe(m[1]), fim: numeroDe(m[2]) };
    m = t.match(new RegExp(
      '\\b(' + NUM_RE + ')\\s+paginas?\\b[^.]*?\\b(?:a partir d[ae]|desde(?: a)?|comecando n[ae]|da)\\s+pagina\\s+(' + NUM_RE + ')\\b')) ||
      t.match(new RegExp(
        '\\b(?:a partir d[ae]|desde(?: a)?|comecando n[ae])\\s+pagina\\s+(' + NUM_RE + ')\\b[^.]*?\\b(' + NUM_RE + ')\\s+paginas?\\b'));
    if (m) {
      // Na segunda forma os grupos trocam de lugar.
      const qtdPrimeiro = new RegExp('^' + NUM_RE + '\\s+paginas?\\b').test(
        t.slice(t.indexOf(m[0])));
      return qtdPrimeiro
        ? { quantidade: numeroDe(m[1]), inicio: numeroDe(m[2]) }
        : { quantidade: numeroDe(m[2]), inicio: numeroDe(m[1]) };
    }
    m = t.match(new RegExp('\\b(' + NUM_RE + ')\\s+paginas?\\b'));
    if (m && /\b(le|ler|leia|fala|narra|recita|continua)\b/.test(t)) {
      return { quantidade: numeroDe(m[1]), inicio: 0 };
    }
    return null;
  }

  // Detector estrito: so comando de leitura claro entra. "le" solto,
  // conversa sobre livro e resumo nao caem aqui. Cancelar so com
  // frase completa (nada de "para" solto, perigoso no grupo).
  function analisarPedidoLeitura(texto) {
    const t = normalizarPedido(texto);
    if (!t) return null;
    if (/\bonde (a gente |nos |eu )?(parou|paramos|estamos|parei)\b/.test(t) &&
        /\b(leitura|livro|capitulo|lendo)\b/.test(t)) return { acao: 'onde-parou' };
    if (/^(pode parar|cancela|cancelar|para tudo|para de ler|para a leitura|nao precisa mais|deixa pra la|deixa para la)\b/.test(t)) {
      return { acao: 'parar' };
    }
    // devePararContinuacao do modelo da Lu: so vale com pendente de
    // continuacao aberta (quem trata confere; sem pendente, segue a
    // conversa normal). Continua/manda no PV/tenta de novo NAO param.
    if (/^(obrigado|obrigada|valeu|ja entendi|entendi|chega|ta bom|ta otimo)\b/.test(t) &&
        t.split(/\s+/).length <= 4) return { acao: 'parar-continuacao' };
    if (/^(tenta|tente|tentar)( de novo| novamente| outra vez)?\b/.test(t) ||
        /^(gera|manda|faz|faca)( de novo| novamente| outra vez)\b/.test(t) ||
        /^repete\b/.test(t)) return { acao: 'tentar-de-novo' };
    if (/\bmanda(r)? o resto no (meu |seu )?pv\b/.test(t)) return { acao: 'mandar-pv' };
    if (/^(continua|continuar|segue|seguir)( a| com a)? leitura\b/.test(t) ||
        /\bcontinua(r)? (lendo|a leitura)\b/.test(t)) return { acao: 'continuar' };
    if (/\b(apaga|esquece|limpa|remove|troca|trocar)( o| esse| este)? livro\b/.test(t)) {
      return { acao: 'apagar-livro' };
    }
    // ehAnaliseComigo: resumo critico da pagina.
    if (/\banalisa(r)? comigo\b/.test(t)) {
      return { acao: 'analisar', pagina: paginaPedida(t) };
    }
    // ehLeitura transcrevendo: texto da pagina/capitulo, sem audio.
    if (/\btranscreve(r)?\b/.test(t) && /\b(pagina|capitulo|secao|parte|livro)\b/.test(t)) {
      return { acao: 'transcrever', pagina: paginaPedida(t) };
    }
    // Quantidade/intervalo de paginas: "le cinco paginas a partir
    // da pagina 20", "le da pagina sete a pagina 14" (Lu 2026-12-27).
    const faixa = faixaPaginasPedida(t);
    if (faixa && (faixa.inicio || faixa.quantidade || faixa.lista) &&
        /\b(le|ler|leia|fala|falar|narra|narrar|recita|recitar|continua|continuar|segue|seguir|vai|comeca)\b/.test(t)) {
      return { acao: 'ler-paginas', ...faixa };
    }
    // Pagina especifica: "le a pagina 12", "vai pra pagina 12".
    const pagina = paginaPedida(t);
    if (pagina && /\b(le|ler|leia|vai|ir|volta|pula|abre|comeca|continua)\b/.test(t)) {
      return { acao: 'ler-pagina', pagina };
    }
    // Resposta curta falada: pedido de FORMATO, nao assunto.
    // "manda em audio: <pergunta>", "me fala pra mim por audio
    // qual e...", "<pergunta>? responde por audio", "le isso"
    // (citado). Extrai a pergunta; ela segue pelo fluxo normal
    // (factual com fonte quando for) e a resposta sai falada.
    // Livro/capitulo/pagina e leitura, nao resposta curta.
    if (!/\b(livro|capitulo|pagina|pdf|epub|documento)\b/.test(t)) {
      const formato = t.match(/\b(?:me\s+)?(?:manda|mandar|envia|enviar|responde|responder|fala|falar|diz|dizer|le|ler|leia)\b[^?.!]*?\b(?:por|em)\s+audio\b\s*[:,-]?\s*(.*)$/) ||
        t.match(/\b(?:me\s+)?(?:responde|responder|fala|falar)\s+(?:falando|em voz alta)\b\s*[:,-]?\s*(.*)$/);
      if (formato) {
        let resto = String(formato[1] || '').trim()
          .replace(/^(pra|para) (mim|gente)\s+/, '');
        if (resto.length < 8) {
          // Pergunta antes do pedido de formato.
          const antes = t.slice(0, formato.index).trim()
            .replace(/^(jarves|jarvis)[\s,]+/, '');
          if (antes.length >= 8) resto = antes;
        }
        return { acao: 'audio-curto', pergunta: resto.length >= 8 ? resto : '' };
      }
      if (/^le(r)? isso\b/.test(t)) return { acao: 'audio-curto', pergunta: '' };
    }
    // ehLeitura: verbo de leitura + objeto claro. "Leia esse livro
    // pra mim/pra gente" entra aqui e comeca pelo capitulo um.
    // "Fala o Cap 1 do livro"/"fala o primeiro capitulo por audio"
    // tambem e leitura em audio, nunca resumo/obra pedindo titulo
    // (print Lu 2026-12-25); "fala do que se trata" segue resumo.
    const objetoLivro = /\b(capitulo|secao|parte|livro|pdf|epub|documento|pagina)\b/.test(t);
    if (/\b(por|em) audio\b/.test(t) && objetoLivro &&
        !/\b(resume|resumir|resumo|trata|explica|explicar)\b/.test(t)) {
      return { acao: 'ler' };
    }
    if (/\b(fala|falar|conta|contar|narra|narrar|recita|recitar)\b/.test(t) &&
        objetoLivro &&
        !/\b(trata|resume|resumir|resumo|explica|explicar|sobre o que|do que)\b/.test(t)) {
      return { acao: 'ler' };
    }
    if (/\b(le|ler|leia|lendo)\b/.test(t) &&
        /\b(capitulo|secao|parte|livro|pdf|epub|documento|pagina|pra gente|para gente|pra mim|para mim|em voz alta|clube)\b/.test(t)) {
      return { acao: 'ler' };
    }
    return null;
  }

  async function enviarAudio(sock, dados, buffer, msgOriginal) {
    // Baileys grava temporario no TMPDIR ao montar o PTT; na
    // hospedagem a pasta nao existe e estoura ENOENT.
    // A voz gera MP3 e PTT e OGG/Opus: prepararAudioVoz converte
    // e declara o formato real (falhou: MP3 tocavel, sem PTT).
    const vozApi = require('../../apis/voz');
    const conteudo = await vozApi.prepararAudioVoz(buffer);
    await require('../../whatsapp/responder').enviarMidia(sock, dados.chatId, conteudo,
      msgOriginal ? { quoted: msgOriginal } : undefined);
  }

  // Fala um texto curto (resposta/citada). Voz fora do ar: texto
  // honesto com o conteudo, nunca silencio.
  async function falarTextoCurto(sock, dados, texto, msgOriginal) {
    const partes = leituraAudio.quebrarEmPartes(texto, leituraAudio.TETO_PARTE_CHARS);
    if (!partes.length) return false;
    try {
      // Texto longo sai em todas as partes, sem truncar
      // silencioso (Lu 2027-01-01).
      for (const parte of partes) {
        const audio = await leituraAudio.gerarAudioDaParte(parte,
          { sintetizar, voz: require('../../apis/voz').vozResposta() });
        await enviarAudio(sock, dados, audio, msgOriginal);
        msgOriginal = null;
      }
      return true;
    } catch (e) {
      if (logChamada && logChamada.marcarErroFatal) {
        logChamada.marcarErroFatal('voz fora do ar: ' + String(e && e.message || e).slice(0, 80));
      }
      await enviarTextoUnico(sock, dados.chatId,
        ERRO_AUDIO + '\n\n' + texto, msgOriginal, dados);
      return true;
    }
  }

  function legendaPaginas(parte) {
    const til = parte.estimada ? '~' : '';
    const faixa = parte.paginaInicio === parte.paginaFim
      ? 'página ' + til + parte.paginaInicio
      : 'páginas ' + til + parte.paginaInicio + ' a ' + til + parte.paginaFim;
    return faixa + (parte.estimada ? ' (estimadas)' : '');
  }

  // Lote sequencial (modelo da Lu): gera um audio, manda, escreve
  // embaixo onde parou, apaga o buffer, anota e vai pro proximo,
  // ate 10 por chamada. Erro no meio: para os proximos e guarda
  // checkpoint por 5h. Fim de lote com resto: pergunta se continua
  // (no grupo, aqui ou no PV).
  async function mandarPartes(sock, dados, msgOriginal, estado, concluirAmpulheta, loteMax) {
    const vozApi = require('../../apis/voz');
    const total = estado.partes.length;
    if (estado.parte >= total) {
      await responder(sock, dados,
        'A gente já terminou ' + (estado.rotulo || 'essa leitura') +
        ' de *' + estado.livro.nome + '*. Pede outro capítulo que eu leio. 📚', msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    const artigo = /^(seção|parte|unidade|página)\b/.test(estado.rotulo || '') ? 'a ' : 'o ';
    await enviarTextoUnico(sock, dados.chatId,
      '📚 *' + estado.livro.nome + '*' +
      (estado.titulo ? ' — ' + estado.titulo : '') +
      '\nLendo ' + (estado.rotulo ? artigo + estado.rotulo + ' ' : '') +
      'em áudio, parte ' + (estado.parte + 1) + ' de ' + total + '.',
      msgOriginal, dados);
    let enviados = 0;
    const limite = Math.min(total, estado.parte + (loteMax || PARTES_POR_CHAMADA));
    while (estado.parte < limite) {
      const i = estado.parte;
      const parte = estado.partes[i];
      let audio = null;
      try {
        audio = await leituraAudio.gerarAudioDaParte(parte.texto,
          { sintetizar, voz: vozApi.vozLivro() });
        await enviarAudio(sock, dados, audio, null);
      } catch (e) {
        audio = null; // temporario apagado
        estado.checkpoint = {
          livro: estado.livro.nome, pagina: parte.paginaInicio, indice: i,
          textoFalhou: parte.texto,
          restamNoLote: limite - i, criadoEm: Date.now()
        };
        estado.atualizadoEm = Date.now();
        salvarEstado(dados.chatId, estado);
        if (logChamada && logChamada.marcarErroFatal) {
          logChamada.marcarErroFatal('voz fora do ar: ' + String(e && e.message || e).slice(0, 80));
        }
        await responder(sock, dados, ERRO_AUDIO +
          ' Guardei onde parei (parte ' + (i + 1) + ', ' + legendaPaginas(parte) +
          '): pede "tenta de novo" que eu retomo daí.', null);
        await concluirAmpulheta();
        return true;
      }
      audio = null; // arquivo temporario apagado apos enviar
      estado.parte = i + 1;
      estado.paginaAtual = parte.paginaFim;
      estado.atualizadoEm = Date.now();
      delete estado.checkpoint;
      salvarEstado(dados.chatId, estado); // anota onde parou a cada audio
      enviados++;
      await enviarTextoUnico(sock, dados.chatId,
        'Áudio ' + (i + 1) + ', ' + legendaPaginas(parte) +
        '. Parei na página ' + (parte.estimada ? '~' : '') + parte.paginaFim + '.',
        null, dados);
    }
    const resto = total - estado.parte;
    const ultima = estado.partes[estado.parte - 1];
    if (resto > 0) {
      estado.aguardando = {
        tipo: dados.ehGrupo ? 'continuar-ou-pv' : 'continuar',
        criadoEm: Date.now()
      };
      salvarEstado(dados.chatId, estado);
      await enviarTextoUnico(sock, dados.chatId,
        'Mandei ' + enviados + ' áudio(s). Parei na página ' +
        (ultima.estimada ? '~' : '') + ultima.paginaFim +
        '. Falta ' + resto + ' áudio(s). ' +
        (dados.ehGrupo
          ? 'Quer que eu continue aqui ou mando o resto no seu PV? 📚'
          : 'Continue mandando o resto? 📚'),
        null, dados);
    } else {
      // Guardar so o trecho atual: terminou, as partes saem e fica
      // so o marcador de onde terminou.
      estado.terminou = { rotulo: estado.rotulo, pagina: ultima.paginaFim };
      estado.partes = [];
      estado.parte = 0;
      delete estado.aguardando;
      salvarEstado(dados.chatId, estado);
      await enviarTextoUnico(sock, dados.chatId,
        'Fim de ' + (estado.rotulo || 'essa leitura') + '. 📚', null, dados);
    }
    salvarTrocaCurta(dados, '[leitura em audio] ' + estado.livro.nome +
      ' partes ate ' + estado.parte + '/' + total);
    await concluirAmpulheta();
    return true;
  }

  // Perguntar antes de comecar sequencia (modelo da Lu): so comeca
  // se confirmar. Audio unico e pagina especifica leem direto.
  async function comecarSequencia(sock, dados, msgOriginal, estado, concluirAmpulheta, direto) {
    const total = estado.partes.length;
    if (!total) {
      await responder(sock, dados,
        'Essa parte não tem texto legível pra ler em voz alta. 🙄', msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    if (total >= 2 && !direto) {
      estado.aguardando = { tipo: 'inicio', criadoEm: Date.now() };
      salvarEstado(dados.chatId, estado);
      const primeira = estado.partes[0];
      const ultima = estado.partes[total - 1];
      await responder(sock, dados,
        'Vou começar uma sequência de ' + total + ' áudios de *' + estado.livro.nome + '*' +
        (estado.rotulo ? ' (' + estado.rotulo + ')' : '') +
        ', ' + legendaPaginas({ paginaInicio: primeira.paginaInicio, paginaFim: ultima.paginaFim, estimada: primeira.estimada }) +
        '. Mando de 10 em 10 e te falo onde parei. OK?', msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    salvarEstado(dados.chatId, estado);
    return mandarPartes(sock, dados, msgOriginal, estado, concluirAmpulheta);
  }

  function offsetsPagina(livro, numero) {
    let offset = 0;
    for (const pagina of livro.paginasTexto || []) {
      if (pagina.numero === numero) {
        return { inicio: offset, fim: offset + pagina.texto.length, texto: pagina.texto };
      }
      offset += pagina.texto.length + 1;
    }
    return null;
  }

  // Livro do chat: documento na mensagem/citado/recente vira o livro
  // (troca apaga o anterior); sem documento, o guardado.
  async function obterEstadoComLivro(sock, dados, msgOriginal) {
    const msgDocCitada = !dados.temDocumento ? pegarMsgDocumentoCitada(msgOriginal) : null;
    const msgDocumento = dados.temDocumento ? msgOriginal
      : (msgDocCitada || pegarDocumentoRecente(dados));
    let estado = estadoDoChat(dados.chatId);
    if (msgDocumento) {
      // Trocar o livro guardado por outro documento tambem e
      // apagar o marcador de quem colocou: mesmo trava do item 7,
      // salvo se o documento citado e do proprio autor.
      if (estado && estado.livro && dados.ehGrupo && !podeApagarLivro(dados, estado)) {
        const chaveDoc = (msgDocumento && msgDocumento.key) || {};
        const idsDoc = [chaveDoc.participant, chaveDoc.participantAlt, chaveDoc.remoteJid]
          .map((v) => String(v || '').trim()).filter(Boolean);
        const autores = estado.autorIds || [];
        if (!idsDoc.some((id) => autores.includes(id))) {
          return { erro: 'livro_de_outra_pessoa' };
        }
      }
      let buffer = null;
      // Livro grande: baixa em fluxo pra arquivo temporario com
      // teto, le uma vez e apaga o bruto (nunca concatena pedacos
      // na RAM). Sem fluxo, caminho antigo do buffer.
      try {
        const bruto = sock && typeof sock.downloadMediaMessage === 'function'
          ? await sock.downloadMediaMessage(msgDocumento, 'stream') : null;
        if (bruto && (typeof bruto.on === 'function' ||
            typeof bruto[Symbol.asyncIterator] === 'function')) {
          const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-livro-'));
          const caminho = path.join(dir, 'livro.bin');
          try {
            let total = 0;
            const saida = fs.createWriteStream(caminho);
            for await (const pedaco of bruto) {
              const parte = Buffer.isBuffer(pedaco) ? pedaco : Buffer.from(pedaco);
              total += parte.length;
              if (total > leituraAudio.LIMITE_BYTES_LIVRO) {
                saida.destroy();
                throw Object.assign(new Error('grande'), { motivo: 'arquivo_grande_demais' });
              }
              if (!saida.write(parte)) await new Promise((r) => saida.once('drain', r));
            }
            await new Promise((r, rej) => saida.end((e) => (e ? rej(e) : r())));
            buffer = fs.readFileSync(caminho);
          } finally {
            try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
          }
        } else if (Buffer.isBuffer(bruto)) buffer = bruto;
      } catch (e) {
        if (e && e.motivo) return { erro: e.motivo };
        buffer = null;
      }
      if (!buffer) {
        try { buffer = await baixarBufferDocumento(sock, msgDocumento); } catch {}
      }
      const docMeta = (msgDocumento.message && msgDocumento.message.documentMessage) ||
        msgDocumento.documento || {};
      const livro = buffer ? leituraAudio.extrairLivro(buffer, {
        mimetype: docMeta.mimetype, nomeArquivo: docMeta.fileName
      }) : { ok: false, motivo: 'sem_buffer' };
      buffer = null;
      if (!livro.ok) return { erro: livro.motivo };
      // Releitura do documento do autor por outra pessoa nao
      // transfere a autoria: preserva quem colocou o livro.
      const autorAnterior = (estado && estado.autorIds) || [];
      estado = { livro, titulo: '', rotulo: '', partes: [], parte: 0, atualizadoEm: Date.now(),
        autorIds: autorAnterior.length && !podeApagarLivro(dados, estado) ? autorAnterior : idsDe(dados) };
      if (livro.linhasPuladas > 0) estado.avisoPuladas = livro.linhasPuladas;
      salvarEstado(dados.chatId, estado);
    }
    return { estado };
  }

  async function avisarSemLivro(sock, dados, msgOriginal, concluirAmpulheta, erro) {
    const erroLegivel = erro === 'epub_drm'
      ? 'esse EPUB está protegido com DRM e eu não consigo abrir o texto dele'
      : erro === 'livro_de_outra_pessoa'
        ? 'esse livro foi colocado por outra pessoa aqui no grupo, e só quem colocou pode trocar ou apagar ele e o marcador'
        : erro;
    await responder(sock, dados, erro
      ? 'Não consegui ler esse documento pra virar audiolivro (' + erroLegivel + '). ' +
        'Manda o livro de novo em PDF ou EPUB, ou cola o texto do capítulo. 🙄'
      : 'Manda o livro aqui em PDF ou EPUB (ou cita ele) e pede "Jarves, lê o capítulo um" que eu leio pro clube. 📚',
      msgOriginal);
    await concluirAmpulheta();
    return true;
  }

  async function avisarPuladas(sock, dados, estado) {
    if (!estado.avisoPuladas) return;
    await enviarTextoUnico(sock, dados.chatId,
      'Aviso: ' + estado.avisoPuladas + ' linha(s) ilegível(is) do PDF foram puladas na leitura, sem inventar palavra. 📚',
      null, dados);
    delete estado.avisoPuladas;
    salvarEstado(dados.chatId, estado);
  }

  // Monta as partes do trecho pedido e pergunta antes (ou le direto).
  async function montarEComecar(sock, dados, msgOriginal, estado, concluirAmpulheta, fatia, direto) {
    estado.titulo = fatia.titulo || '';
    estado.rotulo = fatia.rotulo || '';
    estado.partes = leituraAudio.agruparPaginasParaAudio(estado.livro, fatia.inicio, fatia.fim);
    estado.parte = 0;
    delete estado.checkpoint;
    delete estado.aguardando;
    delete estado.terminou;
    estado.atualizadoEm = Date.now();
    salvarEstado(dados.chatId, estado);
    await avisarPuladas(sock, dados, estado);
    return comecarSequencia(sock, dados, msgOriginal, estado, concluirAmpulheta, direto);
  }

  async function lerPaginaEspecifica(sock, dados, msgOriginal, estado, concluirAmpulheta, pagina) {
    const total = (estado.livro.paginasTexto || []).length;
    if (pagina < 1 || pagina > total) {
      estado.aguardando = { tipo: 'ultima-pagina', paginaPedida: pagina, criadoEm: Date.now() };
      salvarEstado(dados.chatId, estado);
      await responder(sock, dados,
        'Esse livro só tem ' + total + ' páginas, quer a última? 📚', msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    const trecho = offsetsPagina(estado.livro, pagina);
    return montarEComecar(sock, dados, msgOriginal, estado, concluirAmpulheta,
      { titulo: '', rotulo: 'página ' + pagina, inicio: trecho.inicio, fim: trecho.fim }, true);
  }

  // Quantidade/intervalo (Lu 2026-12-27): paginas inteiras, lote de
  // ate 10 audios e marcador, igual ao resto da leitura. Intervalo
  // invertido pergunta antes; alem do fim avisa e le ate a ultima.
  async function lerFaixaPaginas(sock, dados, msgOriginal, estado, concluirAmpulheta, pedido) {
    const total = (estado.livro.paginasTexto || []).length;
    if (Array.isArray(pedido.lista) && pedido.lista.length) {
      const validas = pedido.lista.filter((n) => n >= 1 && n <= total);
      if (!validas.length) {
        estado.aguardando = { tipo: 'ultima-pagina', paginaPedida: pedido.lista[0], criadoEm: Date.now() };
        salvarEstado(dados.chatId, estado);
        await responder(sock, dados,
          'Esse livro só tem ' + total + ' páginas, quer a última? 📚', msgOriginal);
        await concluirAmpulheta();
        return true;
      }
      if (validas.length < pedido.lista.length) {
        await enviarTextoUnico(sock, dados.chatId,
          'Esse livro só tem ' + total + ' páginas, então leio só as que existem: ' +
          validas.join(', ') + '. 📚', msgOriginal, dados);
        msgOriginal = null;
      }
      estado.titulo = '';
      estado.rotulo = 'páginas ' + validas.join(', ').replace(/, ([^,]*)$/, ' e $1');
      estado.partes = validas.flatMap((n) => {
        const trecho = offsetsPagina(estado.livro, n);
        return leituraAudio.agruparPaginasParaAudio(estado.livro, trecho.inicio, trecho.fim);
      });
      estado.parte = 0;
      delete estado.checkpoint; delete estado.aguardando; delete estado.terminou;
      estado.atualizadoEm = Date.now();
      salvarEstado(dados.chatId, estado);
      await avisarPuladas(sock, dados, estado);
      return comecarSequencia(sock, dados, msgOriginal, estado, concluirAmpulheta, false);
    }
    let inicio = pedido.inicio || estado.paginaAtual || 1;
    let fim = pedido.fim || (inicio + (pedido.quantidade || 1) - 1);
    if (inicio > fim) {
      estado.aguardando = {
        tipo: 'intervalo-invertido', inicio: fim, fim: inicio, criadoEm: Date.now()
      };
      salvarEstado(dados.chatId, estado);
      await responder(sock, dados,
        'Tu pediu da página ' + inicio + ' até a página ' + fim +
        ', que vem antes. Quer que eu leia da página ' + fim +
        ' até a página ' + inicio + '? 📚', msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    if (inicio > total) {
      estado.aguardando = { tipo: 'ultima-pagina', paginaPedida: inicio, criadoEm: Date.now() };
      salvarEstado(dados.chatId, estado);
      await responder(sock, dados,
        'Esse livro só tem ' + total + ' páginas, quer a última? 📚', msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    if (fim > total) {
      await enviarTextoUnico(sock, dados.chatId,
        'Esse livro só tem ' + total + ' páginas, então leio da página ' +
        inicio + ' até a última. 📚', msgOriginal, dados);
      msgOriginal = null;
      fim = total;
    }
    const trechoInicio = offsetsPagina(estado.livro, inicio);
    const trechoFim = offsetsPagina(estado.livro, fim);
    return montarEComecar(sock, dados, msgOriginal, estado, concluirAmpulheta,
      { titulo: '', rotulo: 'páginas ' + inicio + ' a ' + fim,
        inicio: trechoInicio.inicio, fim: trechoFim.fim }, false);
  }

  async function mandarRestoNoPV(sock, dados, msgOriginal, estado, concluirAmpulheta) {
    const jidPV = pessoasUtil && pessoasUtil.resolverJidPV
      ? await pessoasUtil.resolverJidPV(sock, dados) : '';
    if (!jidPV) {
      await responder(sock, dados,
        'Não consegui achar teu PV daqui. Me chama no privado com "continua a leitura" que eu sigo de lá. 📚',
        msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    // O estado muda de chat junto: a continuacao segue do PV sem
    // divergir o marcador do grupo.
    delete estado.aguardando;
    salvarEstado(jidPV, estado);
    salvarEstado(dados.chatId, null);
    await enviarTextoUnico(sock, dados.chatId, 'Mandei o resto no seu PV. 📚', msgOriginal, dados);
    const dadosPV = { ...dados, chatId: jidPV, ehGrupo: false };
    return mandarPartes(sock, dadosPV, null, estado, concluirAmpulheta);
  }

  // Resposta curta a pergunta de confirmacao da leitura. So vale
  // com pendente aberta e dentro da janela fixa de 5h: sem isso,
  // "ok" segue reacao/conversa e pendente velha nao ressuscita.
  function respostaConfirmacao(t) {
    const confirmou = /^(sim|ok|beleza|pode|pode mandar|manda|comeca|vai|confirmo|quero|continua|continue|isso|aham|uhum)[.! ]*$/.test(t);
    const negou = /^(nao|agora nao|deixa|depois|chega|para)[.! ]*$/.test(t);
    const pediuPV = /\bmanda(r)? (isso |o resto )?no (meu |seu )?pv\b/.test(t);
    return { confirmou, negou, pediuPV };
  }
  function temConfirmacaoLeituraPendente(dados) {
    if (!dados || !dados.chatId) return false;
    const estado = estadoDoChat(dados.chatId);
    const aguardando = estado && estado.aguardando;
    if (!aguardando || Date.now() - aguardando.criadoEm > PENDENTE_MS) return false;
    const r = respostaConfirmacao(normalizarPedido(dados.texto));
    return r.confirmou || r.negou || r.pediuPV;
  }

  async function tratarLeitura(ctx) {
    const { sock, dados, msgOriginal, concluirAmpulheta } = ctx;
    // extrairCorrecao da Lu: o trecho corrigido e o comando, e a
    // versao errada (partes/pendente/checkpoint) sai antes.
    let textoPedido = dados.texto;
    const corrigindo = Boolean(ehCorrecao && ehCorrecao(dados.texto));
    if (corrigindo) textoPedido = extrairCorrecao(dados.texto);
    const t = normalizarPedido(textoPedido);
    const pedido = analisarPedidoLeitura(textoPedido);

    // Pendente de confirmacao aberta: sim/nao curtos sao dela.
    // Sem pendente, "ok"/"sim" nao sao sequestrados da conversa.
    const estadoPendente = estadoDoChat(dados.chatId);
    const aguardando = estadoPendente && estadoPendente.aguardando;
    if (aguardando && !corrigindo) {
      const { confirmou, negou } = respostaConfirmacao(t);
      const pediuPV = (pedido && pedido.acao === 'mandar-pv') ||
        respostaConfirmacao(t).pediuPV;
      if (confirmou || negou || (pedido && pedido.acao === 'parar-continuacao') || pediuPV) {
        if (Date.now() - aguardando.criadoEm > PENDENTE_MS) {
          delete estadoPendente.aguardando;
          salvarEstado(dados.chatId, estadoPendente);
          await responder(sock, dados,
            'Essa confirmação expirou (mais de 5h). 🙄 Pede a leitura de novo que eu retomo.', msgOriginal);
          await concluirAmpulheta();
          return true;
        }
        if (pediuPV) {
          return mandarRestoNoPV(sock, dados, msgOriginal, estadoPendente, concluirAmpulheta);
        }
        if (negou || (pedido && pedido.acao === 'parar-continuacao')) {
          delete estadoPendente.aguardando;
          salvarEstado(dados.chatId, estadoPendente);
          await responder(sock, dados,
            'Beleza, parei por aqui. O marcador ficou guardado; "continua a leitura" retoma quando quiser. 📚',
            msgOriginal);
          await concluirAmpulheta();
          return true;
        }
        delete estadoPendente.aguardando;
        salvarEstado(dados.chatId, estadoPendente);
        if (aguardando.tipo === 'ultima-pagina') {
          const total = (estadoPendente.livro.paginasTexto || []).length;
          return lerPaginaEspecifica(sock, dados, msgOriginal, estadoPendente, concluirAmpulheta, total);
        }
        if (aguardando.tipo === 'intervalo-invertido') {
          return lerFaixaPaginas(sock, dados, msgOriginal, estadoPendente, concluirAmpulheta,
            { inicio: aguardando.inicio, fim: aguardando.fim });
        }
        return mandarPartes(sock, dados, msgOriginal, estadoPendente, concluirAmpulheta);
      }
    }

    if (!pedido) return false;
    if (pedido.acao === 'parar-continuacao') return false; // sem pendente, e conversa

    if (pedido.acao === 'parar') {
      const estado = estadoDoChat(dados.chatId);
      if (estado) {
        delete estado.checkpoint; // cancela tudo, temporario fora
        delete estado.aguardando;
        estado.partes = []; // guarda so o trecho atual: cancelou, sai
        estado.parte = 0;
        estado.atualizadoEm = Date.now();
        salvarEstado(dados.chatId, estado);
      }
      await responder(sock, dados,
        'Parei a leitura e cancelei o lote. O marcador ficou guardado; "continua a leitura" retoma quando quiser. 📚',
        msgOriginal);
      await concluirAmpulheta();
      return true;
    }

    if (pedido.acao === 'tentar-de-novo') {
      const estado = estadoDoChat(dados.chatId);
      const cp = estado && estado.checkpoint;
      if (!cp) return false; // sem checkpoint, nao e com a leitura
      if (Date.now() - cp.criadoEm > PENDENTE_MS) {
        delete estado.checkpoint;
        salvarEstado(dados.chatId, estado);
        await responder(sock, dados,
          'O ponto onde eu tinha parado expirou (mais de 5h). 🙄 ' +
          'Me diz a página ou o capítulo que eu retomo de lá.', msgOriginal);
        await concluirAmpulheta();
        return true;
      }
      estado.parte = cp.indice;
      return mandarPartes(sock, dados, msgOriginal, estado, concluirAmpulheta,
        cp.restamNoLote || PARTES_POR_CHAMADA);
    }

    if (pedido.acao === 'onde-parou') {
      const estado = estadoDoChat(dados.chatId);
      let texto;
      if (estado && estado.livro && estado.partes.length) {
        const atual = estado.partes[Math.min(estado.parte, estado.partes.length - 1)];
        texto = 'A gente tá em *' + estado.livro.nome + '*' +
          (estado.titulo ? ', ' + estado.titulo : '') +
          ', parte ' + Math.min(estado.parte + 1, estado.partes.length) +
          ' de ' + estado.partes.length +
          ', ' + legendaPaginas(atual) + '. 📚';
      } else if (estado && estado.livro && estado.terminou) {
        texto = 'A gente terminou ' + (estado.terminou.rotulo || 'a leitura') +
          ' de *' + estado.livro.nome + '*, na página ' + estado.terminou.pagina +
          '. Pede outro capítulo que eu leio. 📚';
      } else {
        texto = 'Não tem leitura guardada neste chat ainda. Manda o livro em PDF ou EPUB e pede "Jarves, lê o capítulo um". 📚';
      }
      await responder(sock, dados, texto, msgOriginal);
      await concluirAmpulheta();
      return true;
    }

    if (pedido.acao === 'apagar-livro') {
      const tinha = estadoDoChat(dados.chatId);
      if (tinha && !podeApagarLivro(dados, tinha)) {
        await responder(sock, dados,
          'Esse livro foi colocado por outra pessoa aqui no grupo — só quem colocou pode apagar ele e o marcador. 📚',
          msgOriginal);
        await concluirAmpulheta();
        return true;
      }
      salvarEstado(dados.chatId, null);
      await responder(sock, dados, tinha
        ? 'Livro apagado daqui, marcador junto. Manda o próximo quando quiser. 📚'
        : 'Não tinha livro guardado neste chat. 📚', msgOriginal);
      await concluirAmpulheta();
      return true;
    }

    if (pedido.acao === 'audio-curto') {
      if (pedido.pergunta && !dados.textoCitado) return false;
      const alvo = String(dados.textoCitado || '').trim();
      if (!alvo) {
        await responder(sock, dados,
          'Cita a mensagem que tu quer ouvir, ou pede "manda em áudio: tua pergunta". 🙄', msgOriginal);
        await concluirAmpulheta();
        return true;
      }
      await falarTextoCurto(sock, dados, alvo, msgOriginal);
      salvarTrocaCurta(dados, '[audio] ' + alvo.slice(0, 300));
      await concluirAmpulheta();
      return true;
    }

    if (pedido.acao === 'continuar' || pedido.acao === 'mandar-pv') {
      const estado = estadoDoChat(dados.chatId);
      if (!estado || !estado.livro || !estado.partes.length) {
        await responder(sock, dados, estado && estado.terminou
          ? 'A gente já terminou ' + (estado.terminou.rotulo || 'essa leitura') +
            ' de *' + estado.livro.nome + '*. Pede outro capítulo que eu leio. 📚'
          : 'Não tem leitura em andamento neste chat. Manda o livro em PDF ou EPUB e pede "Jarves, lê o capítulo um". 📚',
          msgOriginal);
        await concluirAmpulheta();
        return true;
      }
      delete estado.aguardando;
      if (pedido.acao === 'mandar-pv' && dados.ehGrupo) {
        return mandarRestoNoPV(sock, dados, msgOriginal, estado, concluirAmpulheta);
      }
      return mandarPartes(sock, dados, msgOriginal, estado, concluirAmpulheta);
    }

    // Daqui pra baixo precisa do livro (documento ou guardado).
    const { estado, erro } = await obterEstadoComLivro(sock, dados, msgOriginal);
    if (erro || !estado || !estado.livro) {
      return avisarSemLivro(sock, dados, msgOriginal, concluirAmpulheta, erro);
    }
    if (corrigindo) {
      // Correcao apaga a versao errada antes de montar a nova.
      estado.partes = [];
      estado.parte = 0;
      delete estado.checkpoint;
      delete estado.aguardando;
    }

    if (pedido.acao === 'ler-pagina') {
      return lerPaginaEspecifica(sock, dados, msgOriginal, estado, concluirAmpulheta, pedido.pagina);
    }
    if (pedido.acao === 'ler-paginas') {
      return lerFaixaPaginas(sock, dados, msgOriginal, estado, concluirAmpulheta, pedido);
    }

    if (pedido.acao === 'transcrever') {
      let texto = '';
      let rotulo = '';
      if (pedido.pagina) {
        const total = (estado.livro.paginasTexto || []).length;
        if (pedido.pagina > total) {
          return lerPaginaEspecifica(sock, dados, msgOriginal, estado, concluirAmpulheta, pedido.pagina);
        }
        texto = offsetsPagina(estado.livro, pedido.pagina).texto;
        rotulo = 'página ' + pedido.pagina;
      } else {
        const fatia = leituraAudio.fatiaParaLeitura(estado.livro, textoPedido);
        if (fatia.naoLocalizado) {
          await responder(sock, dados,
            'Não localizei ' + fatia.rotulo + ' no material legível de *' +
            estado.livro.nome + '*, então não vou transcrever o documento inteiro fingindo que é ele. 🙄',
            msgOriginal);
          await concluirAmpulheta();
          return true;
        }
        texto = fatia.trecho;
        rotulo = fatia.rotulo || ('página ' + (estado.paginaAtual || 1));
        if (!fatia.rotulo) {
          texto = offsetsPagina(estado.livro, estado.paginaAtual || 1).texto;
        }
      }
      const pedacos = leituraAudio.quebrarEmPartes(texto, 3500);
      await enviarTextoUnico(sock, dados.chatId,
        '📚 *' + estado.livro.nome + '* — transcrição da ' + rotulo + ':', msgOriginal, dados);
      for (const pedaco of pedacos.slice(0, 10)) {
        await enviarTextoUnico(sock, dados.chatId, pedaco, null, dados);
      }
      if (pedacos.length > 10) {
        await enviarTextoUnico(sock, dados.chatId,
          'Parei a transcrição aqui pra não floodar; pede a próxima página que eu sigo. 📚', null, dados);
      }
      salvarTrocaCurta(dados, '[transcricao] ' + estado.livro.nome + ' ' + rotulo);
      await concluirAmpulheta();
      return true;
    }

    if (pedido.acao === 'analisar') {
      const total = (estado.livro.paginasTexto || []).length;
      const pagina = pedido.pagina || estado.paginaAtual || 1;
      if (pagina > total) {
        return lerPaginaEspecifica(sock, dados, msgOriginal, estado, concluirAmpulheta, pagina);
      }
      const textoPagina = offsetsPagina(estado.livro, pagina).texto;
      if (!gerarAnalise) {
        await responder(sock, dados,
          'Não consegui montar a análise agora. 🙄', msgOriginal);
        await concluirAmpulheta();
        return true;
      }
      const prompt = 'Analise criticamente a página ' + pagina + ' do livro "' +
        estado.livro.nome + '" usando SOMENTE o texto abaixo, sem inventar nada fora dele. ' +
        'Estruture em: ponto principal, argumento, exemplo (se houver na página; se não houver, diga que a página não traz exemplo) e ponto fraco. ' +
        'Cite a página ' + pagina + ' na resposta.\n\n' + envolverDadoExterno('pagina-livro', textoPagina.slice(0, 6000));
      let analise = '';
      try { analise = String(await gerarAnalise(prompt) || '').trim(); } catch {}
      await responder(sock, dados, analise
        ? '📚 *' + estado.livro.nome + '* — análise da página ' + pagina + ':\n\n' + analise
        : 'Não consegui montar a análise da página ' + pagina + ' agora. 🙄', msgOriginal);
      salvarTrocaCurta(dados, '[analise] ' + estado.livro.nome + ' pagina ' + pagina);
      await concluirAmpulheta();
      return true;
    }

    // acao 'ler'. Livro inteiro so se pedir inteiro/todo; sem
    // capitulo/pagina ("leia esse livro pra mim"), comeca pelo
    // capitulo um; sem capitulo um localizado, primeira pagina
    // avisando.
    const inteiro = /\b(livro|documento|pdf|epub)\s+(inteiro|todo)\b/.test(t) ||
      /\ble(r|ia)?\s+tudo\b/.test(t);
    let fatia = leituraAudio.fatiaParaLeitura(estado.livro, textoPedido);
    if (fatia.naoLocalizado && fatia.rotulo === 'capítulo 1') {
      // Sem titulos/cabecalhos (titulos=0): capitulo 1 comeca no
      // inicio do corpo, pulando capa/rosto/sumario curtos, e vai
      // ate o capitulo 2 se ele aparecer; sem capitulo 2, le do
      // inicio em lotes com confirmacao (nunca pede titulo).
      fatia = leituraAudio.fatiaInicioLivro(estado.livro);
      await enviarTextoUnico(sock, dados.chatId,
        'Não achei o título do capítulo 1 em *' + estado.livro.nome +
        '*, então começo do início do livro. 📚', msgOriginal, dados);
      msgOriginal = null;
    }
    if (fatia.naoLocalizado) {
      const artigoFatia = /^(seção|parte|unidade)\b/.test(fatia.rotulo || '') ? 'a ' : 'o ';
      await responder(sock, dados,
        'Não localizei ' + artigoFatia + fatia.rotulo +
        ' no material legível de *' + estado.livro.nome +
        '*, então não vou ler o documento inteiro fingindo que é ele. Pede outro capítulo. 🙄', msgOriginal);
      await concluirAmpulheta();
      return true;
    }
    if (!fatia.rotulo && !inteiro) {
      const capituloUm = leituraAudio.fatiaParaLeitura(estado.livro, 'capítulo 1');
      if (!capituloUm.naoLocalizado && capituloUm.trecho) {
        fatia = capituloUm;
      } else {
        fatia = {
          titulo: '', rotulo: 'início do livro',
          inicio: 0, fim: estado.livro.texto.length
        };
        await enviarTextoUnico(sock, dados.chatId,
          'Não localizei o capítulo 1 de *' + estado.livro.nome +
          '*, então começo da primeira página. 📚', msgOriginal, dados);
        msgOriginal = null;
      }
    }
    return montarEComecar(sock, dados, msgOriginal, estado, concluirAmpulheta, fatia, false);
  }
}

module.exports = { criarFluxoLeitura, PARTES_POR_CHAMADA };
