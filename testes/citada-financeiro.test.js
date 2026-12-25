// Regressao: pergunta curta citando resposta dele resolve pela citada
// integral (autor + conteudo), sem pedir titulo/assunto de novo. Moeda/
// cambio roteia pro financeiro com fonte/data e emoji nas pontas.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DONA_NUMERO = '5511999990002';
process.env.DONA_NOME = 'Luares';
process.env.JARVES_MEMORIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-citada-'));
process.env.GROQ_API_KEY = 'groq-teste';

const { lerMensagem, definirInicio } = require('../whatsapp/leitor');
const { classificarFinanceiro, criarFinanceiro } = require('../assuntos/financeiro');
const { montarConteudoUsuario } = require('../core/llm');
const orq = require('../core/orquestrador');

definirInicio(Date.now() - 60000);
const BOT = '5511999990099@s.whatsapp.net';
const PESSOA = '5511999990001@s.whatsapp.net';
const CITADA = 'O real perdeu forca frente ao dolar nas ultimas semanas, com o cambio pressionado.';
const sock = {
  user: { id: BOT, lid: '999999999999999@lid' },
  signalRepository: { lidMapping: { getPNForLID: async () => null } }
};

function msgCitada(chatId, participant) {
  return {
    key: { remoteJid: chatId, id: 'c1', participant, participantAlt: participant },
    pushName: 'Pessoa',
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: {
      extendedTextMessage: {
        text: 'Quais são as datas dessas pesquisas?',
        contextInfo: {
          mentionedJid: [],
          participant: BOT,
          stanzaId: 'bot1',
          quotedMessage: { conversation: CITADA }
        }
      }
    }
  };
}

test('citada integral + autor preservados no PV e no grupo', () => {
  const pv = lerMensagem(sock, msgCitada(PESSOA, undefined), { paraJanela: true });
  assert.strictEqual(pv.textoCitado, CITADA);
  assert.strictEqual(pv.nomeAutorCitado, 'Jarves');
  assert.strictEqual(pv.foiChamado, true);

  const grupo = lerMensagem(sock, msgCitada('grupo@g.us', PESSOA), { paraJanela: true });
  assert.strictEqual(grupo.textoCitado, CITADA);
  assert.strictEqual(grupo.nomeAutorCitado, 'Jarves');
  assert.strictEqual(grupo.respondeuBot, true);
  assert.strictEqual(grupo.foiChamado, true);
  assert.strictEqual(grupo.encaminhada, false);
});

test('contexto e LLM recebem citada integral com ordem de nao pedir repeticao', () => {
  const dados = lerMensagem(sock, msgCitada('grupo@g.us', PESSOA), { paraJanela: true });
  const { contexto } = orq.montarContextoMemoria(dados);
  assert.ok(contexto.includes('Mensagem citada integral (autor: Jarves)'), contexto);
  assert.ok(contexto.includes(CITADA), contexto);
  assert.match(contexto, /nunca peca pra repetir titulo/);
  const conteudo = montarConteudoUsuario(dados.texto, dados.textoCitado);
  assert.ok(conteudo.includes(CITADA), conteudo);
  assert.match(conteudo, /nunca peca pra repetir titulo ou assunto/);
  assert.strictEqual(orq.ehPerguntaDatasFontes(dados), true);
});

test('real/dolar roteia pro financeiro; datas/fontes saem da citada', async () => {
  for (const frase of [
    'como tá o real frente ao dólar?',
    'o real perdeu valor frente ao dólar?',
    'pesquisa sobre real e dólar, como anda o câmbio?'
  ]) {
    const classe = classificarFinanceiro(frase);
    assert.strictEqual(classe.financeiro, true, frase + ' -> ' + classe.motivo);
    assert.ok(classe.ativos.some((a) => a.tipo === 'cambio' && a.par === 'USD-BRL'), frase);
  }
  // Figurativo continua fora.
  assert.strictEqual(classificarFinanceiro('sonhei com dólar a noite toda').financeiro, false);

  const { datas, fontes } = orq.extrairDatasFontesDaCitada(
    'dólar: compra R$ 5,10. Fonte AwesomeAPI, dado de hoje às 14h32 (24/12/2026 às 14h32).'
  );
  assert.ok(fontes.includes('AwesomeAPI'), fontes.join(','));
  assert.ok(datas.some((d) => d.includes('24/12/2026')), datas.join(';'));

  const fin = criarFinanceiro({
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ USDBRL: {
        bid: '5.10', ask: '5.11', pctChange: '0.50',
        timestamp: String(Math.floor(Date.now() / 1000)),
        create_date: '2026-12-24 14:32:00'
      } })
    })
  });
  const texto = fin.formatarResposta(await fin.consultar(fin.classificar('dólar tá quanto?')));
  assert.ok(texto.startsWith('💰 '), texto);
  assert.ok(texto.endsWith(' 📈'), texto);
  assert.match(texto, /AwesomeAPI|fonte/i);
});

test('trava encaminhada/chamado nao barra citada dele com pergunta', () => {
  // Mensagem atual com etiqueta de encaminhada, citando fala dele e
  // perguntando as datas: excecao chama, citada volta integral.
  const m = msgCitada('grupo@g.us', PESSOA);
  m.message.extendedTextMessage.contextInfo.isForwarded = true;
  m.message.extendedTextMessage.contextInfo.forwardingScore = 1;
  const dados = lerMensagem(sock, m, { paraJanela: true });
  assert.strictEqual(dados.encaminhada, true);
  assert.strictEqual(dados.foiChamado, true);
  assert.strictEqual(dados.textoCitado, CITADA);
  assert.strictEqual(orq.ehPerguntaDatasFontes(dados), true);
});

test('citada de terceiro e foto citada voltam ao contexto quando chama ele', () => {
  const terceiro = '5511999990003@s.whatsapp.net';
  const m = {
    key: { remoteJid: 'grupo@g.us', id: 'c2', participant: PESSOA, participantAlt: PESSOA },
    pushName: 'Pessoa', messageTimestamp: Math.floor(Date.now() / 1000),
    message: { extendedTextMessage: {
      text: 'Jarves, quais são as datas dessas pesquisas?',
      contextInfo: {
        mentionedJid: [], participant: terceiro, stanzaId: 't1',
        quotedMessage: { conversation: CITADA }
      }
    } }
  };
  const dados = lerMensagem(sock, m, { paraJanela: true });
  assert.strictEqual(dados.foiChamado, true);
  assert.strictEqual(dados.textoCitado, CITADA);
  assert.ok(orq.montarContextoMemoria(dados).contexto.includes(CITADA));

  const foto = {
    key: { remoteJid: 'grupo@g.us', id: 'c3', participant: PESSOA, participantAlt: PESSOA },
    pushName: 'Pessoa', messageTimestamp: Math.floor(Date.now() / 1000),
    message: { extendedTextMessage: {
      text: 'Jarves, sinopse dessa serie',
      contextInfo: {
        mentionedJid: [], participant: terceiro, stanzaId: 'f1',
        quotedMessage: { imageMessage: { caption: 'Poster HAPPY! da serie', mimetype: 'image/jpeg' } }
      }
    } }
  };
  const dadosFoto = lerMensagem(sock, foto, { paraJanela: true });
  assert.strictEqual(dadosFoto.foiChamado, true);
  assert.strictEqual(dadosFoto.temFotoCitada, true);
  assert.strictEqual(dadosFoto.textoCitado, 'Poster HAPPY! da serie');
});
