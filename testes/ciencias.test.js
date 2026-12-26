// Pasta assuntos/ciencias (pedido da Lu): roteamento ciencia/
// fisica/quimica/biologia/astronomia/estudo pra fonte oficial
// (universidades/institutos, SciELO/PubMed, NASA/ESA) e nivel de
// evidencia lido da fonte: consenso x estudo unico x hipotese.
const test = require('node:test');
const assert = require('node:assert');

const assuntos = require('../assuntos');
const busca = require('../assuntos/busca-factual');
const ciencias = require('../assuntos/ciencias');
const contrato = require('../core/contrato');

test('roteamento ciencias sem sequestrar ecologia/direito/tecnologia', () => {
  const foto = assuntos.detectarAssunto('estudo cientifico sobre fotossintese');
  assert.strictEqual(foto.assunto, 'ciencias');
  assert.ok(foto.dominios.includes('scielo.br'));
  assert.ok(foto.dominios.includes('nasa.gov'));
  assert.ok(foto.dominios.includes('edu.br'));
  assert.strictEqual(
    assuntos.detectarAssunto('um estudo cientifico novo sobre sono').assunto, 'ciencias');
  assert.strictEqual(
    assuntos.detectarAssunto('o que a NASA descobriu no exoplaneta?').assunto, 'ciencias');
  assert.strictEqual(assuntos.detectarAssunto('quais racas sao molossos?').assunto, 'ecologia');
  assert.strictEqual(assuntos.detectarAssunto('o PL 1234/2025 ja foi aprovado?').assunto, 'direito');
  assert.strictEqual(assuntos.detectarAssunto('qual a versao do Baileys?').assunto, 'tecnologia');
  assert.strictEqual(assuntos.detectarAssunto('meu cachorro fugiu'), null);
  // Conceito estavel puro nao factualiza (fotossintese conceito).
  assert.strictEqual(assuntos.detectarAssunto('explica detalhado fotossintese'), null);
  assert.strictEqual(
    contrato.classificarContrato('estudo cientifico sobre fotossintese', {}).fonteOficial.assunto,
    'ciencias');
});

test('evidencia: consenso x estudo unico x hipotese, sem chutar', () => {
  assert.strictEqual(
    ciencias.detectarEvidencia('consenso cientifico entre especialistas'),
    'consenso/revisao');
  assert.strictEqual(
    ciencias.detectarEvidencia('um estudo com amostra de 200 participantes'),
    'estudo unico');
  assert.strictEqual(
    ciencias.detectarEvidencia('hipotese ainda nao comprovada'), 'hipotese');
  assert.strictEqual(
    ciencias.detectarEvidencia('texto qualquer'), 'sem confirmacao na fonte');
});

test('cascata ciencias: oficial primeiro, evidencia carimbada', async () => {
  const chamadas = [];
  process.env.TAVILY_API_KEY = 'teste';
  try {
    const itens = await busca.buscarParaProvar('estudo cientifico sobre sono', 3, {
      deps: {
        buscarNoTavily: async (q, chave, opcoes) => {
          chamadas.push({ q, dominios: opcoes.includeDomains || null });
          if (opcoes.includeDomains) {
            return { itens: [{ titulo: 'Estudo do sono - universidade',
              trecho: 'Estudo com amostra de 200 participantes observou melhora.',
              link: 'https://www.usp.br/estudo-sono' }] };
          }
          return { itens: [{ titulo: 'Blog', trecho: 'cura tudo', link: 'https://blog.exemplo/sono' }] };
        },
        buscarNoDuckDuckGo: async () => [],
        buscarNaWikipedia: async () => []
      }
    });
    assert.strictEqual(itens.length, 1);
    assert.strictEqual(itens[0].fonteOficial, true);
    assert.strictEqual(itens[0].assunto, 'ciencias');
    assert.match(itens[0].trecho, /\[evidencia na fonte: estudo unico\]/);
    assert.strictEqual(chamadas.length, 1, 'parou na fonte principal');
    assert.ok(chamadas[0].dominios.includes('edu.br'));
  } finally {
    delete process.env.TAVILY_API_KEY;
  }
});
