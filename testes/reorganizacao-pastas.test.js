// testes/reorganizacao-pastas.test.js
// Reorganizacao de pastas (itens 1-6): estrutura nova no lugar,
// caminhos antigos fora, busca separada em midia x factual e
// migracao automatica dos JSON de memoria do caminho antigo.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const existe = (p) => fs.existsSync(path.join(RAIZ, p));

test('estrutura: pastas novas existem, antigas nao', () => {
  for (const p of [
    'core/regras/travas.js', 'core/regras/invariantes.js',
    'core/regras/fora-de-escopo.js', 'core/regras/autoridade.js',
    'core/regras/identidade.js', 'core/regras/luares.js',
    'core/regras/dona.js', 'core/conversa/pv.js',
    'core/conversa/boas-vindas.js', 'core/conversa/refinador.js',
    'core/conversa/mensagens.js',
    'core/log-chamada.js', 'core/personalidade.js',
    'memoria/base.js', 'memoria/curta.js', 'memoria/fatos.js',
    'memoria/temas.js', 'assuntos/entretenimento/index.js',
    'assuntos/financeiro/index.js', 'assuntos/ecologia/index.js', 'assuntos/direito/index.js', 'assuntos/ciencias/index.js', 'assuntos/saude/index.js', 'assuntos/medicina/index.js', 'assuntos/noticias/index.js', 'assuntos/geografia/index.js', 'assuntos/historia/index.js', 'assuntos/esporte/index.js', 'assuntos/clima/index.js',
    'assuntos/busca-factual.js',
    'servicos/busca-midia.js', 'servicos/identificar-musica.js',
    'servicos/leitura-link.js', 'servicos/resumo-estudo.js',
    'servicos/url-segura.js', 'apis/midia/index.js',
    'apis/midia/rapidapi.js', 'apis/midia/youtube.js',
    'apis/midia/social.js', 'whatsapp/leitor.js',
    'whatsapp/citada.js',
    'core/fluxos/envio.js', 'core/fluxos/resumo.js',
    'core/fluxos/obra.js', 'core/fluxos/factual.js',
    'core/fluxos/memoria-contexto.js', 'core/fluxos/audio-musica.js',
    'core/fluxos/disputa.js', 'core/fluxos/boas-vindas.js',
    'core/fluxos/pv.js', 'core/fluxos/pendentes.js',
    'core/fluxos/financeiro.js', 'core/fluxos/downloads.js',
    'core/fluxos/conversa.js'
  ]) assert.ok(existe(p), 'falta ' + p);
  for (const p of [
    'ferramentas', 'entretenimento', 'apis/busca.js', 'apis/midia.js',
    'apis/financeiro.js', 'core/non-goals.js', 'core/boasVindas.js',
    'core/logChamada.js', 'servicos/leituraLink.js'
  ]) assert.ok(!existe(p), 'sobrou ' + p);
});

test('busca separada: midia nao busca fato, factual nao busca musica', () => {
  const midia = require('../servicos/busca-midia');
  const factual = require('../assuntos/busca-factual');
  assert.strictEqual(typeof midia.buscarMusica, 'function');
  assert.strictEqual(typeof midia.decidirMusica, 'function');
  assert.strictEqual(midia.buscarParaProvar, undefined);
  assert.strictEqual(typeof factual.buscarParaProvar, 'function');
  assert.strictEqual(typeof factual.verificarLink, 'function');
  assert.strictEqual(factual.buscarMusica, undefined);
  // Regressao dos dois caminhos com as funcoes puras.
  assert.strictEqual(midia.limparNome('baixa a música Evidências'), 'evidencias');
  assert.strictEqual(midia.decidirTipoPorTexto('baixa o mp3 disso', ''), 'musica');
});

test('assuntos: entretenimento e financeiro moram em assuntos/', () => {
  const assuntos = require('../assuntos');
  const onde = Object.fromEntries(
    assuntos.ASSUNTOS_COM_DONO_PROPRIO.map((a) => [a.assunto, a.onde]));
  assert.strictEqual(onde.entretenimento, 'assuntos/entretenimento/');
  assert.strictEqual(onde.financeiro, 'assuntos/financeiro/');
  const ent = require('../assuntos/entretenimento');
  const fin = require('../assuntos/financeiro');
  assert.strictEqual(typeof ent.ehPedidoSinopseObra, 'function');
  assert.strictEqual(typeof fin.classificar, 'function');
  // Sinopse/dolar nao sao detectados pelas pastas de fonte oficial.
  assert.strictEqual(assuntos.detectarAssunto('manda a sinopse dessa serie'), null);
  assert.strictEqual(assuntos.detectarAssunto('como esta o dolar hoje?'), null);
});

test('memoria: JSON do caminho antigo migra sozinho, sem apagar o original', () => {
  const base = require('../memoria/base');
  const nome = 'teste-migracao-pastas.json';
  const antiga = base.pastaMemoriaAntiga();
  const caminhoAntigo = path.join(antiga, nome);
  const destino = path.join(RAIZ, 'memoria', nome);
  const envAntes = process.env.JARVES_MEMORIA_DIR;
  delete process.env.JARVES_MEMORIA_DIR;
  try {
    fs.mkdirSync(antiga, { recursive: true });
    fs.writeFileSync(caminhoAntigo, JSON.stringify({ guardado: true }));
    if (fs.existsSync(destino)) fs.unlinkSync(destino);
    const resolvido = base.caminhoMemoria(nome);
    assert.strictEqual(resolvido, destino);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(destino, 'utf8')),
      { guardado: true });
    assert.ok(fs.existsSync(caminhoAntigo), 'original fica de reserva');
    // Segunda chamada nao sobrescreve o que ja migrou.
    fs.writeFileSync(destino, JSON.stringify({ guardado: 'novo' }));
    base.caminhoMemoria(nome);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(destino, 'utf8')),
      { guardado: 'novo' });
  } finally {
    if (envAntes !== undefined) process.env.JARVES_MEMORIA_DIR = envAntes;
    try { fs.unlinkSync(destino); } catch {}
    try { fs.unlinkSync(caminhoAntigo); } catch {}
    try { fs.rmdirSync(antiga); } catch {}
    try { fs.rmdirSync(path.join(RAIZ, 'ferramentas')); } catch {}
  }
});
