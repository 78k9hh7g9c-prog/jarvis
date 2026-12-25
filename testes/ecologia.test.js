// Pasta assuntos/ecologia (pedido da Lu): roteamento molosso/
// raca/ecologia pra fonte oficial (CBKC/FCI, orgaos ambientais,
// universidades), sem sequestrar conversa comum.
const test = require('node:test');
const assert = require('node:assert');

const assuntos = require('../assuntos');
const busca = require('../assuntos/busca-factual');
const contrato = require('../core/contrato');

test('roteamento ecologia: molosso, raca, ecologia; conversa comum fora', () => {
  const molosso = assuntos.detectarAssunto('quais racas sao molossos?');
  assert.strictEqual(molosso.assunto, 'ecologia');
  assert.match(molosso.consulta, /molossos racas exemplos classificacao/);
  assert.match(molosso.consulta, /CBKC FCI/);
  assert.ok(molosso.dominios.includes('cbkc.org'));
  assert.ok(molosso.dominios.includes('fci.be'));
  assert.strictEqual(assuntos.detectarAssunto('o que e ecologia?').assunto, 'ecologia');
  assert.strictEqual(assuntos.detectarAssunto('qual o habitat dessa especie?').assunto, 'ecologia');
  // Sem sequestrar conversa comum nem classificacao de outro tema.
  assert.strictEqual(assuntos.detectarAssunto('meu cachorro fugiu'), null);
  assert.strictEqual(assuntos.detectarAssunto('que animal bonito'), null);
  assert.strictEqual(assuntos.detectarAssunto('tipos de vinho'), null);
  // Pastas vizinhas intactas.
  assert.strictEqual(assuntos.detectarAssunto('qual a versao do Baileys?').assunto, 'tecnologia');
  assert.strictEqual(assuntos.detectarAssunto('o que e projeciologia?').assunto, 'conscienciologia');
  // Contrato anexa a pasta.
  assert.strictEqual(
    contrato.classificarContrato('quais racas sao molossos?', {}).fonteOficial.assunto,
    'ecologia');
});

test('cascata ecologia: fonte oficial primeiro via dominios', async () => {
  const chamadas = [];
  process.env.TAVILY_API_KEY = 'teste';
  try {
    const itens = await busca.buscarParaProvar('quais racas sao molossos?', 3, {
      deps: {
        buscarNoTavily: async (q, chave, opcoes) => {
          chamadas.push({ q, dominios: opcoes.includeDomains || null });
          if (opcoes.includeDomains) {
            return { itens: [{ titulo: 'Grupo 2 - CBKC',
              trecho: 'Molossos: mastim napolitano e fila brasileiro constam do grupo.',
              link: 'https://cbkc.org/racas/grupo-2' }] };
          }
          return { itens: [{ titulo: 'Blog', trecho: 'chow chow molosso',
            link: 'https://blog.exemplo/molosso' }] };
        },
        buscarNoDuckDuckGo: async () => [],
        buscarNaWikipedia: async () => []
      }
    });
    assert.strictEqual(itens.length, 1);
    assert.strictEqual(itens[0].fonteOficial, true);
    assert.strictEqual(itens[0].assunto, 'ecologia');
    assert.match(itens[0].trecho, /mastim napolitano/);
    assert.strictEqual(chamadas.length, 1, 'parou na fonte principal');
    assert.ok(chamadas[0].dominios.includes('cbkc.org'));
    assert.match(chamadas[0].q, /CBKC FCI/);
  } finally {
    delete process.env.TAVILY_API_KEY;
  }
});
