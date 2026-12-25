// memoria/base.js
// Persistencia JSON compartilhada das memorias: cache com mtime, escrita
// atomica e recuperacao de arquivo corrompido sem apagar tudo em silencio.

const fs = require('fs');
const path = require('path');

// Pasta dos arquivos de memoria. JARVES_MEMORIA_DIR permite apontar para
// outro lugar (teste ou hospedagem) sem mexer no codigo.
function pastaMemoria() {
  return process.env.JARVES_MEMORIA_DIR || __dirname;
}

// Caminho antigo (antes da reorganizacao de pastas): os JSON de
// producao moravam em ferramentas/memoria/. Se o arquivo ainda nao
// existe na pasta nova e existe no caminho antigo, copia pra ca na
// primeira leitura — migracao automatica, sem acao manual na
// hospedagem e sem apagar o original (fica de reserva). Com
// JARVES_MEMORIA_DIR definido, nada muda: usa so o que o env aponta.
function pastaMemoriaAntiga() {
  return path.join(__dirname, '..', 'ferramentas', 'memoria');
}

function caminhoMemoria(nomeArquivo) {
  const destino = path.join(pastaMemoria(), nomeArquivo);
  if (!process.env.JARVES_MEMORIA_DIR) {
    try {
      const antigo = path.join(pastaMemoriaAntiga(), nomeArquivo);
      if (!fs.existsSync(destino) && fs.existsSync(antigo)) {
        fs.mkdirSync(path.dirname(destino), { recursive: true });
        fs.copyFileSync(antigo, destino);
        console.log('[memoria] migrado do caminho antigo:', nomeArquivo);
      }
    } catch (e) {
      console.error('[memoria] falha ao migrar do caminho antigo:', nomeArquivo, '-', e.message);
    }
  }
  return destino;
}

// Ultima atividade conhecida de um grupo, para poda de grupos inativos.
function ultimaAtividadeGrupo(grupo) {
  if (!grupo || typeof grupo !== 'object') return 0;
  return Number(grupo.ultimaAtividade || grupo.atualizadoEm || grupo.criadoEm || 0) || 0;
}

// Remove grupos inativos ha muito tempo e aplica teto de grupos, para o
// arquivo nao crescer sem fim. Retorna true se algo foi removido.
function podarGrupos(dados, opcoes = {}) {
  if (!dados || typeof dados !== 'object') return false;
  const agora = Number(opcoes.agora) || Date.now();
  const maxIdadeMs = Number(opcoes.maxIdadeMs) || 0;
  const maxGrupos = Number(opcoes.maxGrupos) || 0;
  let mudou = false;

  if (maxIdadeMs > 0) {
    for (const id of Object.keys(dados)) {
      const ultima = ultimaAtividadeGrupo(dados[id]);
      if (ultima && agora - ultima > maxIdadeMs) {
        delete dados[id];
        mudou = true;
      }
    }
  }

  const ids = Object.keys(dados);
  if (maxGrupos > 0 && ids.length > maxGrupos) {
    ids.sort((a, b) => ultimaAtividadeGrupo(dados[a]) - ultimaAtividadeGrupo(dados[b]));
    for (const id of ids.slice(0, ids.length - maxGrupos)) {
      delete dados[id];
      mudou = true;
    }
  }
  return mudou;
}

// Cria um armazem JSON para um arquivo: { carregar, salvar, caminho }.
function criarArmazemJson(caminho) {
  let cache = null;
  let cacheCarregado = false;
  let cacheMtime = 0;

  function escreverAtomico(dados) {
    fs.mkdirSync(path.dirname(caminho), { recursive: true });
    const tmp = caminho + '.' + process.pid + '.' + Math.random().toString(36).slice(2, 8) + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(dados, null, 2));
    fs.renameSync(tmp, caminho); // Substitui o arquivo final atomicamente
    try { cacheMtime = fs.statSync(caminho).mtimeMs; } catch {}
  }

  function carregar() {
    try {
      if (fs.existsSync(caminho)) {
        const mtime = fs.statSync(caminho).mtimeMs;
        if (cacheCarregado && cache && mtime === cacheMtime) return cache;
      } else if (cacheCarregado && cache) {
        return cache; // Arquivo ainda nao existe: mantem o que esta em memoria
      }
    } catch {}
    try {
      if (!fs.existsSync(caminho)) {
        cache = {};
        cacheCarregado = true;
        cacheMtime = 0;
        return cache;
      }
      const conteudo = fs.readFileSync(caminho, 'utf8');
      if (!conteudo.trim()) {
        cache = {};
        cacheCarregado = true;
        try { cacheMtime = fs.statSync(caminho).mtimeMs; } catch {}
        return cache;
      }
      const lido = JSON.parse(conteudo);
      if (!lido || typeof lido !== 'object' || Array.isArray(lido)) {
        throw new Error('raiz do JSON nao e objeto');
      }
      cache = lido;
      cacheCarregado = true;
      try { cacheMtime = fs.statSync(caminho).mtimeMs; } catch {}
      return cache;
    } catch (e) {
      // Corrompido nao vira "apaga tudo": isola o arquivo para inspecao e
      // comeca vazio, registrando o erro no console do servidor.
      try {
        const backup = caminho.replace(/\.json$/, '.corrompido.json');
        if (fs.existsSync(caminho)) fs.renameSync(caminho, backup);
      } catch {}
      console.error('[memoria] arquivo corrompido isolado:', path.basename(caminho), '-', e.message);
      cache = {};
      cacheCarregado = true;
      cacheMtime = 0;
      return cache;
    }
  }

  function salvar(dados, opcoesPodar) {
    if (opcoesPodar) podarGrupos(dados, opcoesPodar);
    cache = dados;
    cacheCarregado = true;
    escreverAtomico(dados);
  }

  return { carregar, salvar, caminho };
}

module.exports = { criarArmazemJson, caminhoMemoria, pastaMemoria, pastaMemoriaAntiga, podarGrupos };
