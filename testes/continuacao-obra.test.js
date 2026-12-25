// Continuacao da obra com fonte sempre: follow-up nao cai na conversa
// comum (Happy! inventou elenco/temporadas de cabeca). Mocks, sem rede.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

delete process.env.TMDB_API_KEY;
const ent = require('../assuntos/entretenimento');

function resposta(dados, ok = true) {
  return { ok, json: async () => dados };
}

const ULTIMA = { titulo: 'Happy!', tipo: 'serie', consulta: 'Happy! serie sinopse elenco anos temporadas' };

test('continuacao: conspiracao/elenco/temporadas voltam pra obra, outro assunto nao', () => {
  assert.strictEqual(ent.ehContinuacaoObra(
    'E ainda tem coisas sobre conspirações da alta sociedade né?', ULTIMA), true);
  assert.strictEqual(ent.ehContinuacaoObra('e o elenco?', ULTIMA), true);
  assert.strictEqual(ent.ehContinuacaoObra('quantas temporadas tem?', ULTIMA), true);
  assert.strictEqual(ent.ehContinuacaoObra('quem faz o Nick Sax?', ULTIMA), true);
  assert.strictEqual(ent.ehContinuacaoObra('onde assiste isso?', ULTIMA), true);
  assert.strictEqual(ent.ehContinuacaoObra('fala mais', ULTIMA), true);
  assert.strictEqual(ent.ehContinuacaoObra('como tá o dólar hoje?', ULTIMA), false);
  assert.strictEqual(ent.ehContinuacaoObra('baixa essa música pra mim', ULTIMA), false);
  assert.strictEqual(ent.ehContinuacaoObra('e o elenco?', null), false);
  assert.strictEqual(ent.ehPerguntaObraDireta('quantas temporadas tem Happy!?'), true);
  assert.strictEqual(ent.ehPerguntaObraDireta('e o elenco?'), false);
});

test('base completa: TVMaze traz elenco, temporadas, nota e canal', async () => {
  const fetchMock = async (url) => {
    const u = String(url);
    if (u.includes('/search/shows')) {
      return resposta([{ score: 1, show: {
        id: 222, name: 'Happy!', premiered: '2017-12-06', ended: '2019-05-29',
        genres: ['Drama', 'Crime'], status: 'Ended', averageRuntime: 45,
        rating: { average: 8.0 }, network: { name: 'Syfy' },
        summary: '<p>Nick Sax, a former cop turned hitman, sees a blue unicorn.</p>',
        url: 'https://www.tvmaze.com/shows/222/happy'
      } }]);
    }
    if (u.includes('/cast')) {
      return resposta([
        { person: { name: 'Christopher Meloni' }, character: { name: 'Nick Sax' } },
        { person: { name: 'Patton Oswalt' }, character: { name: 'Happy' } }
      ]);
    }
    if (u.includes('/seasons')) {
      return resposta([{ episodeOrder: 8 }, { episodeOrder: 10 }]);
    }
    throw new Error('fetch nao mockado: ' + u);
  };
  const obra = await ent.buscarObra(
    { titulo: 'Happy!', tipo: 'serie' },
    { fetchImpl: fetchMock, tmdbKey: '', log: () => {} }
  );
  assert.strictEqual(obra.temporadas, 2);
  assert.strictEqual(obra.episodios, 18);
  assert.strictEqual(obra.nota, '8');
  assert.strictEqual(obra.plataforma, 'Syfy');
  assert.match(obra.blocoRefinado, /Christopher Meloni como Nick Sax/);
  assert.match(obra.blocoRefinado, /Temporadas: 2/);

  // Fato direto deterministico, sem LLM: nada de Hugh Jackman/2023.
  const elenco = ent.respostaFatoObra('e o elenco?', obra);
  assert.match(elenco, /Christopher Meloni/);
  assert.doesNotMatch(elenco, /Hugh Jackman|Zachary Levi/);
  assert.ok(elenco.startsWith('🎬 ') && elenco.endsWith(' 🍿'), elenco);
  const temporadas = ent.respostaFatoObra('quantas temporadas tem?', obra);
  assert.match(temporadas, /2 temporada\(s\) e 18 episódio\(s\)/);
  assert.doesNotMatch(temporadas, /2023|2024/);
  const anos = ent.respostaFatoObra('de que ano é?', obra);
  assert.match(anos, /2017-2019/);
});

test('fato sem suporte na fonte: nao confirmei, nunca inventa', () => {
  const base = { titulo: 'Happy!', fonte: 'TVMaze', elenco: [], anos: '', temporadas: 0, nota: '', plataforma: '' };
  for (const pergunta of ['e o elenco?', 'quantas temporadas tem?', 'qual a nota?', 'onde assistir?']) {
    const r = ent.respostaFatoObra(pergunta, base);
    assert.match(r, /Não confirmei/, pergunta + ' -> ' + r);
    assert.ok(r.startsWith('🎬 ') && r.endsWith(' 🍿'), r);
  }
  // Pergunta de trama nao e fato direto: vai pro prompt com trava.
  assert.strictEqual(ent.respostaFatoObra(
    'E ainda tem coisas sobre conspirações da alta sociedade né?', base), null);
});

test('prompt de continuacao: so fonte, elemento ausente nao confirma', () => {
  const prompt = ent.montarPromptObra({
    texto: 'E ainda tem coisas sobre conspirações da alta sociedade né?',
    titulo: 'Happy!', continuacao: true,
    baseFactual: { blocoRefinado: 'Titulo: Happy!\nSinopse da fonte: Nick Sax sees a blue unicorn.' }
  });
  assert.match(prompt, /continuacao sobre a obra/);
  assert.match(prompt, /nao confirmei isso na fonte/);
  assert.match(prompt, /conspiracoes/);
  assert.match(prompt, /Nao afirme que nao tem/);
  assert.match(prompt, /nunca complete de cabeca/);
});

test('orquestrador: continuacao nao escapa pra conversa comum e emoji fica', () => {
  const orq = fs.readFileSync(path.join(__dirname, '..', 'core', 'orquestrador.js'), 'utf8') +
    fs.readFileSync(path.join(__dirname, '..', 'core', 'fluxos', 'obra.js'), 'utf8') +
    fs.readFileSync(path.join(__dirname, '..', 'core', 'fluxos', 'conversa.js'), 'utf8');
  assert.match(orq, /ehContinuacaoObra\(dados\.texto, pegarUltimaObra\(dados\), dados\.textoCitado\)/);
  assert.match(orq, /ehPerguntaObraDireta\(dados\.texto\)/);
  assert.match(orq, /baseGuardada: continuacao \? ultima : null/);
  assert.match(orq, /\.\.\.baseFactual, titulo: baseFactual\.titulo/);
  assert.match(orq, /contextoInvariantes\.obra[\s\S]{0,200}aplicarEmojiObra/);
  // Personalidade intacta nao e importada/alterada aqui.
  assert.doesNotMatch(orq, /personalidade\.js['"]\)\s*;/);
});
