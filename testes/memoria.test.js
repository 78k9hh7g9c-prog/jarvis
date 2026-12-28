// Testes das memorias: node --test memoria/memoria.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { criarCurta } = require('../memoria/curta');
const { criarFatos } = require('../memoria/fatos');
const { criarTemas } = require('../memoria/temas');
const textoUtil = require('../core/texto');

function pastaTemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-memoria-'));
}

const EVIDENCIA_FORTE = {
  evidencia: {
    pesquisaConfirma: true,
    logicaConfirma: true,
    fontes: ['https://exemplo.org/platao'],
    resumo: 'Fonte de teste'
  }
};

test('janela situacional guarda 10 em RAM e nao escreve em disco', () => {
  const dir = pastaTemp();
  const arquivo = path.join(dir, 'curta.json');
  const curta = criarCurta(arquivo);
  for (let i = 1; i <= 12; i++) {
    curta.alimentarJanela({
      chatId: 'grupo@g.us', remetente: 'pessoa' + i, texto: 'mensagem ' + i,
      messageId: 'm' + i, foiChamado: false, timestamp: Date.now()
    });
  }
  const janela = curta.buscarJanela('grupo@g.us');
  assert.strictEqual(janela.length, 10);
  assert.strictEqual(janela[0].texto, 'mensagem 3');
  assert.strictEqual(fs.existsSync(arquivo), false);
});

test('curta so guarda troca em que o bot participou', () => {
  const dir = pastaTemp();
  const curta = criarCurta(path.join(dir, 'curta.json'));
  const alheia = curta.adicionarTroca('grupo@g.us',
    { texto: 'conversa dos outros', ehGrupo: true, foiChamado: false, messageId: 'a1' }, 'resposta');
  assert.strictEqual(alheia.ok, false);

  const troca = curta.adicionarTroca('grupo@g.us',
    { texto: 'jarves, o que e Platao?', ehGrupo: true, foiChamado: true, messageId: 'a2', timestamp: Date.now() },
    'Filosofo grego.');
  assert.strictEqual(troca.ok, true);
  const guardadas = curta.buscar('grupo@g.us');
  assert.strictEqual(guardadas.length, 2);
  assert.strictEqual(guardadas[1].quem, 'bot');

  const correcao = curta.corrigirUltima('grupo@g.us', 'Filosofo grego, aluno de Socrates.', 'dona');
  assert.strictEqual(correcao.ok, true);
  assert.match(curta.buscar('grupo@g.us')[1].texto, /Socrates/);
});

test('opiniao sem embasamento nao salva; com pesquisa e logica salva com fonte', () => {
  const dir = pastaTemp();
  const fatos = criarFatos(path.join(dir, 'fatos.json'));
  const semBase = fatos.salvarFato('g', 'Platao defendia a teoria das ideias', {});
  // Brecha 11: afirmacao de terceiro sem contradicao tambem nao salva
  // sem evidencia forte ou confirmacao da dona.
  assert.strictEqual(semBase.ok, false);
  assert.strictEqual(semBase.motivo, 'sem_evidencia_ou_confirmacao_dona');

  const opiniao = fatos.salvarFato('g2', 'eu acho que Aristoteles defendia as ideias porque sim', {});
  assert.strictEqual(opiniao.ok, false);
  assert.strictEqual(opiniao.motivo, 'opiniao_sem_embasamento');
  assert.strictEqual(fatos.buscarFatos('g2').length, 0);

  const comBase = fatos.salvarFato('g2', 'Aristoteles valorizava os sentidos', EVIDENCIA_FORTE);
  assert.strictEqual(comBase.ok, true);
  assert.strictEqual(comBase.fato.fonte, 'https://exemplo.org/platao');
  assert.strictEqual(comBase.fato.evidencia.pesquisaConfirma, true);

  const duplicado = fatos.salvarFato('g2', 'Aristoteles valorizava os sentidos', EVIDENCIA_FORTE);
  assert.strictEqual(duplicado.duplicado, true);
  assert.strictEqual(fatos.buscarFatos('g2').length, 1);
});

test('contradicao abre disputa, citacao continua, resolucao troca e avisa a dona', () => {
  const dir = pastaTemp();
  const fatos = criarFatos(path.join(dir, 'fatos.json'));
  fatos.salvarFato('g', 'Platao defendia a teoria das ideias', EVIDENCIA_FORTE);

  const disputa = fatos.salvarFato('g', 'Platao nao defendia a teoria das ideias', {});
  assert.strictEqual(disputa.disputa, true);
  assert.strictEqual(disputa.precisaPerguntarAgora, true);

  const continua = fatos.continuarDisputaPorMensagem('g', {
    texto: 'porque os dialogos mostram isso, por exemplo no Fedon a alma conhece as ideias',
    textoCitado: disputa.pergunta,
    respondeuBot: true,
    marcouBot: true,
    chamouJarv: false
  }, EVIDENCIA_FORTE);
  // A evidencia confirma o texto novo da disputa; fecha e troca o fato.
  assert.strictEqual(continua.eContinuacao, true);
  assert.strictEqual(continua.resolvido, true);
  assert.match(continua.avisoParaDona, /Antigo:/);
  const atuais = fatos.buscarFatos('g');
  assert.strictEqual(atuais.length, 1);
  assert.match(atuais[0].texto, /nao defendia/);
});

