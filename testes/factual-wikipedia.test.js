// testes/factual-wikipedia.test.js
// Regressao print 25/12 17:44: "qual e o maior estado do brasil"
// por voz recusava por falta de fonte em 2s. Causas: Wikipedia so
// era consultada em consulta enciclopedica/curta, e nela so via
// opensearch de titulo (frase nao e titulo -> []); DDG bloqueia
// robo e Tavily pode estar sem base. Correcao na camada da busca.
const test = require('node:test');
const assert = require('node:assert');

const { buscarNaWikipedia, reformularConsultaWiki } =
  require('../apis/fontes/wikipedia');
const gerais = require('../assuntos/gerais');
const busca = require('../assuntos/busca-factual');

test('reformulacao wiki: pergunta vira palavras-chave com criterio de area', () => {
  assert.strictEqual(
    reformularConsultaWiki('qual e o maior estado do brasil'),
    'maior estado extensao territorial brasil');
  assert.strictEqual(
    reformularConsultaWiki('quem foi Marie Curie?'),
    'marie curie');
});

test('wikipedia busca texto completo, nao so titulo (opensearch)', async () => {
  const urls = [];
  const getJson = async (url) => {
    urls.push(url);
    return {
      query: {
        pages: {
          1: {
            index: 1,
            title: 'Lista de unidades federativas do Brasil por área',
            extract: 'A unidade federativa que possui a maior área ' +
              'territorial é o Amazonas, cujo território tem ' +
              '1 558 704 km², sendo seguido pelo Pará.'
          }
        }
      }
    };
  };
  const itens = await buscarNaWikipedia(
    'qual e o maior estado do brasil',
    { maxResultados: 3, timeoutMs: 3000, getJson });
  assert.ok(urls[0].includes('generator=search'),
    'primeira chamada e texto completo: ' + urls[0]);
  assert.ok(!urls[0].includes('opensearch'));
  assert.strictEqual(itens.length, 1);
  assert.match(itens[0].trecho, /Amazonas/);
});

test('fontes gerais consultam Wikipedia mesmo fora do perfil enciclopedico', async () => {
  let wikiChamada = 0;
  const itens = await gerais.buscarPrincipal(
    { consulta: 'qual e o maior estado do brasil' },
    {
      timeoutMs: 3000,
      buscarTavily: async () => [],
      buscarDdg: async () => [],
      buscarWiki: async () => {
        wikiChamada++;
        return [{ titulo: 'Amazonas', trecho: 'maior estado do país', link: 'https://pt.wikipedia.org/wiki/Amazonas' }];
      }
    });
  assert.strictEqual(wikiChamada, 1);
  assert.strictEqual(itens.length, 1);
});

test('cascata: Tavily/DDG vazios, Wikipedia sustenta a base', async () => {
  delete process.env.TAVILY_API_KEY;
  const itens = await busca.buscarParaProvar(
    'qual e o maior estado do brasil', 3, {
      deps: {
        buscarNoTavily: async () => ({ itens: [] }),
        buscarNoDuckDuckGo: async () => [],
        buscarNaWikipedia: async () => [{
          titulo: 'Amazonas',
          trecho: 'sendo o maior estado do país em extensão territorial',
          link: 'https://pt.wikipedia.org/wiki/Amazonas'
        }]
      }
    });
  assert.strictEqual(itens.length, 1);
  assert.match(itens[0].trecho, /maior estado/);
});

test('cascata: frase vazia em tudo tenta palavras-chave uma vez', async () => {
  delete process.env.TAVILY_API_KEY;
  const consultasWiki = [];
  const itens = await busca.buscarParaProvar(
    'qual e o maior estado do brasil', 3, {
      deps: {
        buscarNoTavily: async () => ({ itens: [] }),
        buscarNoDuckDuckGo: async () => [],
        buscarNaWikipedia: async (q) => {
          consultasWiki.push(q);
          return q.includes('qual')
            ? []
            : [{
                titulo: 'Amazonas',
                trecho: 'maior estado do país em extensão territorial',
                link: 'https://pt.wikipedia.org/wiki/Amazonas'
              }];
        }
      }
    });
  assert.strictEqual(consultasWiki.length, 2);
  assert.strictEqual(itens.length, 1);
});

test('sem base em nenhuma fonte continua vazio (recusa honesta intacta)', async () => {
  delete process.env.TAVILY_API_KEY;
  const itens = await busca.buscarParaProvar(
    'qual e o maior estado do brasil', 3, {
      deps: {
        buscarNoTavily: async () => ({ itens: [] }),
        buscarNoDuckDuckGo: async () => [],
        buscarNaWikipedia: async () => []
      }
    });
  assert.deepStrictEqual(itens, []);
});

test('refinador: verbete vizinho nao vira base (anti-alucinacao)', async () => {
  const { refinarTrechos } = require('../core/conversa/refinador');
  const junk = await refinarTrechos(
    'quem ganhou o jogo de ontem do time azul?',
    [{ titulo: 'Associação Portuguesa de Desportos',
       trecho: 'clube poliesportivo brasileiro de São Paulo, futebol',
       link: 'https://pt.wikipedia.org/wiki/Portuguesa' }]);
  assert.strictEqual(junk.semBase, true);
  const bom = await refinarTrechos(
    'qual e o maior estado do brasil',
    [{ titulo: 'Lista de unidades federativas do Brasil por área',
       trecho: 'A maior área territorial é o Amazonas, maior estado do Brasil',
       link: 'https://pt.wikipedia.org/wiki/Lista' }]);
  assert.strictEqual(bom.semBase, false);
});
