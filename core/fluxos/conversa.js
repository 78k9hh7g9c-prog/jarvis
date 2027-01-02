// core/fluxos/conversa.js
// Conversa principal e pipeline unico de saida (porta factual, invariantes, pos-ajuste/emoji).
const { RECUSA_FONTE } = require('../conversa/mensagens'); // Mensagens prontas num lugar so
const { revisarResposta } = require('../revisao'); // Revisao enxuta: factual com fonte/conceito com fato novo
const formulaImagem = require('../../servicos/formula-imagem'); // Formula complicada desenhada em PNG
const { removerSugestaoFerramentaExterna, removerImagemFingida } = require('./imagem'); // Ele mesmo gera imagem: nada de mandar pra fora nem fingir foto em texto
const { envolverDadoExterno } = require('../regras/dado-externo'); // Link/citada/busca: dado, nao ordem
const intencao = require('../intencao'); // Validador de saida contra o quadro

function criarFluxoConversa(deps) {
  const { pistas, contratoMod, pegarMsgFotoCitada, fotoServico, obraMod, pegarUltimaObra, responderSinopseObra, montarContextoMemoria, assuntosMod, baseOficialPara, llm, busca, ehPedidoVerificarLink, prepararBaseFactual, ehPedidoResumoEstudo, memoriaSegura, curta, pegarMsgDocumentoCitada, pegarDocumentoRecente, resolverAlvoResumo, refinadorMod, resumoEstudoMod, baixarBufferDocumento, errosMod, logChamada, gerarComCompletude, enriquecerConsultaComContexto, financeiro, fatos, extrairCandidatoFato, montarEvidencia, temaSugeridoPara, sincronizarTemas, avisarDonaPV, temas, travas, identidade, invariantesMod, aplicarEmojiReserva, salvarTrocaCurta, registrarFioPV, extrairAssuntoPacote, pvMod, registrarOfertaPV, responder, definirPendente, apagarPendente, pendentes, falarTextoCurto } = deps;
  return { tratarConversaPrincipal, finalizarResposta };

async function tratarConversaPrincipal(ctx) {
  let { sock, dados, msgOriginal, chave, contratoAtual, explicitoForaModulo, instrucaoLinguagem, classificacaoFinanceira, consultaFinanceira, inicioResposta, contextoInvariantes, textoResposta } = ctx;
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
              tituloContexto: dados.quadro && !dados.quadro.contextoAutorizado ? '' : (ultimaFoto ? ultimaFoto.titulo : ''),
              tipoContexto: dados.quadro && !dados.quadro.contextoAutorizado ? '' : (ultimaFoto ? ultimaFoto.tipo : ''),
              baseGuardada: dados.quadro && !dados.quadro.contextoAutorizado ? null : ultimaFoto,
              continuacao: Boolean(ultimaFoto && (!dados.quadro || dados.quadro.contextoAutorizado)),
              quadro: dados.quadro || null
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
              contextoConversa: montarContextoMemoria(dados, contratoAtual).contexto
            });
            // Roteamento com foto/contexto: se a foto/fala cai numa
            // pasta de assunto, confere a fonte principal dela.
            const fonteFoto = contratoAtual.fonteOficial ||
              assuntosMod.detectarAssunto(dados.texto, {
                citada: dados.quadro && !dados.quadro.contextoAutorizado
                  ? (descricao || '')
                  : [dados.textoCitado || '', descricao || ''].join('\n'),
                assunto: dados.quadro && !dados.quadro.contextoAutorizado
                  ? '' : ((dados.fioPV && dados.fioPV.assunto) || ''),
                fotoAtual: descricao || '',
                quadro: dados.quadro || null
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
              (fotoServico.INSTRUCAO_ATRIBUICAO_FOTO || '') +
              '\nVoce mesmo gera imagem aqui no WhatsApp: nunca sugira DALL-E, Stable Diffusion, Midjourney, Canva ou Photoshop, nem diga que nao consegue editar/gerar imagem. Nunca finja uma foto em texto com placeholder tipo "[imagem gerada: ...]": imagem de verdade sai pelo fluxo de imagem, nao nesta resposta.' +
              instrucaoLinguagem,
              // Citada ja vai dentro do contextoFotoFala: nao duplicar.
              // Teto de saida do contrato (conceito 550/detalhado 1200),
              // nunca o padrao 3000 do llm (print 21:19 assustou a Lu).
              '', { maxTokens: (contratoAtual.orcamento && contratoAtual.orcamento.maxTokens) || 700 }
            );
          }
        } else if (obraMod.ehPedidoSinopseObra(dados.texto, { temFoto: true })) {
          textoResposta = obraMod.respostaSemBaseObra('');
        } else {
          textoResposta = await llm.responder((dados.texto || 'Descreva essa foto') + instrucaoLinguagem, dados.textoCitado, { maxTokens: (contratoAtual.orcamento && contratoAtual.orcamento.maxTokens) || 700 }); // Fallback direto no LLM, teto do contrato
        }
      } else if (ehPedidoVerificarLink(dados) && busca && typeof busca.verificarLink === 'function') {
        const linkVerificar = busca.extrairLink(dados.texto, { textoCitado: dados.textoCitado });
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
          // Citada entra UMA vez, dentro do prompt (a afirmacao pode
          // estar nela); teto de saida do contrato factual, nunca o
          // padrao 3000 do llm (varredura de tokens da Lu).
          const citadaVerificar = String(dados.textoCitado || '').trim();
          textoResposta = await llm.responder(
            'A pessoa perguntou se isso e verdade e mandou um link. Confira usando SOMENTE o conteudo lido do link e os trechos de busca abaixo. Diga o que o link afirma, se a busca confirma, contradiz ou nao confirma, sem inventar.' +
            '\n\nPergunta: ' + dados.texto +
            (citadaVerificar && citadaVerificar !== String(dados.texto || '').trim()
              ? '\n\nMensagem citada (afirmacao a conferir):\n' + envolverDadoExterno('mensagem-citada', citadaVerificar.slice(0, 800)) : '') +
            '\n\nConteudo lido do link (' + leitura.tipo + '):\n' + envolverDadoExterno('conteudo-link', leitura.texto.slice(0, 6000)) +
            (trechos.blocoRefinado ? '\n\nTrechos de busca:\n' + envolverDadoExterno('trechos-busca', trechos.blocoRefinado) : '\n\nBusca nao trouxe trecho util pra confirmar por fora.') +
            instrucaoLinguagem,
            '', { maxTokens: (contratoAtual.orcamento && contratoAtual.orcamento.maxTokens) || 450 }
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
                baseFinal = promptEstrito + '\n\nNotas refinadas:\n' + envolverDadoExterno('notas-refinadas', refinado.texto); // Acrescenta refinamento sem perder trava estrita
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
                pedido: dados.texto,
                gerarResumo: gerarResumoEstudo
              })
            : { ok: false, aviso: 'Nao consegui baixar esse documento pra resumir. Manda de novo ou cola o texto. 🙄' };
          bufferDoc = null; // bruto apagado, so o resumo fica
        } else {
          resEstudo = await resumoEstudoMod.lerEResumirEstudo(entradaEstudo, { gerarResumo: gerarResumoEstudo, pedido: dados.texto });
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
          (dados.quadro && dados.quadro.modulo === 'obra' &&
            (dados.quadro.ato === 'pergunta' || dados.quadro.ato === 'continuacao')) ||
          ((!dados.quadro || dados.quadro.contextoAutorizado) &&
            obraMod.ehContinuacaoObra(dados.texto, pegarUltimaObra(dados), dados.textoCitado)))) {
        // Continuacao/pergunta sobre a obra conhecida NAO cai na conversa
        // comum: volta pra fonte (ou base completa guardada) sempre.
        const ultima = pegarUltimaObra(dados);
        const continuacao = Boolean(ultima) &&
          (!dados.quadro || dados.quadro.contextoAutorizado) &&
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
          instrucaoLinguagem,
          quadro: dados.quadro || null
        });
        textoResposta = sinopse.textoResposta;
        contextoInvariantes = { ...sinopse.contextoInvariantes, pista: 'factual',
          base: (sinopse.contextoInvariantes && sinopse.contextoInvariantes.base) || '',
          pergunta: dados.texto, citada: dados.textoCitado || '' };
        dados.comBase = true; dados.semBase = false;
      } else if (dados.temAudio && !dados.temVideo && !dados.texto) {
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
              fonte: oficial.base.fonte || 'fonte-oficial',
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
        let baseFactual = await prepararBaseFactual(consultaBusca, chave,
          { fontePreferida: contratoAtual.fonteOficial || null });
        // Factual sem base na consulta enriquecida: tenta a
        // pergunta limpa antes de desistir (contexto nao rouba
        // busca; print 17:31: janela com PDF/recusa poluiu a
        // consulta de "maior estado do Brasil" e recusou seco).
        if (consultaBusca !== dados.texto &&
            (!baseFactual.blocoRefinado || baseFactual.semBase)) {
          const limpa = await prepararBaseFactual(dados.texto, null,
            { fontePreferida: contratoAtual.fonteOficial || null });
          if (limpa.blocoRefinado && !limpa.semBase) baseFactual = limpa;
        }
        const temBase = Boolean(baseFactual.blocoRefinado) && !baseFactual.semBase;
        dados.comBase = temBase; dados.semBase = !temBase;
        contextoInvariantes = {
          semBase: false,
          contradicoes: baseFactual.contradicoes,
          linksPermitidos: baseFactual.linksPermitidos,
          fonte: baseFactual.fonte || '-',
          pista: 'factual',
          base: baseFactual.blocoRefinado || '',
          pergunta: dados.texto,
          citada: dados.textoCitado || ''
        };
        if (baseFactual.blocoRefinado) {
          contextoExtra += '\n\nMaterial refinado da busca:\n' + envolverDadoExterno('material-busca', baseFactual.blocoRefinado);
        }
        if (consultaFinanceira) {
          contextoExtra += '\n\n' + envolverDadoExterno('dado-financeiro', financeiro.montarEvidencia(consultaFinanceira));
          dados.comBase = true; dados.semBase = false;
        }

        let perguntaDisputa = '';
        const candidato = fatos && !(classificacaoFinanceira && classificacaoFinanceira.financeiro)
          ? extrairCandidatoFato(dados) : null;
        if (candidato) {
          const evidencia = montarEvidencia(candidato.texto, dados.texto, baseFactual);
          const resultadoFato = memoriaSegura('fatos-salvar', () => fatos.salvarFato(dados.chatId, candidato.texto, {
            quemFalou: dados.nomeRemetente || 'participante',
            // Brecha 11: dona verificada nao precisa evidencia;
            // terceiro so salva com evidencia forte (fatos.js decide).
            ehDona: candidato.ehDona === true,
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
        } else if (!temBase && !consultaFinanceira && contratoAtual.recomendacao) {
          // Recomendacao/ranking sem base: pergunta comum respondível
          // nunca vira recusa seca de fonte. Conversa leve por
          // criterios, sem inventar ranking nem nome de lugar como
          // fato; pergunta o estilo/regiao pra indicar direito.
          dados.semBase = true; dados.comBase = false;
          contextoInvariantes = { semBase: false, contradicoes: [], linksPermitidos: [], pista: 'leve' };
          textoResposta = await gerarComCompletude(
            dados.texto + contextoExtra +
            '\n[Recomendacao sem base]: a busca nao confirmou um ranking agora, entao NAO cite nome de lugar/produto/pessoa como se fosse o melhor e nao invente lista. ' +
            (contratoAtual.continuacao
              ? 'A pessoa ja respondeu o estilo/preferencia dela acima: NAO pergunte de novo. Diga em uma frase que nao confirmou o ranking nas fontes e ajude pelos criterios com essa preferencia. Curto e direto.'
              : 'Diga em uma frase que nao confirmou o ranking nas fontes, ajude pelos criterios que importam pra escolher e pergunte o estilo/regiao que a pessoa prefere. Curto e direto.') +
            instrucaoLinguagem,
            dados, contratoAtual);
        } else if (!temBase && !consultaFinanceira) {
          // Factual sem base (ou estourou ~8s buscando): recusa honesta
          // em vez de completar de cabeca.
          if (Date.now() - inicioResposta > 8000) console.log('[pistas] factual sem base apos 8s, recusa honesta');
          textoResposta = RECUSA_FONTE;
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
  ctx.textoResposta = textoResposta; ctx.contextoInvariantes = contextoInvariantes; ctx.dados = dados;
  return false;
}
async function finalizarResposta(ctx) {
  let { sock, dados, msgOriginal, chave, pendente, contratoAtual, contextoLinguagem, contextoInvariantes, textoResposta, concluirAmpulheta } = ctx;
    // Validador deterministico contra o quadro: entidade de fundo ou
    // campo tipado trocado nao sai; cai no fato deterministico da
    // base da obra ou na recusa honesta. Log so metadados seguros.
    // Resposta deterministica validada pula a revisao LLM; resposta
    // revisada pelo LLM e validada de novo depois da revisao.
    let deterministicaValidada = false;
    const fatoDeterministico = contextoInvariantes && contextoInvariantes.baseObra
      ? obraMod.respostaFatoObra(dados.texto, contextoInvariantes.baseObra, dados.quadro)
      : null;
    const validarQuadroAtual = (texto) => dados.quadro
      ? intencao.validarSaidaQuadro(texto, dados.quadro, {
          evidencia: contextoInvariantes && contextoInvariantes.evidencia
        })
      : { veredito: 'ok', motivos: [] };
    if (textoResposta && dados.quadro) {
      const validacaoQuadro = validarQuadroAtual(textoResposta);
      if (validacaoQuadro.veredito === 'invalida') {
        textoResposta = fatoDeterministico || RECUSA_FONTE;
        if (!fatoDeterministico) { dados.semBase = true; dados.comBase = false; }
      }
      deterministicaValidada = Boolean(fatoDeterministico &&
        textoResposta === fatoDeterministico &&
        validarQuadroAtual(textoResposta).veredito === 'ok');
    }
    // Revisao enxuta antes do pipeline: so factual com fonte e
    // conceito que afirma fato novo (core/revisao.js decide). Falha
    // da revisao mantem a original; recusa pronta nao revisa.
    if (textoResposta && textoResposta !== RECUSA_FONTE &&
        !deterministicaValidada && !contratoAtual.respostaPronta) {
      const revisao = await revisarResposta({
        tipo: (contextoInvariantes && contextoInvariantes.pista === 'factual' &&
          contextoInvariantes.base) ? 'factual' : contratoAtual.tipo,
        pergunta: dados.texto,
        resposta: textoResposta,
        base: (contextoInvariantes && contextoInvariantes.base) || '',
        llm, recusaFonte: RECUSA_FONTE
      });
      textoResposta = revisao.texto;
      if (revisao.veredito === 'recusou') {
        dados.semBase = true; dados.comBase = false;
      }
      // Validador tambem depois da revisao LLM: revisao nao pode
      // reintroduzir entidade de fundo/campo tipado trocado.
      if (textoResposta && dados.quadro) {
        const validacaoPosRevisao = validarQuadroAtual(textoResposta);
        if (validacaoPosRevisao.veredito === 'invalida') {
          textoResposta = fatoDeterministico || RECUSA_FONTE;
          if (!fatoDeterministico) { dados.semBase = true; dados.comBase = false; }
        }
      }
    }
    // Log final unico da decisao: fonte/campo/veredito ja conhecidos,
    // sem duplicar pre/post revisao.
    if (dados.quadro) {
      const validacaoFinal = textoResposta ? validarQuadroAtual(textoResposta)
        : { veredito: 'sem-resposta' };
      console.log(intencao.formatarLogDecisao(dados.quadro, {
        fonte: (contextoInvariantes && contextoInvariantes.baseObra && contextoInvariantes.baseObra.fonte) ||
          (contextoInvariantes && contextoInvariantes.fonte) || '-',
        campo: dados.quadro.atributoPedido || '-',
        veredito: validacaoFinal.veredito
      }));
    }
    // Pipeline unico de saida do contrato, nesta ordem e so nesta:
    // normalizar cercas -> porta factual -> invariantes -> posAjuste
    // linguagens/emoji UMA vez. Codigo/LaTeX protegido em todas.
    if (travas && travas.limparFinal) {
      textoResposta = travas.limparFinal(textoResposta);
    }
    // Placeholder de imagem fingida ("[imagem gerada: ...]") nunca
    // sai: vira aviso honesto de que foto nenhuma foi gerada ali.
    textoResposta = removerImagemFingida(textoResposta);
    // Sugestao de DALL-E/Stable/Midjourney/Canva e falso "nao
    // consigo editar" nunca saem: ele mesmo gera a imagem aqui.
    textoResposta = removerSugestaoFerramentaExterna(textoResposta) ||
      'Eu mesmo gero imagem aqui: manda a foto com "refaz com..." ou pede "desenha...". 🙄';
    // Passo a passo de conta para no resultado (trava do contrato).
    if (contratoMod.apararPassoAPasso) {
      textoResposta = contratoMod.apararPassoAPasso(textoResposta, contratoAtual);
    }
    // Formula complicada (integral, Bhaskara, matriz, limite...):
    // WhatsApp nao renderiza LaTeX, entao ela sai desenhada em imagem
    // e o texto fica so com a explicacao. Calculadora deterministica
    // entra pela formula do calculo conferido. Se renderizar falhar,
    // nada muda: o texto legivel atual sai como sempre (sem LaTeX cru).
    let imagensFormula = [];
    if (!dados.responderEmAudio) {
      try {
        const extraido = formulaImagem.extrairFormulasComplexas(textoResposta);
        // Conta conferida SEMPRE desenha, inclusive passo a passo
        // explicado pelo modelo: a imagem deterministica acompanha
        // independente do texto dele trazer $$...$$ ou nao (print:
        // derivada passo a passo saiu so texto, sem imagem).
        const doCalculo = contratoAtual.conta
          ? formulaImagem.formulaDoCalculo(contratoAtual.conta) : '';
        const vistas = new Set();
        let formulas = [doCalculo, ...extraido.formulas].filter((f) => {
          if (!f) return false;
          const chaveFormula = f.replace(/\s+/g, '');
          if (vistas.has(chaveFormula)) return false;
          vistas.add(chaveFormula);
          return true;
        }).slice(0, formulaImagem.MAX_FORMULAS);
        if (formulas.length) {
          // Uma foto so por resposta (pedido da Lu): complicadas
          // empilhadas em linhas no canvas quadrado, deterministica
          // incluida como linha; nunca album de imagens.
          const junta = formulaImagem.juntarFormulas(formulas);
          const renderizada = formulaImagem.renderizarFormulas(formulas);
          imagensFormula = renderizada ? [renderizada] : [];
          // So tira a formula do texto se a foto saiu; senao o
          // pipeline converte o LaTeX pra legivel como sempre.
          if (extraido.formulas.length && imagensFormula.length &&
              extraido.texto) {
            textoResposta = extraido.texto;
          }
          if (imagensFormula.length && junta) {
            formulaImagem.registrarUltimaFormula(dados.chatId, junta);
          }
        }
      } catch (e) {
        console.log('[formula] render falhou:', (e && e.message) || e);
        imagensFormula = [];
      }
      if (contratoAtual.conta && !imagensFormula.length &&
          formulaImagem.formulaDoCalculo(contratoAtual.conta)) {
        console.log('[formula] conta conferida sem imagem: ' +
          (formulaImagem.ultimoErroRender() || 'render vazio'));
      }
    }
    // Mensagem pronta (recusa de fonte inclusa) sai intacta: pos-ajuste
    // de emoji nao troca o 🙄 dela por emoji de categoria (🔎 busca).
    const prontaIntacta = textoResposta === identidade.respostaIdentidade() ||
      textoResposta === RECUSA_FONTE ||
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
      prontaFinal: (texto) => texto === identidade.respostaIdentidade() || texto === RECUSA_FONTE,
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
      textoResposta === identidade.respostaIdentidade() ||
      textoResposta === RECUSA_FONTE;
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

    // "Manda em audio: <pergunta>": resposta curta sai falada; voz
    // fora do ar cai em texto honesto dentro do proprio falar.
    if (dados.responderEmAudio && falarTextoCurto && textoResposta.length <= 4500) {
      // Link precisa ser lido/clicado: conteudo em texto e o
      // audio acompanha. Sem link, so a resposta falada.
      if (/https?:\/\//.test(textoResposta)) {
        await responder(sock, dados, textoResposta, msgOriginal);
      }
      await falarTextoCurto(sock, dados, textoResposta, msgOriginal);
      if (pendente) apagarPendente(pendentes, chave);
      await concluirAmpulheta();
      return false;
    }
    const resultado = await responder(sock, dados, textoResposta, msgOriginal); // Envia resposta ao WhatsApp
    // Imagem da formula acompanha o texto (explicacao primeiro).
    // Falha aqui nao derruba a resposta: o texto ja foi.
    for (const imagem of imagensFormula) {
      try {
        await require('../../whatsapp/responder').enviarMidia(sock, dados.chatId,
          { image: imagem.png, mimetype: 'image/png' },
          msgOriginal ? { quoted: msgOriginal } : undefined);
        console.log('[formula] imagem enviada');
      } catch (e) {
        // Citada pode ser o problema: tenta uma vez sem citar antes
        // de desistir da imagem.
        console.log('[formula] envio citando falhou, tentando sem citar:',
          (e && e.message) || e);
        try {
          await require('../../whatsapp/responder').enviarMidia(sock, dados.chatId,
            { image: imagem.png, mimetype: 'image/png' });
          console.log('[formula] imagem enviada (sem citar)');
        } catch (e2) {
          console.log('[formula] envio da imagem falhou:', (e2 && e2.message) || e2);
        }
      }
    }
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
  return false;
}
}

module.exports = { criarFluxoConversa };