test('disputa expira em 5h e descarta apos 15 perguntas', () => {
  const dir = pastaTemp();
  const arquivo = path.join(dir, 'fatos.json');
  const fatos = criarFatos(arquivo);
  fatos.salvarFato('g', 'Platao defendia a teoria das ideias', EVIDENCIA_FORTE);
  fatos.salvarFato('g', 'Platao nao defendia a teoria das ideias', {});

  // Envelhece a disputa direto no arquivo para simular as 5h.
  const dados = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  dados.g.disputas[0].expiraEm = Date.now() - 1000;
  fs.writeFileSync(arquivo, JSON.stringify(dados));
  // Nova instancia le do disco (cache da antiga nao vale para o teste).
  const fatos2 = criarFatos(arquivo);
  assert.strictEqual(fatos2.temDisputaAtiva('g'), false);

  fatos2.salvarFato('g', 'Platao nao defendia a teoria das ideias', {});
  let resultado;
  for (let i = 0; i < 15; i++) {
    resultado = fatos2.continuarDisputa('g', 'Platao nao defendia a teoria das ideias',
      'resposta vaga numero ' + i, {});
  }
  assert.strictEqual(resultado.parou, true);
  assert.strictEqual(resultado.motivo, 'logica_nao_fechou_descartado');
  assert.strictEqual(fatos2.buscarFatos('g')[0].texto, 'Platao defendia a teoria das ideias');
});

test('temas organiza fato aprovado sem criar disputa nem alterar fato', () => {
  const dir = pastaTemp();
  const temas = criarTemas(path.join(dir, 'temas.json'));
  const fato = { id: 'f1', texto: 'Platao defendia a teoria das ideias', fonte: 'https://exemplo.org' };
  const r = temas.registrarFatoAprovado('g', fato, 'platao');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.tema, 'platao');
  temas.registrarFatoAprovado('g',
    { id: 'f2', texto: 'Aristoteles criticava Platao e valorizava os sentidos' }, 'aristoteles');

  const resumo = temas.buscarResumo('g', 'platao');
  assert.match(resumo, /platao:/);
  assert.match(resumo, /teoria das ideias/);
  const todos = temas.buscarTemas('g');
  assert.ok(todos.platao.ligacoes.includes('aristoteles') || todos.aristoteles.ligacoes.includes('platao'));

  // Sincronizar sem o fato remove da apresentacao, sem tocar em fatos.js.
  temas.sincronizarComFatos('g', [{ id: 'f2', texto: 'Aristoteles criticava Platao e valorizava os sentidos', tema: 'aristoteles' }]);
  assert.doesNotMatch(temas.buscarResumo('g'), /teoria das ideias/);
});

test('JSON corrompido vira backup e nao apaga em silencio', () => {
  const dir = pastaTemp();
  const arquivo = path.join(dir, 'fatos.json');
  fs.writeFileSync(arquivo, '{quebrado');
  const fatos = criarFatos(arquivo);
  assert.deepStrictEqual(fatos.buscarFatos('g'), []);
  assert.strictEqual(fs.existsSync(path.join(dir, 'fatos.corrompido.json')), true);
  const r = fatos.salvarFato('g', 'Platao defendia a teoria das ideias', EVIDENCIA_FORTE);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(JSON.parse(fs.readFileSync(arquivo, 'utf8')).g.fatos.length, 1);
});

test('texto: contradicao Platao/Aristoteles como caso, nao como regra fixa', () => {
  assert.strictEqual(
    textoUtil.temContradicao('Platao defendia a teoria das ideias', 'Platao nao defendia a teoria das ideias'),
    true);
  assert.strictEqual(
    textoUtil.temContradicao('Platao defendia a teoria das ideias', 'Aristoteles valorizava os sentidos'),
    false);
  assert.strictEqual(textoUtil.eOpiniao('eu acho que sim'), true);
  assert.strictEqual(textoUtil.opiniaoSemBase('eu acho que sim porque li no livro'), false);
});

test('limpar memoria exige booleano da dona', () => {
  const dir = pastaTemp();
  const fatos = criarFatos(path.join(dir, 'fatos.json'));
  fatos.salvarFato('g', 'Platao defendia a teoria das ideias', EVIDENCIA_FORTE);
  assert.strictEqual(fatos.limparGrupo('g', false).ok, false);
  assert.strictEqual(fatos.limparGrupo('g', 'dona').ok, false);
  assert.strictEqual(fatos.limparGrupo('g', true).ok, true);
  assert.strictEqual(fatos.buscarFatos('g').length, 0);
});
