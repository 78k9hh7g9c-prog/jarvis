// Item 8 das duplicacoes: esqueleto das tres memorias numa fabrica so
// (memoria/base.js:criarEsqueletoMemoria). Caracterizacao: formato em
// disco identico ao de antes, trava so-dona nos tres, gaveta nova igual.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { criarCurta } = require('../memoria/curta');
const { criarFatos } = require('../memoria/fatos');
const { criarTemas } = require('../memoria/temas');

function pastaTemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-esqueleto-'));
}

function escreverFixture(arquivo, dados) {
  fs.writeFileSync(arquivo, JSON.stringify(dados, null, 2));
}

test('JSON no formato atual carrega e regrava identico nas tres memorias', () => {
  const dir = pastaTemp();
  const agora = Date.now();
  const fixtures = [
    ['curta.json', criarCurta, {
      'grupo-a': {
        mensagens: [
          { quem: 'pessoa', nome: 'participante', texto: 'jarves, oi', messageId: 'm1', timestamp: agora },
          { quem: 'bot', texto: 'oi', messageId: '', timestamp: agora, comBase: false, semBase: false }
        ],
        ultimaAtividade: agora
      }
    }],
    ['fatos.json', criarFatos, {
      'grupo-a': {
        fatos: [{
          id: 'fabc', texto: 'Platao foi aluno de Socrates', criadoEm: agora,
          quemFalou: '', tema: '', fonte: 'https://exemplo.org/platao',
          evidencia: { pesquisaConfirma: true, logicaConfirma: true, fontes: ['https://exemplo.org/platao'], resumo: '' }
        }],
        disputas: [],
        historicoCorrecoes: [],
        ultimaAtividade: agora
      }
    }],
    ['temas.json', criarTemas, {
      'grupo-a': {
        temas: {
          geral: {
            nome: 'geral',
            conteudo: [{ fatoId: 'fabc', texto: 'Platao foi aluno de Socrates', fonte: '' }],
            ligacoes: [], criadoEm: agora, vezesFalado: 1
          }
        },
        ultimaAtividade: agora
      }
    }]
  ];

  for (const [nome, criar, dados] of fixtures) {
    const arquivo = path.join(dir, nome);
    escreverFixture(arquivo, dados);
    const memoria = criar(arquivo);
    assert.deepStrictEqual(memoria.carregar(), dados, nome + ': carrega igual');
    // Operacao neutra que regrava: limpar grupo inexistente como dona.
    assert.deepStrictEqual(memoria.limparGrupo('grupo-que-nao-existe', true), { ok: true });
    const regravado = fs.readFileSync(arquivo, 'utf8');
    assert.strictEqual(regravado, JSON.stringify(dados, null, 2), nome + ': regrava byte a byte igual');
  }
});

test('gaveta nova nasce com as mesmas chaves e ordem de antes', () => {
  const dir = pastaTemp();

  const curta = criarCurta(path.join(dir, 'curta.json'));
  curta.adicionarTroca('grupo-a', { texto: 'jarves, oi', ehGrupo: true, foiChamado: true, messageId: 'm1', timestamp: Date.now() }, 'oi');
  let dados = JSON.parse(fs.readFileSync(path.join(dir, 'curta.json'), 'utf8'));
  assert.deepStrictEqual(Object.keys(dados['grupo-a']), ['mensagens', 'ultimaAtividade']);

  const fatos = criarFatos(path.join(dir, 'fatos.json'));
  fatos.salvarFato('grupo-a', 'Platao foi aluno de Socrates', {
    evidencia: { pesquisaConfirma: true, logicaConfirma: true, fontes: ['https://exemplo.org/platao'], resumo: '' }
  });
  dados = JSON.parse(fs.readFileSync(path.join(dir, 'fatos.json'), 'utf8'));
  assert.deepStrictEqual(Object.keys(dados['grupo-a']), ['fatos', 'disputas', 'historicoCorrecoes', 'ultimaAtividade']);

  const temas = criarTemas(path.join(dir, 'temas.json'));
  temas.registrarFatoAprovado('grupo-a', { id: 'f1', texto: 'Platao foi aluno de Socrates', fonte: '' });
  dados = JSON.parse(fs.readFileSync(path.join(dir, 'temas.json'), 'utf8'));
  assert.deepStrictEqual(Object.keys(dados['grupo-a']), ['temas', 'ultimaAtividade']);
});

