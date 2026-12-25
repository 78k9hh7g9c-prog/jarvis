// Pasta assuntos/direito (pedido da Lu): roteamento lei/PL/
// plenario pra fonte oficial (Planalto, Camara/Senado, STF/STJ,
// DOU) e status lido da fonte, nunca inventado.
const test = require('node:test');
const assert = require('node:assert');

const assuntos = require('../assuntos');
const busca = require('../assuntos/busca-factual');
const direito = require('../assuntos/direito');
const contrato = require('../core/contrato');

test('roteamento direito: PL, lei, artigo, plenario; comum fora', () => {
  const pl = assuntos.detectarAssunto('o PL 1234/2025 ja foi aprovado?');
  assert.strictEqual(pl.assunto, 'direito');
  assert.match(pl.consulta, /PL 1234\/2025 tramitacao status/);
  assert.ok(pl.dominios.includes('planalto.gov.br'));
  assert.ok(pl.dominios.includes('camara.leg.br'));
  assert.ok(pl.dominios.includes('senado.leg.br'));
  assert.strictEqual(assuntos.detectarAssunto('artigo 5 da constituicao').assunto, 'direito');
  assert.strictEqual(assuntos.detectarAssunto('foi pro plenario?').assunto, 'direito');
  assert.strictEqual(assuntos.detectarAssunto('lei de Murphy'), null);
  assert.strictEqual(assuntos.detectarAssunto('meu cachorro fugiu'), null);
  // Pastas vizinhas intactas.
  assert.strictEqual(assuntos.detectarAssunto('quais racas sao molossos?').assunto, 'ecologia');
  assert.strictEqual(assuntos.detectarAssunto('qual a versao do Baileys?').assunto, 'tecnologia');
  assert.strictEqual(
    contrato.classificarContrato('o PL 1234/2025 ja foi aprovado?', {}).fonteOficial.assunto,
    'direito');
});

test('status: vigente x tramitacao x aguardando sancao, sem chutar', () => {
  assert.strictEqual(direito.detectarStatus('lei vigente, texto compilado'), 'lei vigente');
  assert.strictEqual(
    direito.detectarStatus('em tramitacao na comissao, aguardando parecer'),
    'projeto em tramitacao');
  assert.strictEqual(
    direito.detectarStatus('aprovado e remetido a sancao presidencial'),
    'aprovado aguardando sancao');
  assert.strictEqual(
    direito.detectarStatus('sancionada e publicada no diario oficial'),
    'sancionado/publicado');
  assert.strictEqual(direito.detectarStatus('veto presidencial mantido'), 'vetado');
  assert.strictEqual(direito.detectarStatus('texto qualquer'), 'sem confirmacao na fonte');
});

test('cascata direito: oficial primeiro, status carimbado no trecho', async () => {
  const chamadas = [];
  process.env.TAVILY_API_KEY = 'teste';
  try {
    const itens = await busca.buscarParaProvar('o PL 1234/2025 ja foi aprovado?', 3, {
      deps: {
        buscarNoTavily: async (q, chave, opcoes) => {
          chamadas.push({ q, dominios: opcoes.includeDomains || null });
          if (opcoes.includeDomains) {
            return { itens: [{ titulo: 'PL 1234/2025 - Camara',
              trecho: 'Situacao: em tramitacao, aguardando parecer na comissao.',
              link: 'https://www.camara.leg.br/proposicoesWeb/fichadetramitacao?idProposicao=1' }] };
          }
          return { itens: [{ titulo: 'Blog', trecho: 'ja e lei', link: 'https://blog.exemplo/pl' }] };
        },
        buscarNoDuckDuckGo: async () => [],
        buscarNaWikipedia: async () => []
      }
    });
    assert.strictEqual(itens.length, 1);
    assert.strictEqual(itens[0].fonteOficial, true);
    assert.strictEqual(itens[0].assunto, 'direito');
    assert.match(itens[0].trecho, /\[status na fonte: projeto em tramitacao\]/);
    assert.strictEqual(chamadas.length, 1, 'parou na fonte principal');
    assert.ok(chamadas[0].dominios.includes('camara.leg.br'));
  } finally {
    delete process.env.TAVILY_API_KEY;
  }
});
