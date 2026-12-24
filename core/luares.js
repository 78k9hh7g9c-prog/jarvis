// core/luares.js
// Ambiguidade "Luares" (a dona) x lua/luar (o astro e o clarão dele).
// Classificacao deterministica por contexto: cada ocorrencia vira dona,
// lua ou ambiguo, com motivo e confianca. Ambiguidade real NAO assume que
// e a dona: nao salva fato sobre ela e a resposta pergunta ou fica neutra.

const textoUtil = require('../ferramentas/memoria/texto');

function nomeDona() {
  try {
    const config = require('../config/dona');
    if (config && config.DONA_NOME) return String(config.DONA_NOME).trim();
  } catch {}
  return String(process.env.DONA_NOME || 'Luares').trim() || 'Luares';
}

// Apelidos da dona (ex.: "Lu"), configuraveis via DONA_APELIDOS separados
// por virgula. Apelido e referencia, nunca autorizacao: quem autoriza e
// so quem enviou a mensagem (core/dona.js:ehDona).
function apelidosDona() {
  let bruto = '';
  try {
    const config = require('../config/dona');
    if (config && config.DONA_APELIDOS) bruto = String(config.DONA_APELIDOS);
  } catch {}
  if (!bruto) bruto = String(process.env.DONA_APELIDOS || 'Lu');
  const nome = textoUtil.normalizar(nomeDona());
  return bruto
    .split(',')
    .map((a) => a.trim())
    .filter((a) => a && textoUtil.normalizar(a) !== nome);
}

// Verbos/acoes de pessoa que, colados no nome, apontam para a dona.
const VERBOS_PESSOA = [
  'falou', 'fala', 'pediu', 'pede', 'mandou', 'manda', 'quer', 'quis',
  'disse', 'diz', 'acha', 'achou', 'gosta', 'fez', 'faz', 'viu', 've',
  'sabe', 'pode', 'vai', 'veio', 'chegou', 'saiu', 'entrou', 'acordou',
  'dormiu', 'respondeu', 'perguntou', 'avisou', 'chamou', 'deixou',
  'esta aqui', 'ta aqui', 'esta bem', 'ta bem', 'esta brava', 'ta brava'
];

// Sinais de astro/ceu que apontam para a lua.
const SINAIS_LUA = [
  'cheia', 'nova', 'crescente', 'minguante', 'de sangue', 'azul',
  'fase', 'ceu', 'noite', 'estrela', 'estrelas', 'brilho', 'brilhando',
  'eclipse', 'mare', 'astro', 'satelite', 'clarao', 'iluminando',
  'nasceu', 'nascer', 'nascente', 'poente', 'horizonte', 'nuvem', 'nuvens'
];

function escaparRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Classifica uma ocorrencia pelo entorno (frase normalizada sem o termo).
function classificarOcorrencia(termo, original, fraseNorm, contexto, fraseOriginal) {
  const nome = textoUtil.normalizar(nomeDona());
  const termoNorm = textoUtil.normalizar(termo);
  const ehNomeDona = termoNorm === nome;
  const apelidos = apelidosDona().map((a) => textoUtil.normalizar(a));
  const ehApelido = apelidos.includes(termoNorm);
  let pontosDona = 0;
  let pontosLua = 0;
  const motivos = [];

  if (contexto.mencionouDona && (ehNomeDona || ehApelido)) {
    pontosDona += 5;
    motivos.push('mencao real a dona');
  }
  if (contexto.citouDona && (ehNomeDona || ehApelido)) {
    pontosDona += 4;
    motivos.push('citacao de fala da dona');
  }

  // Apelido ("a Lu pediu/falou/mandou"): so vira dona com acao de pessoa
  // colada e artigo ou verbo de recado. "Lu, vem ca" ou "fala pra Lu"
  // pode ser outra pessoa chamada Lu: sinal fraco, fica ambiguo.
  if (ehApelido) {
    const alias = escaparRegex(termoNorm);
    const verbos = VERBOS_PESSOA.map(escaparRegex).join('|');
    if (new RegExp('\\ba\\s+' + alias + '\\s+(ja\\s+|ainda\\s+|nao\\s+)?(' + verbos + ')\\b').test(fraseNorm) ||
        new RegExp('^' + alias + '\\s+(pediu|mandou|autorizou|deixou|falou|disse|avisou|perguntou)\\b').test(fraseNorm)) {
      pontosDona += 4;
      motivos.push('apelido com acao de pessoa');
    } else if (new RegExp('\\b(oi|ei|ola|fala|eai|eae)\\s+' + alias + '\\b').test(fraseNorm) ||
        new RegExp('\\b(fala|pergunta|avisa|chama|manda|conta|mostra|recado|mensagem)\\b[^.]{0,20}\\b(pra|para|com|da|de)\\s+(a\\s+)?' + alias + '\\b').test(fraseNorm)) {
      pontosDona += 2;
      motivos.push('apelido sem contexto suficiente');
    }
    if (/\b(minha|nossa|sua) dona\b/.test(fraseNorm)) {
      pontosDona += 4;
      motivos.push('chamada de dona');
    }
  }

  // Vocativo: "Luares, vem ca", "oi Luares", "ei Luares" chamam a pessoa.
  // Nome no comeco seguido de verbo qualquer ("Luares estava linda") nao e
  // vocativo: continua ambiguo. Pontuacao so existe na frase original.
  const vocativo = new RegExp('(^|\\b(oi|ei|ola|fala|eai|eae)\\s+)' + escaparRegex(nomeDona()) + '\\s*[,!?:]', 'i')
      .test(fraseOriginal || '') ||
    new RegExp('\\b(oi|ei|ola|fala|eai|eae)\\s+' + escaparRegex(nome) + '\\b').test(fraseNorm) ||
    new RegExp('^' + escaparRegex(nome) + '\\s+(vem|olha|escuta|espera|ve|fala|manda)\\b').test(fraseNorm);
  if (ehNomeDona && vocativo) {
    pontosDona += 4;
    motivos.push('vocativo chamando a pessoa');
  }

  // "a Luares falou/pediu/...", "Luares esta aqui": acao de pessoa.
  for (const verbo of VERBOS_PESSOA) {
    if (new RegExp('\\b' + escaparRegex(nome) + '\\s+(ja\\s+|ainda\\s+|nao\\s+)?' + escaparRegex(verbo) + '\\b').test(fraseNorm)) {
      pontosDona += 4;
      motivos.push('acao de pessoa: ' + verbo);
      break;
    }
  }
  // "fala/pergunta/avisa/chama/manda pra Luares", "recado pra Luares".
  if (new RegExp('\\b(fala|pergunta|avisa|chama|manda|conta|mostra|recado|mensagem)\\b[^.]{0,20}\\b(pra|para|com|da|de)\\s+(a\\s+)?' + escaparRegex(nome) + '\\b').test(fraseNorm)) {
    pontosDona += 4;
    motivos.push('pedido direcionado a pessoa');
  }
  if (/\b(minha|nossa|sua) dona\b/.test(fraseNorm) || fraseNorm.includes('dona ' + nome) || fraseNorm.includes(nome + ' dona')) {
    pontosDona += 4;
    motivos.push('chamada de dona');
  }
  if (ehNomeDona && new RegExp('\\b(a|da|de|pra|para|com)\\s+' + escaparRegex(nome) + '\\b').test(fraseNorm) &&
      /\b(ela|dela|pra ela|com ela)\b/.test(fraseNorm)) {
    pontosDona += 2;
    motivos.push('pronome de pessoa na frase');
  }

  // Sinais de astro.
  for (const sinal of SINAIS_LUA) {
    if (new RegExp('\\b(lua|luar|' + escaparRegex(nome) + ')\\b[^.]{0,25}\\b' + escaparRegex(sinal) + '\\b').test(fraseNorm) ||
        new RegExp('\\b' + escaparRegex(sinal) + '\\b[^.]{0,25}\\b(lua|luar|' + escaparRegex(nome) + ')\\b').test(fraseNorm)) {
      pontosLua += 3;
      motivos.push('sinal de astro: ' + sinal);
      break;
    }
  }
  if (/\b(fase|fases) da lua\b/.test(fraseNorm) || /\bnoite de (luar|luares)\b/.test(fraseNorm) ||
      /\bclarao do luar\b/.test(fraseNorm) || /\bluar da noite\b/.test(fraseNorm)) {
    pontosLua += 4;
    motivos.push('expressao de luar/fase');
  }
  // "lua" e "luar" sozinhos sao o astro: o nome da dona e o nome dela.
  if (termoNorm === 'lua' || termoNorm === 'luar') {
    pontosLua += 3;
    motivos.push('termo do astro');
  }

  // Caixa alta no meio da frase pende para nome proprio, mas nao decide.
  const capitalizado = /^[A-ZÀ-Þ]/.test(original) && original !== original.toUpperCase();
  if (ehNomeDona && capitalizado) pontosDona += 1;

  // Contexto recente so desempata: conversa falando dela como pessoa ou
  // falando do ceu empurra um ponto, nunca passa por cima de sinal forte.
  const recente = textoUtil.normalizar(contexto.contextoRecente || '');
  if (recente && ehNomeDona) {
    if (recente.includes(nome) && VERBOS_PESSOA.some((v) => recente.includes(v))) pontosDona += 2;
    const sinaisRecentes = SINAIS_LUA.filter((s) => recente.includes(s)).length;
    if (sinaisRecentes >= 2 && /\b(lua|luar)\b/.test(recente)) pontosLua += 2;
  }

  if (pontosDona >= 4 && pontosDona > pontosLua) {
    return { tipo: 'dona', confianca: Math.min(0.95, 0.6 + pontosDona * 0.07), motivo: motivos.join('; ') };
  }
  if (pontosLua >= 2 && pontosLua > pontosDona) {
    return { tipo: 'lua', confianca: Math.min(0.95, 0.6 + pontosLua * 0.07), motivo: motivos.join('; ') };
  }
  return {
    tipo: 'ambiguo',
    confianca: 0.4,
    motivo: motivos.length ? 'sinais fracos ou conflitantes: ' + motivos.join('; ') : 'sem sinal claro no contexto'
  };
}

