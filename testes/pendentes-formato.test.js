// Item 10 das duplicacoes + achado 3 da varredura: pendentes.js enxugado
// com tabelinha de mapas, escaparRegex unico em core/texto.js e sem o
// apelido semBlocosCodigo duplicado. Caracterizacao: o pendentes.json
// regravado sai byte a byte igual ao formato de antes.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const textoUtil = require('../core/texto');
const { criarFluxoPendentes } = require('../core/fluxos/pendentes');

test('pendentes.json: carrega os 6 mapas, poda expirado e regrava byte a byte igual', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarves-pendentes-'));
  const agoraFixo = 1766700000000;
  const agoraReal = Date.now;
  Date.now = () => agoraFixo;
  const anterior = process.env.JARVES_MEMORIA_DIR;
  process.env.JARVES_MEMORIA_DIR = dir;
  try {
    const fixture = {
      pendentes: { 'g1|p1': { texto: 'resto', criadoEm: agoraFixo } },
      pendentesDownload: {
        'g1|p2': { opcoes: ['a'], criadoEm: agoraFixo },
        'g1|velho': { opcoes: ['b'], criadoEm: agoraFixo - 6 * 60 * 60 * 1000 }
      },
      pendentesPV: { 'g1|p3': { assunto: 'obra', criadoEm: agoraFixo } },
      pendentesFinanceiro: { 'g1|p4': { ticker: 'PETR4', criadoEm: agoraFixo } },
      ultimosPV: { 'g1|p5': { texto: 'mandei', criadoEm: agoraFixo } },
      fiosPV: { 'p6': { assunto: 'Baileys', criadoEm: agoraFixo } },
      ultimaAtividade: agoraFixo - 1000
    };
    fs.writeFileSync(path.join(dir, 'pendentes.json'), JSON.stringify(fixture, null, 2));

    const fluxo = criarFluxoPendentes({
      pendenteExpirou: () => false,
      textoUtil,
      continuarResposta: async () => ({}),
      responder: async () => {},
      pvMod: { MENSAGENS: {} },
      errosMod: null,
      devePararContinuacao: () => false
    });

    assert.strictEqual(fluxo.pendentesDownload.has('g1|velho'), false, 'download expirado podado na subida');
    fluxo.definirPendente(fluxo.fiosPV, 'p7', { assunto: 'novo', criadoEm: agoraFixo });

    const esperado = {
      pendentes: fixture.pendentes,
      pendentesDownload: { 'g1|p2': fixture.pendentesDownload['g1|p2'] },
      pendentesPV: fixture.pendentesPV,
      pendentesFinanceiro: fixture.pendentesFinanceiro,
      ultimosPV: fixture.ultimosPV,
      fiosPV: { ...fixture.fiosPV, p7: { assunto: 'novo', criadoEm: agoraFixo } },
      ultimaAtividade: agoraFixo
    };
    const bruto = fs.readFileSync(path.join(dir, 'pendentes.json'), 'utf8');
    assert.strictEqual(bruto, JSON.stringify(esperado, null, 2));
  } finally {
    Date.now = agoraReal;
    if (anterior === undefined) delete process.env.JARVES_MEMORIA_DIR;
    else process.env.JARVES_MEMORIA_DIR = anterior;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('escaparRegex mora so em core/texto.js e escapa igual', () => {
  assert.strictEqual(textoUtil.escaparRegex('a.b*c+d?e^f$g{h}i(j)k|l[m]n\\o'), 'a\\.b\\*c\\+d\\?e\\^f\\$g\\{h\\}i\\(j\\)k\\|l\\[m\\]n\\\\o');
  for (const arquivo of ['core/regras/autoridade.js', 'core/regras/luares.js']) {
    const fonte = fs.readFileSync(path.join(__dirname, '..', arquivo), 'utf8');
    assert.ok(!/function escaparRegex/.test(fonte), arquivo + ' sem copia local');
  }
});

test('sem apelido semBlocosCodigo duplicado em linguagens/', () => {
  for (const arquivo of ['linguagens/emoji/index.js', 'linguagens/formatacao.js']) {
    const fonte = fs.readFileSync(path.join(__dirname, '..', arquivo), 'utf8');
    assert.ok(!/semBlocosCodigo/.test(fonte), arquivo + ' usa segmentos direto');
  }
});
