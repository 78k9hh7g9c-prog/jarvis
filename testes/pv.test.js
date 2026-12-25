// Testes continuar no PV de verdade + emoji 😅😊 nas prontas de PV.
// Numeros todos ficticios. node --test core/pv.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DONA_NUMERO = '5511999990002'; // ficticio
process.env.DONA_NOME = 'Luares';
process.env.JARVES_MEMORIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-pv-'));

const pvMod = require('../core/conversa/pv');

test('pedido direto, aceite, recusa e oferta do LLM', () => {
  for (const frase of ['Jarves, manda no PV', 'Jarves, manda no meu PV', 'continua no privado', 'me chama no PV', 'me chama no meu privado', 'segue no pv']) {
    assert.strictEqual(pvMod.pedidoDiretoPV(frase), true, frase);
  }
  assert.strictEqual(pvMod.pedidoDiretoPV('fala do pv da loja'), false);
  for (const frase of ['sim', 'pode', 'manda', 'pode mandar', 'Jarves, sim']) {
    assert.strictEqual(pvMod.aceitePV(frase), true, frase);
  }
  assert.strictEqual(pvMod.aceitePV('sim, mas depois eu vejo isso com calma'), false);
  for (const frase of ['não', 'não precisa', 'deixa quieto', 'continua aqui']) {
    assert.strictEqual(pvMod.recusaPV(frase), true, frase);
  }
  assert.strictEqual(pvMod.continuaAqui('continua aqui mesmo'), true);
  assert.strictEqual(pvMod.ofertaPVnoTexto('Posso continuar essa conversa no PV?'), true);
  assert.strictEqual(pvMod.ofertaPVnoTexto('Quer que eu mande o resto no seu PV?'), true);
  assert.strictEqual(pvMod.ofertaPVnoTexto('O PV da loja fica no centro.'), false);
});

test('emoji de PV so no PV; mensagem no grupo leva 🙄', () => {
  assert.ok(pvMod.MENSAGENS.jaNoPV.endsWith('😅😊'));
  for (const chave of ['confirmacaoGrupo', 'falhaGrupo', 'recusaAck', 'ofertaLonga', 'querContinuar']) {
    assert.ok(pvMod.MENSAGENS[chave].endsWith('🙄'), chave);
    assert.ok(!pvMod.MENSAGENS[chave].includes('😅😊'), chave);
  }
  assert.match(pvMod.MENSAGENS.falhaGrupo, /Me chama lá no PV/);
});

