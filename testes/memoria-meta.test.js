// testes/memoria-meta.test.js
// E2E do tipo memoria/meta-conversa: pergunta sobre a conversa de
// ontem usa a memoria interna (sem busca web, sem recusa de fonte);
// sem troca guardada, honestidade com a retencao real; citada dele
// com comentario curto e papo leve.
const test = require('node:test');
const assert = require('node:assert');

test('e2e memoria/meta: sem busca, sem recusa de fonte, retencao honesta', async () => {
  function stub(caminho, exports) {
    const resolvido = require.resolve(caminho);
    require.cache[resolvido] = { id: resolvido, filename: resolvido, loaded: true, exports };
  }
  let chamadasBusca = 0;
  const prompts = [];
  let trocas = [];
  let janela = [];
  stub('../core/llm', {
    responder: async () => 'Resposta normal.',
    responderMeta: async (prompt) => {
      prompts.push(prompt);
      if (/conversa de ontem|lembrar/.test(prompt)) {
        return { texto: 'Lembro sim: a gente falou do Happy! e da sinopse dele.', finishReason: 'stop' };
      }
      return { texto: 'Pois é, direto ao ponto dessa vez.', finishReason: 'stop' };
    }
  });
  (function (s) { stub('../servicos/busca-midia', s); stub('../assuntos/busca-factual', s); })({
    extrairLink: () => '',
    buscarFatos: async () => { chamadasBusca++; return { trechos: [] }; }
  });
  stub('../memoria/curta', {
    buscarJanela: () => janela,
    buscar: () => trocas,
    adicionarTroca: () => ({ ok: true }),
    limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
  });
  stub('../memoria/fatos', {
    buscarDisputaAtiva: () => null, buscarFatos: () => [],
    salvarFato: () => ({ ok: false }),
    limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
  });
  stub('../memoria/temas', {
    buscarResumo: () => '', buscarTemas: () => ({}),
    registrarFatoAprovado: () => ({ ok: true }),
    sincronizarComFatos: () => ({ ok: true }),
    limparGrupo: () => ({ ok: true }), limparTudo: () => ({ ok: true })
  });
  delete require.cache[require.resolve('../core/orquestrador')];
  const { orquestrar } = require('../core/orquestrador');
  const { lerMensagem, definirInicio } = require('../whatsapp/leitor');
  definirInicio(Date.now() - 60000);
  let seq = 0;
  async function enviar(texto, extras = {}) {
    const enviadas = [];
    const sock = {
      user: { id: '5511999990099@s.whatsapp.net', lid: '999999999999999@lid' },
      signalRepository: { lidMapping: { getPNForLID: async () => null } },
      groupMetadata: async () => ({ participants: [] }),
      sendPresenceUpdate: async () => {},
      sendMessage: async (destino, conteudo) => { enviadas.push(conteudo.text || ''); return {}; }
    };
    const msg = {
      key: {
        remoteJid: extras.grupo ? 'grupo-memoria@g.us' : '5511999990011@s.whatsapp.net',
        id: 'm' + (++seq),
        participant: '666666666666666@lid',
        participantAlt: '5511999990011@s.whatsapp.net'
      },
      pushName: 'Quem Chamou',
      messageTimestamp: Math.floor(Date.now() / 1000),
      message: extras.citado
        ? { extendedTextMessage: { text: texto, contextInfo: { quotedMessage: { conversation: extras.citado }, participant: '999999999999999@lid', stanzaId: 'cit1' } } }
        : { conversation: texto }
    };
    const dados = lerMensagem(sock, msg, { paraJanela: true });
    if (dados && !dados.soReagir) await orquestrar(sock, dados, msg);
    return enviadas.filter(Boolean);
  }

  // Sem troca guardada: honestidade especifica, zero busca, sem LLM.
  const promptsAntes = prompts.length;
  const eVazia = await enviar('Jarves, consegue lembrar da conversa de ontem?');
  assert.strictEqual(eVazia.length, 1, eVazia.join(' | '));
  assert.match(eVazia[0], /Não tenho essa conversa guardada/);
  assert.match(eVazia[0], /últimas 24h \(até 10 trocas\)/);
  assert.doesNotMatch(eVazia[0], /confirmei isso na fonte/);
  assert.strictEqual(chamadasBusca, 0);
  assert.strictEqual(prompts.length, promptsAntes, 'vazia nao chama modelo');

  // Com troca guardada: responde da memoria interna, prompt com ela.
  trocas = [{ quem: 'bot', texto: 'MARCA_TROCA sinopse do Happy!' }];
  janela = [{ remetente: 'x', nome: 'Alguém', texto: 'MARCA_JANELA conversa' }];
  const eLembra = await enviar('Jarves, consegue lembrar da conversa de ontem?');
  assert.ok(eLembra.some((t) => /Lembro sim/.test(t)), eLembra.join(' | '));
  assert.doesNotMatch(eLembra.join(' '), /confirmei isso na fonte/);
  assert.strictEqual(chamadasBusca, 0, 'memoria nao pesquisa na web');
  assert.match(prompts.join('\n'), /MARCA_TROCA/, 'memoria interna entra no prompt');
  assert.match(prompts.join('\n'), /\[Memoria\]/);

  // Citada dele + comentario curto: leve/meta, sem busca nem recusa.
  const eMeta = await enviar('Olha respondeu sem textao',
    { grupo: true, citado: 'Não confirmei isso na fonte agora, então não vou inventar. 🙄' });
  assert.ok(eMeta.length >= 1, 'meta responde');
  assert.doesNotMatch(eMeta.join(' '), /Não confirmei isso na fonte agora, então não vou inventar\./);
  assert.strictEqual(chamadasBusca, 0);
});
