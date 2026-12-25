// Pastas de assuntos (assuntos/): roteamento por codigo na entrada,
// fonte principal oficial primeiro, gerais/ como ultimo degrau e
// precisao (termos exatos conferidos, nada afirmado sem base).
const test = require('node:test');
const assert = require('node:assert');

const assuntos = require('../assuntos');
const contrato = require('../core/contrato');
const busca = require('../assuntos/busca-factual');

const CITADA_BAILEYS = 'Baileys é uma biblioteca Node.js. Instalacao: ' +
  'npm i @adiwajshing/baileys (ou a versao 2.x). Uso tipico: conectar.';

test('roteamento: tecnologia, conscienciologia, donos proprios e generico', () => {
  // Tecnologia pela mensagem atual e pela citada antiga.
  assert.strictEqual(assuntos.detectarAssunto('qual a versao atual do Baileys?').assunto, 'tecnologia');
  assert.strictEqual(assuntos.detectarAssunto('queria a continuacao disso',
    { citada: CITADA_BAILEYS }).assunto, 'tecnologia');
  // Conscienciologia nos sites oficiais.
  const consc = assuntos.detectarAssunto('o que e projeciologia?');
  assert.strictEqual(consc.assunto, 'conscienciologia');
  assert.deepStrictEqual(consc.dominios, ['conscienciologia.org.br', 'iipc.org']);
  // Entretenimento/financeiro tem dono proprio: nao duplicar aqui.
  assert.strictEqual(assuntos.detectarAssunto('manda a sinopse desse filme'), null);
  assert.strictEqual(assuntos.detectarAssunto('como esta o dolar hoje?'), null);
  assert.ok(assuntos.ASSUNTOS_COM_DONO_PROPRIO.some((a) => a.assunto === 'entretenimento'));
  assert.ok(assuntos.ASSUNTOS_COM_DONO_PROPRIO.some((a) => a.assunto === 'financeiro'));
  // Generico/conceito estavel sem pasta: cai nas gerais se precisar.
  assert.strictEqual(assuntos.detectarAssunto('explica o que e uma promise'), null);
  assert.strictEqual(assuntos.detectarAssunto('quem foi Marie Curie?'), null);
});

test('contrato: pasta anexada, continuacao herda fio, foto/contexto roteia', () => {
  const fio = { assunto: 'Baileys', citada: CITADA_BAILEYS, pedido: 'continua no privado' };
  const cont = contrato.classificarContrato('Fale mais do que gostei', { fioPV: fio });
  assert.strictEqual(cont.tipo, 'continuacao');
  assert.strictEqual(cont.fonteOficial.assunto, 'tecnologia');
  const nomeado = contrato.classificarContrato('Era um assunto sobre Baileys', {});
  assert.strictEqual(nomeado.fonteOficial.assunto, 'tecnologia');
  const consc = contrato.classificarContrato('o que e conscienciologia?', {});
  assert.strictEqual(consc.fonteOficial.assunto, 'conscienciologia');
  // Foto/contexto: legenda curta, descricao da foto diz o assunto.
  const foto = contrato.classificarContrato('o que e isso?', {
    contextoFoto: 'Print de documentacao da biblioteca Baileys, npm install'
  });
  assert.strictEqual(foto.fonteOficial.assunto, 'tecnologia');
  // Generico nao consulta pasta.
  assert.strictEqual(contrato.classificarContrato('oi', {}).fonteOficial, null);
  // Conceito estavel sem assunto tecnico nao ganha fonte oficial.
  assert.strictEqual(
    contrato.classificarContrato('explica o que e uma promise em JavaScript', {}).fonteOficial,
    null);
});

test('precisao: cada pasta define conferir/nao afirmar/cascata', () => {
  for (const pasta of [...assuntos.PASTAS, assuntos.PASTA_GERAIS]) {
    assert.ok(pasta.PRECISAO.conferir.length, 'conferir definido');
    assert.ok(pasta.PRECISAO.naoAfirmarSemBase.length, 'nao afirmar definido');
    assert.ok(pasta.PRECISAO.cascata.length >= 2, 'cascata definida');
  }
  const semBase = assuntos.instrucaoPrecisao(
    assuntos.detectarAssunto('versao do Baileys'), false);
  assert.match(semBase, /nao confirmei na fonte principal/);
  assert.match(semBase, /nome de pacote/);
  const comBase = assuntos.instrucaoPrecisao(
    assuntos.detectarAssunto('o que e projeciologia?'), true);
  assert.match(comBase, /desatualizada/);
});

