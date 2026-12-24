// ferramentas/memoria/temas.js
// Resumo por TEMA de estudo, nao por dia. So apresentacao/organizacao:
// recebe fato ja aprovado por fatos.js e agrupa por tema e ligacoes.
// Nao salva fato por conta propria, nao detecta contradicao, nao abre
// disputa e nao decide correcao. Quem decide verdade e fatos.js.

const { criarArmazemJson, caminhoMemoria } = require('./base');
const textoUtil = require('../../core/texto');

const MAX_TEMAS_POR_GRUPO = 20;
const MAX_LINHAS_APRESENTACAO = 5; // Linhas mostradas por tema no resumo
const MAX_GRUPOS = 500;

function normalizarTema(nome) {
  return textoUtil.normalizar(nome).replace(/\s+/g, ' ').trim();
}

function criarTemas(caminho) {
  const armazem = criarArmazemJson(caminho || caminhoMemoria('temas.json'));

  function garantirGrupo(dados, grupoId) {
    if (!dados[grupoId]) dados[grupoId] = { temas: {}, ultimaAtividade: Date.now() };
    if (!dados[grupoId].temas || typeof dados[grupoId].temas !== 'object') dados[grupoId].temas = {};
    return dados[grupoId];
  }

  function salvar(dados) {
    armazem.salvar(dados, { maxGrupos: MAX_GRUPOS });
  }

  // Tema sugerido manda; senao reaproveita tema existente conectado ao
  // texto (nome, ligacao ou palavras do conteudo); senao 'geral'.
  function identificarTema(texto, temaSugerido, temasExistentes = {}) {
    if (temaSugerido) return normalizarTema(temaSugerido);
    const t = textoUtil.normalizar(texto);
    for (const nome of Object.keys(temasExistentes)) {
      if (nome && t.includes(nome)) return nome;
      const tema = temasExistentes[nome];
      if (tema && Array.isArray(tema.ligacoes)) {
        for (const lig of tema.ligacoes) {
          if (lig && t.includes(lig)) return nome;
        }
      }
    }
    let melhor = '';
    let melhorPontos = 0;
    for (const [nome, tema] of Object.entries(temasExistentes)) {
      const conteudo = (tema.conteudo || []).map((c) => c.texto).join(' ');
      const pontos = textoUtil.contarPalavrasComuns(texto, nome + ' ' + conteudo);
      if (pontos > melhorPontos) {
        melhorPontos = pontos;
        melhor = nome;
      }
    }
    if (melhor && melhorPontos >= 2) return melhor;
    return 'geral';
  }

  function garantirTema(grupo, chaveTema) {
    if (!grupo.temas[chaveTema]) {
      grupo.temas[chaveTema] = {
        nome: chaveTema,
        conteudo: [], // Referencias a fatos aprovados: { fatoId, texto, fonte }
        ligacoes: [],
        criadoEm: Date.now(),
        vezesFalado: 0
      };
    }
    const tema = grupo.temas[chaveTema];
    if (!Array.isArray(tema.conteudo)) tema.conteudo = [];
    if (!Array.isArray(tema.ligacoes)) tema.ligacoes = [];
    return tema;
  }

  // Registra um fato JA APROVADO por fatos.js no tema certo.
  function registrarFatoAprovado(grupoId, fato, temaSugerido) {
    if (!grupoId || !fato || !fato.texto) return { ok: false, motivo: 'sem_fato' };
    const dados = armazem.carregar();
    const grupo = garantirGrupo(dados, grupoId);
    const chaveTema = identificarTema(fato.texto, temaSugerido || fato.tema, grupo.temas);
    const tema = garantirTema(grupo, chaveTema);
    tema.vezesFalado += 1;

    const jaTem = tema.conteudo.some((c) =>
      (fato.id && c.fatoId === fato.id) ||
      textoUtil.normalizar(c.texto) === textoUtil.normalizar(fato.texto));
    if (!jaTem) {
      tema.conteudo.push({ fatoId: fato.id || '', texto: fato.texto, fonte: fato.fonte || '' });
    }

    // Ligacao com outros temas citados no fato (bidirecional).
    const t = textoUtil.normalizar(fato.texto);
    for (const outro of Object.keys(grupo.temas)) {
      if (outro === chaveTema || !outro) continue;
      if (t.includes(outro)) {
        if (!tema.ligacoes.includes(outro)) tema.ligacoes.push(outro);
        const temaOutro = grupo.temas[outro];
        if (Array.isArray(temaOutro.ligacoes) && !temaOutro.ligacoes.includes(chaveTema)) {
          temaOutro.ligacoes.push(chaveTema);
        }
      }
    }

    grupo.ultimaAtividade = Date.now();
    salvar(dados);
    return { ok: true, tema: chaveTema, duplicado: jaTem };
  }

  // Alinha os temas com a lista atual de fatos aprovados: fato corrigido/
  // removido em fatos.js some da apresentacao; fato novo entra organizado.
  function sincronizarComFatos(grupoId, fatosAprovados) {
    if (!grupoId || !Array.isArray(fatosAprovados)) return { ok: false, motivo: 'sem_fatos' };
    const dados = armazem.carregar();
    const grupo = garantirGrupo(dados, grupoId);
    const idsValidos = new Set(fatosAprovados.map((f) => f.id).filter(Boolean));
    const textosValidos = new Set(fatosAprovados.map((f) => textoUtil.normalizar(f.texto)));

    for (const tema of Object.values(grupo.temas)) {
      tema.conteudo = (tema.conteudo || []).filter((c) =>
        (c.fatoId && idsValidos.has(c.fatoId)) || textosValidos.has(textoUtil.normalizar(c.texto)));
    }
    salvar(dados);

    for (const fato of fatosAprovados) {
      registrarFatoAprovado(grupoId, fato, fato.tema);
    }
    return { ok: true, temas: Object.keys(garantirGrupo(armazem.carregar(), grupoId).temas).length };
  }

  function buscarTemas(grupoId) {
    const dados = armazem.carregar();
    const grupo = dados[grupoId];
    if (!grupo) return {};
    return JSON.parse(JSON.stringify(grupo.temas || {}));
  }

  // Texto consolidado dos temas. Com consulta, so temas conectados a ela.
  // Compactacao e so de apresentacao: mostra as primeiras linhas e avisa
  // quantas ficaram de fora, sem jogar conteudo fora.
  function buscarResumo(grupoId, consulta) {
    const dados = armazem.carregar();
    const grupo = dados[grupoId];
    if (!grupo) return '';
    const temas = grupo.temas || {};
    let nomes = Object.keys(temas).filter((n) => (temas[n].conteudo || []).length);
    const textoConsulta = String(consulta || '').trim();
    if (textoConsulta && nomes.length > 1) {
      const conectados = nomes.filter((nome) => {
        const tema = temas[nome];
        const alvo = nome + ' ' + (tema.ligacoes || []).join(' ') + ' ' +
          (tema.conteudo || []).map((c) => c.texto).join(' ');
        return textoUtil.contarPalavrasComuns(textoConsulta, alvo) > 0;
      });
      if (conectados.length) nomes = conectados;
    }
    const linhas = [];
    for (const nome of nomes) {
      const tema = temas[nome];
      const conteudo = tema.conteudo || [];
      const mostrados = conteudo.slice(0, MAX_LINHAS_APRESENTACAO).map((c) => c.texto);
      let linha = nome + ': ' + mostrados.join(' | ');
      if (conteudo.length > mostrados.length) {
        linha += ' | (+' + (conteudo.length - mostrados.length) + ' fatos guardados neste tema)';
      }
      if ((tema.ligacoes || []).length) linha += ' | Liga com: ' + tema.ligacoes.join(', ');
      linhas.push(linha);
    }
    return linhas.join('\n');
  }

  // Organiza sem apagar: acima do teto de temas, os menos falados continuam
  // guardados (a apresentacao e que resume). Nenhum tema some sozinho.
  function analisarEOrganizar(grupoId) {
    const dados = armazem.carregar();
    const grupo = dados[grupoId];
    if (!grupo) return { ok: false, motivo: 'sem_grupo' };
    const total = Object.keys(grupo.temas || {}).length;
    return { ok: true, temasAtuais: total, acimaDoTeto: total > MAX_TEMAS_POR_GRUPO };
  }

  function limparGrupo(grupoId, ehDona) {
    if (ehDona !== true) return { ok: false, motivo: 'so_dona_pode_limpar' };
    if (!grupoId) return { ok: false, motivo: 'sem_grupoId' };
    const dados = armazem.carregar();
    delete dados[grupoId];
    salvar(dados);
    return { ok: true };
  }

  function limparTudo(ehDona) {
    if (ehDona !== true) return { ok: false, motivo: 'so_dona_pode_limpar' };
    salvar({});
    return { ok: true };
  }

  return {
    registrarFatoAprovado,
    sincronizarComFatos,
    identificarTema,
    buscarTemas,
    buscarResumo,
    analisarEOrganizar,
    limparGrupo,
    limparTudo,
    carregar: armazem.carregar
  };
}

const padrao = criarTemas();

module.exports = {
  ...padrao,
  criarTemas,
  normalizarTema
};
