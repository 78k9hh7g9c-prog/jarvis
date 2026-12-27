// Testes da raiz: grupo sem chamar ele e silencio total, so janela
// das 10. Porta unica antes de qualquer fluxo: vocativo jarv*, @ real
// ao bot ou citar fala dele com pedido/pergunta/continuacao.
// Encaminhada ou nao, midia com legenda curta ("Aqui."), conversa
// quente e pendente aberto nao chamam. Terceira pessoa clara com o
// nome so reage 🙂; so o nome/@ reage 🫶; PV normal. Ficticios.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DONA_NUMERO = '5511999990002'; // ficticio
process.env.DONA_NOME = 'Luares';
process.env.JARVES_MEMORIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-raiz-'));

const { classificarChamada } = require('../whatsapp/chamada');
const { lerMensagem, definirInicio } = require('../whatsapp/leitor');
definirInicio(Date.now() - 60000);

const GRUPO = 'grupo@g.us';
const PV = '5511999990001@s.whatsapp.net';
const BOT = '5511999990099@s.whatsapp.net';
const PESSOA = '5511999990001@s.whatsapp.net';
const OUTRO = '5511999990003@s.whatsapp.net';

function sockFalso() {
  return { user: { id: BOT, lid: '999999999999999@lid' } };
}

let seq = 0;
function msg(conteudo, extras = {}) {
  seq++;
  return {
    key: {
      remoteJid: extras.pv ? PV : GRUPO,
      id: 'raiz-' + seq,
      participant: extras.pv ? undefined : PESSOA
    },
    pushName: 'Pessoa Ficticia',
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: conteudo
  };
}

function ler(conteudo, extras = {}) {
  return lerMensagem(sockFalso(), msg(conteudo, extras), { paraJanela: true });
}

test('midia "Aqui." sem chamar cala: normal, encaminhada e citando ele', () => {
  const casos = [
    { videoMessage: { caption: 'Aqui.', contextInfo: { mentionedJid: [] } } },
    { videoMessage: { caption: 'Aqui.', contextInfo: { isForwarded: true, forwardingScore: 1, mentionedJid: [] } } },
    { imageMessage: { caption: 'Aqui.', contextInfo: { mentionedJid: [] } } },
    {
      videoMessage: {
        caption: 'Aqui.',
        contextInfo: {
          mentionedJid: [], participant: BOT, stanzaId: 'citada-1',
          quotedMessage: { conversation: 'resposta anterior do bot' }
        }
      }
    },
    { imageMessage: { caption: 'sinopse desse filme', contextInfo: { mentionedJid: [] } } },
    { extendedTextMessage: { text: 'gente, olha isso aqui', contextInfo: { mentionedJid: [] } } },
    { extendedTextMessage: { text: 'sim', contextInfo: { mentionedJid: [] } } },
    { audioMessage: { seconds: 120, ptt: false, contextInfo: { mentionedJid: [] } } },
    { documentMessage: { caption: 'arquivo pra voces', contextInfo: { mentionedJid: [] } } },
    { stickerMessage: { contextInfo: { mentionedJid: [] } } }
  ];
  for (const conteudo of casos) {
    const dados = ler(conteudo);
    assert.ok(dados, 'volta so para a janela das 10');
    assert.strictEqual(dados.foiChamado, false, JSON.stringify(Object.keys(conteudo)));
    assert.strictEqual(dados.soReagir, false, JSON.stringify(Object.keys(conteudo)));
  }
});

test('citada de terceiro sem chamar ele e so contexto da janela', () => {
  const dados = ler({
    extendedTextMessage: {
      text: 'concordo com isso',
      contextInfo: {
        mentionedJid: [], participant: OUTRO, stanzaId: 'citada-2',
        quotedMessage: { conversation: 'o Jarvis fez aquilo ontem' }
      }
    }
  });
  assert.strictEqual(dados.foiChamado, false);
  // Nome dele so no citado, conversa com o autor citado: silencio
  // total, nem reacao — so janela das 10 (decisao de 2026-12-25).
  assert.strictEqual(dados.soReagir, false);
  assert.ok(!dados.reagirCom);
});