// --- Ponta a ponta: leitor -> orquestrador -> responder, sock falso ---
test('ponta a ponta: oferta, aceite, recusa, direto, falha e terceiro', async () => {
  function stub(caminho, exports) {
    const resolvido = require.resolve(caminho);
    require.cache[resolvido] = { id: resolvido, filename: resolvido, loaded: true, exports };
  }
  stub('../core/llm', {
    responder: async (prompt) => {
      if (prompt.includes('explica tudo')) {
        return 'Comeco da explicacao. ' + 'detalhe '.repeat(160) +
          'RESTO-DO-ASSUNTO aqui no final.';
      }
      if (prompt.includes('assunto delicado')) {
        return 'Isso e delicado. Posso continuar essa conversa no PV?';
      }
      return 'Resposta normal.';
    }
  });
  (function (s) { stub('../servicos/busca-midia', s); stub('../assuntos/busca-factual', s); })({
    extrairLink: () => '',
    buscarFatos: async () => ({ trechos: [{ titulo: 'Assunto', trecho: 'Comeco da explicacao. detalhe RESTO-DO-ASSUNTO aqui no final.', link: 'https://exemplo.test/a' }] })
  });
  stub('../memoria/curta', {
    buscarJanela: () => [],
    buscar: () => [],
    adicionarTroca: () => ({ ok: true }),
    limparGrupo: () => ({ ok: true }),
    limparTudo: () => ({ ok: true })
  });
  stub('../memoria/fatos', {
    buscarDisputaAtiva: () => null,
    buscarFatos: () => [],
    salvarFato: () => ({ ok: false }),
    limparGrupo: () => ({ ok: true }),
    limparTudo: () => ({ ok: true })
  });
  stub('../memoria/temas', {
    buscarResumo: () => '',
    buscarTemas: () => ({}),
    registrarFatoAprovado: () => ({ ok: true }),
    sincronizarComFatos: () => ({ ok: true }),
    limparGrupo: () => ({ ok: true }),
    limparTudo: () => ({ ok: true })
  });
  delete require.cache[require.resolve('../core/orquestrador')];
  const { orquestrar, temOfertaPVPara } = require('../core/orquestrador');
  const { lerMensagem, definirInicio } = require('../whatsapp/leitor');
  definirInicio(Date.now() - 60000);

  const LID_MARCELO = '111111111111111@lid';
  const PN_MARCELO = '5511999990001@s.whatsapp.net';
  const PN_OUTRO = '5511999990003@s.whatsapp.net';
  const GRUPO = 'grupo@g.us';

  function sockFalso(enviadas, opcoes = {}) {
    return {
      user: { id: '5511999990099@s.whatsapp.net', lid: '999999999999999@lid' },
      signalRepository: { lidMapping: { getPNForLID: async () => null } },
      groupMetadata: async () => ({ participants: [] }),
      sendMessage: async (destino, conteudo) => {
        if (opcoes.falhaPV && destino !== GRUPO && conteudo.text) {
          throw new Error('PV bloqueado');
        }
        enviadas.push({ destino, conteudo });
        return {};
      }
    };
  }
  function msgGrupo(texto, id, extras = {}) {
    return {
      key: {
        remoteJid: GRUPO,
        id,
        participant: extras.participant || LID_MARCELO,
        participantAlt: extras.participantAlt || PN_MARCELO
      },
      pushName: extras.pushName || 'Marcelo HF',
      messageTimestamp: Math.floor(Date.now() / 1000),
      message: { extendedTextMessage: { text: texto, contextInfo: { mentionedJid: [] } } }
    };
  }
  async function enviar(texto, id, extras = {}) {
    const enviadas = [];
    const sock = sockFalso(enviadas, extras);
    const msg = msgGrupo(texto, id, extras);
    const dados = lerMensagem(sock, msg, { paraJanela: true });
    await orquestrar(sock, dados, msg);
    return { enviadas, dados };
  }
  const textosGrupo = (e) => e.filter((x) => x.destino === GRUPO).map((x) => x.conteudo.text || '');
  const textosPV = (e) => e.filter((x) => x.destino !== GRUPO && x.conteudo.text);

  // 1) Resposta longa em grupo: oferta com deboche e pendente registrado.
  const e1 = await enviar('Jarves, explica tudo isso pra mim', 'p1');
  assert.ok(textosGrupo(e1.enviadas).some((t) => t.includes('mando o resto no seu PV? 🙄')),
    'oferta saiu com deboche');
  const dadosAceite = lerMensagem(sockFalso([]), msgGrupo('sim', 'px'), { paraJanela: true });
  assert.strictEqual(temOfertaPVPara(dadosAceite), true, 'pendente de PV registrado');

  // Outra pessoa aceitando nao rouba o PV de quem foi ofertado.
  const eTerceiro = await enviar('sim', 'p1b', { participant: PN_OUTRO, participantAlt: '', pushName: 'Outra Pessoa' });
  assert.strictEqual(textosPV(eTerceiro.enviadas).length, 0, 'terceiro nao recebeu PV');

  // 2) Aceite curto SEM chamar o bot: silencio, oferta nao ressuscita.
  const eSemChamar = await enviar('sim', 'p2a');
  assert.strictEqual(textosPV(eSemChamar.enviadas).length, 0, 'sim sem chamar nao manda PV');
  assert.strictEqual(textosGrupo(eSemChamar.enviadas).length, 0, 'sim sem chamar nao responde no grupo');
  // Chamando ele, aceite manda PV pro JID de telefone resolvido, com o
  // resto do assunto, e confirmacao curta no grupo.
  const e2 = await enviar('Jarves, sim', 'p2');
  const pv2 = textosPV(e2.enviadas);
  assert.strictEqual(pv2.length, 1);
  assert.strictEqual(pv2[0].destino, PN_MARCELO, 'PV no telefone resolvido, nao no LID');
  assert.match(pv2[0].conteudo.text, /Continuando daqui:/);
  assert.match(pv2[0].conteudo.text, /RESTO-DO-ASSUNTO/);
  assert.doesNotMatch(pv2[0].conteudo.text, /111111111111111/);
  assert.ok(textosGrupo(e2.enviadas).includes('Te chamei no PV. 🙄'));

  // 3) Nova oferta, recusa: nenhum PV, ack com deboche.
  await enviar('Jarves, explica tudo de novo', 'p3');
  const e4 = await enviar('Jarves, não precisa', 'p4');
  assert.strictEqual(textosPV(e4.enviadas).length, 0);
  assert.ok(textosGrupo(e4.enviadas).includes('Beleza, fica aqui então. 🙄'));

  // 4) Pedido direto: chama no PV na hora com o contexto.
  const e5 = await enviar('Jarves, manda no PV', 'p5');
  const pv5 = textosPV(e5.enviadas);
  assert.strictEqual(pv5.length, 1);
  assert.strictEqual(pv5[0].destino, PN_MARCELO);
  assert.match(pv5[0].conteudo.text, /Continuando daqui:/);
  assert.ok(textosGrupo(e5.enviadas).includes('Te chamei no PV. 🙄'));

  // 5) Oferta vinda do LLM: pendente registrado, aceite manda o PV.
  const e6 = await enviar('Jarves, assunto delicado aqui', 'p6');
  assert.ok(textosGrupo(e6.enviadas).some((t) => t.includes('continuar essa conversa no PV?')));
  const e7 = await enviar('Jarves, pode mandar', 'p7');
  assert.strictEqual(textosPV(e7.enviadas).length, 1);
  assert.match(textosPV(e7.enviadas)[0].conteudo.text, /assunto delicado/);

  // 6) Falha no envio do PV: avisa no grupo com deboche.
  const e8 = await enviar('Jarves, chama no PV', 'p8', { falhaPV: true });
  assert.strictEqual(textosPV(e8.enviadas).length, 0);
  assert.ok(textosGrupo(e8.enviadas).some((t) => t.startsWith('Não consegui te chamar no PV. Me chama lá no PV')));
});