test('limpar so com a dona, nas tres memorias, sem tocar nos dados', () => {
  const dir = pastaTemp();
  const memorias = [
    criarCurta(path.join(dir, 'curta.json')),
    criarFatos(path.join(dir, 'fatos.json')),
    criarTemas(path.join(dir, 'temas.json'))
  ];
  // Semeia um grupo em cada uma pelo caminho publico de cada memoria.
  memorias[0].adicionarTroca('grupo-a', { texto: 'jarves, oi', ehGrupo: true, foiChamado: true, messageId: 'm1', timestamp: Date.now() }, 'oi');
  memorias[1].salvarFato('grupo-a', 'Platao foi aluno de Socrates', {
    evidencia: { pesquisaConfirma: true, logicaConfirma: true, fontes: ['https://exemplo.org/platao'], resumo: '' }
  });
  memorias[2].registrarFatoAprovado('grupo-a', { id: 'f1', texto: 'Platao foi aluno de Socrates', fonte: '' });

  for (const memoria of memorias) {
    for (const naoDona of [false, undefined, 'sim', 1]) {
      assert.deepStrictEqual(memoria.limparGrupo('grupo-a', naoDona), { ok: false, motivo: 'so_dona_pode_limpar' });
      assert.deepStrictEqual(memoria.limparTudo(naoDona), { ok: false, motivo: 'so_dona_pode_limpar' });
    }
    assert.ok(memoria.carregar()['grupo-a'], 'dados intactos apos tentativa sem ser dona');
    assert.deepStrictEqual(memoria.limparGrupo('', true), { ok: false, motivo: 'sem_grupoId' });
    assert.deepStrictEqual(memoria.limparGrupo('grupo-a', true), { ok: true });
    assert.strictEqual(memoria.carregar()['grupo-a'], undefined);
    assert.deepStrictEqual(memoria.limparTudo(true), { ok: true });
    assert.deepStrictEqual(memoria.carregar(), {});
  }
});

test('curta: limpar grupo/tudo continua limpando a janela em RAM junto', () => {
  const dir = pastaTemp();
  const curta = criarCurta(path.join(dir, 'curta.json'));
  curta.alimentarJanela({ chatId: 'grupo-a', texto: 'oi', messageId: 'm1', timestamp: Date.now() });
  curta.alimentarJanela({ chatId: 'grupo-b', texto: 'oi', messageId: 'm2', timestamp: Date.now() });
  assert.strictEqual(curta.buscarJanela('grupo-a').length, 1);

  curta.limparGrupo('grupo-a', false); // sem ser dona: nao limpa nada
  assert.strictEqual(curta.buscarJanela('grupo-a').length, 1);

  curta.limparGrupo('grupo-a', true);
  assert.strictEqual(curta.buscarJanela('grupo-a').length, 0);
  assert.strictEqual(curta.buscarJanela('grupo-b').length, 1);

  curta.limparTudo(true);
  assert.strictEqual(curta.buscarJanela('grupo-b').length, 0);
});

test('exports publicos das tres memorias identicos aos de antes', () => {
  assert.deepStrictEqual(Object.keys(require('../memoria/curta')).sort(), [
    'JANELA_TTL_MS', 'MAX_JANELA', 'adicionar', 'adicionarTroca', 'alimentarJanela',
    'buscar', 'buscarJanela', 'carregar', 'corrigirUltima', 'criarCurta',
    'invalidarUltimaTroca', 'limparGrupo',
    'limparTudo', 'normalizarTimestamp'
  ]);
  assert.deepStrictEqual(Object.keys(require('../memoria/fatos')).sort(), [
    'avaliarEvidencia', 'buscarDisputaAtiva', 'buscarFatos', 'carregar',
    'continuarDisputa', 'continuarDisputaPorMensagem', 'criarFatos',
    'eContinuacaoDaDisputa', 'limparGrupo', 'limparTudo',
    'perguntaPendenteAoVoltar', 'questionarOpiniao', 'salvarFato', 'temDisputaAtiva'
  ]);
  assert.deepStrictEqual(Object.keys(require('../memoria/temas')).sort(), [
    'analisarEOrganizar', 'buscarResumo', 'buscarTemas', 'carregar', 'criarTemas',
    'identificarTema', 'limparGrupo', 'limparTudo', 'normalizarTema',
    'registrarFatoAprovado', 'sincronizarComFatos'
  ]);
});

test('estrutura: esqueleto e trava definidos so em memoria/base.js', () => {
  const ler = (nome) => fs.readFileSync(path.join(__dirname, '..', 'memoria', nome), 'utf8');
  const base = ler('base.js');
  assert.match(base, /function criarEsqueletoMemoria/);
  assert.strictEqual(base.split('so_dona_pode_limpar').length - 1, 1, 'trava uma vez so');
  for (const nome of ['curta.js', 'fatos.js', 'temas.js']) {
    const fonte = ler(nome);
    assert.match(fonte, /criarEsqueletoMemoria/, nome + ' usa a fabrica');
    assert.doesNotMatch(fonte, /so_dona_pode_limpar/, nome + ' sem copia da trava');
    assert.doesNotMatch(fonte, /function (garantirGrupo|limparGrupo|limparTudo|salvar)\b/, nome + ' sem copia do esqueleto');
  }
});