test('chamado de verdade entra: vocativo, @ real e citada dele com pedido', () => {
  const vocativo = ler({ imageMessage: { caption: 'Jarves, sinopse desse filme', contextInfo: { mentionedJid: [] } } });
  assert.strictEqual(vocativo.foiChamado, true);

  const mencao = ler({ imageMessage: { caption: 'sinopse desse filme', contextInfo: { mentionedJid: [BOT] } } });
  assert.strictEqual(mencao.foiChamado, true);

  const citadaPedido = ler({
    extendedTextMessage: {
      text: 'quais sao as datas dessas pesquisas?',
      contextInfo: {
        mentionedJid: [], participant: BOT, stanzaId: 'citada-3',
        quotedMessage: { conversation: 'o real esta cotado...' }
      }
    }
  });
  assert.strictEqual(citadaPedido.foiChamado, true);

  const falaMais = ler({
    extendedTextMessage: {
      text: 'fala mais',
      contextInfo: {
        mentionedJid: [], participant: BOT, stanzaId: 'citada-4',
        quotedMessage: { conversation: 'sinopse anterior' }
      }
    }
  });
  assert.strictEqual(falaMais.foiChamado, true);
});

test('excecoes decididas: terceira pessoa 🙂, so nome 🫶, nao e pra vc cala', () => {
  const terceira = ler({ extendedTextMessage: { text: 'o Jarvis mentiu ontem', contextInfo: { mentionedJid: [] } } });
  assert.strictEqual(terceira.foiChamado, false);
  assert.strictEqual(terceira.soReagir, true);
  assert.strictEqual(terceira.reagirCom, '🙂');

  const soNome = ler({ extendedTextMessage: { text: 'Jarves', contextInfo: { mentionedJid: [] } } });
  assert.strictEqual(soNome.foiChamado, false);
  assert.strictEqual(soNome.soReagir, true);
  assert.strictEqual(soNome.reagirCom, '🫶');

  const naoEPraEle = ler({ extendedTextMessage: { text: 'Jarves, a msg nao e pra vc', contextInfo: { mentionedJid: [] } } });
  assert.strictEqual(naoEPraEle.foiChamado, false);
  assert.strictEqual(naoEPraEle.soReagir, false);
});

test('classificacao: sem vocativo/@/citada dele com pedido, nao chamou', () => {
  for (const entrada of [
    { texto: 'Aqui.' },
    { texto: 'Jarvis ontem foi engracado' },
    { texto: 'alguem viu o jogo?' },
    { texto: 'sim' },
    { texto: 'Aqui.', respondeuBot: true },
    { texto: 'entendi', respondeuBot: true }
  ]) {
    const r = classificarChamada({ ...entrada, ehGrupo: true });
    assert.strictEqual(r.chamado, false, entrada.texto);
    assert.strictEqual(r.reagir, false, entrada.texto);
  }
  assert.strictEqual(classificarChamada({ texto: 'Jarves, oi', ehGrupo: true }).reagirCom, '🥰'); // saudacao leve: so reage (Lu 2026-12-27)
  assert.strictEqual(classificarChamada({ texto: 'oi', ehGrupo: true, mencaoReal: true }).reagirCom, '🥰');
  assert.strictEqual(classificarChamada({ texto: 'fala mais', ehGrupo: true, respondeuBot: true }).chamado, true);
});

test('PV normal e orquestrador nao ressuscita grupo sem chamada', async () => {
  const pv = ler({ videoMessage: { caption: 'Aqui.', contextInfo: { mentionedJid: [] } } }, { pv: true });
  assert.strictEqual(pv.foiChamado, true);

  const { orquestrar } = require('../core/orquestrador');
  const enviadas = [];
  const sock = {
    user: { id: BOT, lid: '999999999999999@lid' },
    sendMessage: async (destino, conteudo) => { enviadas.push({ destino, conteudo }); return {}; }
  };
  // "sim" de pendente/oferta sem chamar ele: nem o orquestrador fala.
  await orquestrar(sock, {
    chatId: GRUPO, messageId: 'raiz-orq-1', remetente: PESSOA, participant: PESSOA,
    nomeRemetente: 'Pessoa Ficticia', texto: 'sim', textoCitado: '',
    ehGrupo: true, foiChamado: false, soReagir: false, nivelChamada: 'sem-chamada',
    temFoto: false, temAudio: false, temDocumento: false, temFigurinha: false,
    timestamp: Date.now()
  }, null);
  assert.strictEqual(enviadas.length, 0);
});