test('cascata tecnologia: npm oficial corrige pacote antigo, sem cair nas gerais', async () => {
  let geraisChamadas = 0;
  const itens = await busca.buscarParaProvar('Baileys', 3, {
    fontePreferida: assuntos.detectarAssunto('queria a continuacao disso',
      { citada: CITADA_BAILEYS }),
    deps: {
      getJson: async (url) => {
        if (url.includes('registry.npmjs.org')) {
          return { objects: [{ package: {
            name: '@whiskeysockets/baileys', version: '7.0.2',
            description: 'WhatsApp Web API library',
            links: { npm: 'https://www.npmjs.com/package/@whiskeysockets/baileys',
              repository: 'https://github.com/WhiskeySockets/Baileys' }
          } }] };
        }
        return { items: [] };
      },
      buscarNoTavily: async () => { geraisChamadas++; return { itens: [] }; },
      buscarNoDuckDuckGo: async () => { geraisChamadas++; return []; },
      buscarNaWikipedia: async () => { geraisChamadas++; return []; }
    }
  });
  assert.strictEqual(itens.length, 1);
  assert.match(itens[0].trecho, /@whiskeysockets\/baileys/);
  assert.match(itens[0].trecho, /7\.0\.2/);
  assert.strictEqual(itens[0].fonteOficial, true);
  assert.strictEqual(geraisChamadas, 0, 'parou na fonte principal');
});

test('cascata conscienciologia: site oficial primeiro via dominios', async () => {
  const chamadas = [];
  process.env.TAVILY_API_KEY = 'chave-teste';
  const itens = await busca.buscarParaProvar('o que e projeciologia?', 3, {
    deps: {
      buscarNoTavily: async (q, chave, opcoes) => {
        chamadas.push(opcoes.includeDomains || null);
        if (opcoes.includeDomains) {
          return { itens: [{ titulo: 'Projeciologia - IIPC',
            trecho: 'Projeciologia e a ciencia que estuda as projecoes da consciencia.',
            link: 'https://iipc.org/projeciologia/' }] };
        }
        return { itens: [{ titulo: 'Blog qualquer', trecho: 'texto generico',
          link: 'https://blog.exemplo/projeciologia' }] };
      },
      buscarNoDuckDuckGo: async () => [],
      buscarNaWikipedia: async () => []
    }
  });
  delete process.env.TAVILY_API_KEY;
  assert.deepStrictEqual(chamadas, [['conscienciologia.org.br', 'iipc.org']],
    'so buscou restrito aos oficiais');
  assert.strictEqual(itens[0].link, 'https://iipc.org/projeciologia/');
  assert.strictEqual(itens[0].fonteOficial, true);
});

test('fallback: pasta sem base e assunto sem pasta caem nas gerais', async () => {
  process.env.TAVILY_API_KEY = 'chave-teste';
  const depsGerais = {
    getJson: async () => null,
    buscarNoTavily: async (q, chave, opcoes) => opcoes.includeDomains
      ? { itens: [] }
      : { itens: [{ titulo: 'Geral', trecho: 'trecho da busca geral sobre o tema',
          link: 'https://exemplo.test/geral' }] },
    buscarNoDuckDuckGo: async () => [],
    buscarNaWikipedia: async () => []
  };
  // Pasta propria nao achou -> gerais.
  const comPasta = await busca.buscarParaProvar('Baileys biblioteca', 3,
    { deps: depsGerais });
  assert.strictEqual(comPasta[0].link, 'https://exemplo.test/geral');
  assert.ok(!comPasta[0].fonteOficial);
  // Assunto sem pasta -> gerais direto.
  const semPasta = await busca.buscarParaProvar('quem foi Marie Curie?', 3,
    { deps: depsGerais });
  assert.strictEqual(semPasta[0].link, 'https://exemplo.test/geral');
  delete process.env.TAVILY_API_KEY;
});