// Classifica todas as ocorrencias de Luares/lua/luar num texto.
// contexto: { mencionouDona, citouDona, contextoRecente }
function classificarLuares(texto, contexto = {}) {
  const bruto = String(texto || '');
  const nome = nomeDona();
  const termos = [nome, ...apelidosDona(), 'luares', 'luar', 'lua']
    .map(escaparRegex)
    .join('|');
  const padrao = new RegExp('\\b(' + termos + ')\\b', 'gi');
  const ocorrencias = [];
  let m;
  while ((m = padrao.exec(bruto)) !== null) {
    // Frase que contem a ocorrencia, para os sinais nao vazarem de outra.
    const inicio = Math.max(bruto.lastIndexOf('.', m.index), bruto.lastIndexOf('\n', m.index)) + 1;
    let fim = bruto.indexOf('.', m.index);
    if (fim < 0) fim = bruto.length;
    const fraseNorm = textoUtil.normalizar(bruto.slice(inicio, fim));
    const r = classificarOcorrencia(m[1], m[1], fraseNorm, contexto, bruto.slice(inicio, fim));
    ocorrencias.push({ termo: m[1], ...r });
  }
  if (!ocorrencias.length) {
    return { temOcorrencia: false, tipo: 'nenhum', confianca: 0, motivo: '', ocorrencias, notaContexto: '' };
  }
  // O tipo geral e o da ocorrencia mais confiante; empate dona/lua = ambiguo.
  const ordenadas = [...ocorrencias].sort((a, b) => b.confianca - a.confianca);
  const topo = ordenadas[0];
  const conflito = ocorrencias.some((o) => o.tipo !== topo.tipo && o.tipo !== 'ambiguo' && o.confianca >= 0.75);
  const tipo = conflito ? 'ambiguo' : topo.tipo;
  const notaContexto = tipo === 'dona'
    ? '[' + nome + ' aqui = a dona do Jarves, a pessoa. Nao e a lua.]'
    : tipo === 'lua'
      ? '[lua/luar aqui = o astro e o clarao dele. Nao e a dona, que se chama ' + nome + '.]'
      : '[Ambiguo: nao da para saber se "' + nome + '" aqui e a dona ou a lua. ' +
        'Nao assuma que e a dona; se precisar, pergunte de forma curta ou responda neutro sem atribuir nada a ela.]';
  return {
    temOcorrencia: true,
    tipo,
    confianca: topo.confianca,
    motivo: topo.motivo,
    ocorrencias,
    notaContexto
  };
}

module.exports = { classificarLuares, nomeDona, apelidosDona };
