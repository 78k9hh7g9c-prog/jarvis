// testes/mensagens-unicas.test.js
// Duplicacoes item 9: DEBOCHE e mensagens prontas num lugar so
// (core/conversa/mensagens.js), texto visivel identico ao de antes.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const mensagens = require('../core/conversa/mensagens');
const pvMod = require('../core/conversa/pv');
const financeiro = require('../assuntos/financeiro');
const pistas = require('../core/pistas');

const RAIZ = path.join(__dirname, '..');

function arquivosProducao(dir = RAIZ, acc = []) {
  for (const nome of fs.readdirSync(dir)) {
    if (nome === 'node_modules' || nome === '.git' || nome === 'testes') continue;
    const p = path.join(dir, nome);
    if (fs.statSync(p).isDirectory()) arquivosProducao(p, acc);
    else if (nome.endsWith('.js')) acc.push(path.relative(RAIZ, p));
  }
  return acc;
}

test('constantes: texto exato de antes da unificacao', () => {
  assert.strictEqual(mensagens.DEBOCHE, ' 🙄');
  assert.strictEqual(mensagens.EMOJI_PV, ' 😅😊');
  assert.strictEqual(mensagens.EMOJI_MUSICA, ' 🤨');
  assert.strictEqual(mensagens.EMOJI_LETRA, ' ☺️🎶');
  assert.strictEqual(mensagens.FRASE_ESCOPO, 'Recomendação de compra ou venda foge do meu escopo 😆');
  assert.strictEqual(mensagens.RECUSA_FONTE, 'Não confirmei isso na fonte agora, então não vou inventar. 🙄');
  assert.strictEqual(mensagens.QUER_CONTINUAR, 'Quer que eu continue? 🙄');
  assert.strictEqual(mensagens.ERRO_BUSCA_MUSICA, 'A busca de musica falhou agora. Tenta de novo daqui a pouco. 🤨');
  assert.strictEqual(mensagens.ERRO_BUSCA_LETRA, 'A busca de musica falhou agora. Tenta de novo daqui a pouco. ☺️🎶');
  assert.strictEqual(mensagens.ERRO_TRANSCREVER_MUSICA, 'Não consegui transcrever essa música agora. Tenta de novo daqui a pouco. ☺️🎶');
  assert.strictEqual(mensagens.QUER_TRADUZIDA, 'Quer traduzida pra português? ☺️🎶');
  assert.strictEqual(mensagens.MANDA_AUDIO_OUVIR, 'Manda o áudio ou responde marcando ele que eu ouço. 🙄');
  assert.strictEqual(mensagens.ERRO_OUVIR_AUDIO, 'Não consegui ouvir esse áudio agora. Tenta de novo daqui a pouco. 🙄');
  assert.strictEqual(mensagens.PERGUNTA_RESUMO, 'Resumir o que exatamente? Manda o link, cita a mensagem ou cola o texto. 🙄');
  assert.strictEqual(mensagens.AVISO_TRANSCRICAO_LETRA, '(transcrição do áudio, pode ter erro de ouvido) ☺️🎶\n\n');
  assert.strictEqual(mensagens.JA_PORTUGUES_LETRA, 'Essa já tá em português. ☺️🎶\n');
  assert.strictEqual(mensagens.ACHEI_OPCOES_LETRA, 'Achei essas. Qual tu quer? ☺️🎶\n');
});

test('reexports sao a mesma constante (PV e financeiro)', () => {
  assert.strictEqual(pvMod.DEBOCHE, mensagens.DEBOCHE);
  assert.strictEqual(pvMod.EMOJI_PV, mensagens.EMOJI_PV);
  assert.strictEqual(pvMod.MENSAGENS.querContinuar, mensagens.QUER_CONTINUAR);
  assert.strictEqual(pvMod.MENSAGENS.jaNoPV, 'Já estamos no PV. 😅😊');
  assert.strictEqual(financeiro.FRASE_ESCOPO, mensagens.FRASE_ESCOPO);
});

test('generico: grupo deboche, PV emoji de PV', () => {
  assert.ok(pistas.respostaGenerica('oi', { ehGrupo: true }).endsWith(' 🙄'));
  assert.ok(pistas.respostaGenerica('oi', { ehGrupo: false }).endsWith(' 😅😊'));
});

test('estrutura: nenhuma definicao local nem literal duplicado fora da dona', () => {
  const dona = 'core/conversa/mensagens.js';
  const literais = [
    'Não confirmei isso na fonte agora',
    'A busca de musica falhou agora',
    'Recomendação de compra ou venda foge do meu escopo',
    'Quer traduzida pra português?',
    'Resumir o que exatamente?'
  ];
  for (const rel of arquivosProducao()) {
    if (rel === dona || rel === 'core/personalidade.js') continue;
    const src = fs.readFileSync(path.join(RAIZ, rel), 'utf8');
    assert.ok(!/const (DEBOCHE|EMOJI_PV|FRASE_ESCOPO)\s*=/.test(src), rel + ' define constante local');
    for (const lit of literais) {
      assert.ok(!src.includes(lit), rel + ' repete literal: ' + lit);
    }
  }
});
