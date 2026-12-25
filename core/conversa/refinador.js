// core/conversa/refinador.js
// Filtra ate 3 trechos, separa fatos, inferencias, lacunas e contradicoes com teto de 5000 caracteres.

const MAX_TRECHOS_REFINADOS = 3; // Limite maximo de trechos filtrados por busca
const LIMITE_TOTAL_REFINADO = 5000; // Teto maximo de caracteres do texto refinado final

const textoUtil = require('../texto'); // Normalizar/palavras-chave compartilhados

const normalizarTexto = textoUtil.normalizarTexto;

// Limpa espacos repetidos mantendo o texto sem cortes prematuros por trecho
function limparEspacos(texto) {
  return String(texto || '').replace(/\s+/g, ' ').trim(); // Colapsa espacos extras
}

// Aplica o teto total de 5000 caracteres no texto consolidado sem quebrar palavra no meio
function limitarTextoTotal(texto, limite = LIMITE_TOTAL_REFINADO) {
  const limpo = String(texto || '').trim(); // Remove sobras nas pontas
  if (!limpo) return ''; // Retorna vazio quando nao ha texto
  if (limpo.length <= limite) return limpo; // Mantem intacto se estiver dentro de 5000 caracteres
  const margem = 4; // Reserva espaco para reticencias
  const corte = limpo.slice(0, Math.max(limite - margem, 1)); // Corta dentro do teto total
  const ultimoEspaco = corte.lastIndexOf(' '); // Busca ultimo espaco para nao cortar palavra
  return (ultimoEspaco > 200 ? corte.slice(0, ultimoEspaco) : corte) + '...'; // Finaliza dentro de 5000 caracteres
}

const extrairTermosChave = textoUtil.palavrasChave;

// Normaliza um trecho recebido (objeto ou string) preservando seu conteudo
function normalizarTrecho(entrada, indice) {
  if (!entrada) return null; // Ignora entrada vazia
  if (typeof entrada === 'string') {
    const trecho = limparEspacos(entrada); // Limpa espacos do texto
    if (!trecho) return null; // Descarta string vazia
    return {
      indice: indice + 1,
      titulo: 'Trecho ' + (indice + 1),
      trecho,
      link: ''
    }; // Padroniza trecho textual
  }
  const titulo = limparEspacos(entrada.titulo) || ('Fonte ' + (indice + 1)); // Preserva titulo quando existir
  const trecho = limparEspacos(entrada.trecho || entrada.conteudo || entrada.content || entrada.texto || ''); // Extrai conteudo completo
  const link = String(entrada.link || entrada.url || '').trim(); // Preserva URL verificada
  if (!trecho) return null; // Descarta item sem texto util
  return {
    indice: indice + 1,
    titulo,
    trecho,
    link
  }; // Retorna trecho normalizado
}

// Calcula quantos termos-chave da pergunta aparecem no trecho
function calcularRelevancia(item, termosChave) {
  if (!termosChave.length) return 1; // Sem termos filtrados, mantem ordem original
  const alvo = normalizarTexto((item.titulo || '') + ' ' + (item.trecho || '')); // Junta titulo e trecho para busca
  let pontos = 0; // Contador de termos encontrados
  for (const termo of termosChave) {
    if (alvo.includes(termo)) pontos += 1; // Soma correspondencia exata do termo
  }
  return pontos; // Retorna pontuacao de aderencia
}

// Separa frases literais do texto de trechos com linguagem condicional, estimada ou especulativa
function separarFatosEInferencias(trecho) {
  const frases = String(trecho || '')
    .split(/(?<=[.!?])\s+/)
    .map((f) => limparEspacos(f))
    .filter((f) => f.length >= 15); // Quebra em sentencas legiveis

  const fatosLiterais = []; // Afirmacoes diretas presentes no material
  const inferencias = []; // Trechos condicionais, estimados ou especulativos
  const padraoInferencia = /\b(pode ser|podem ser|sugere|sugerem|indica que|aponta que|provavel|provavelmente|estimativa|estimado|hipotese|especul|talvez|potencial|tende a)\b/i; // Marcadores de inferencia ou estimativa

  for (const frase of frases) {
    const norm = normalizarTexto(frase); // Normaliza frase para checagem
    if (padraoInferencia.test(norm)) {
      if (!inferencias.includes(frase)) inferencias.push(frase); // Registra inferencia ou estimativa do material
    } else if (!fatosLiterais.includes(frase)) {
      fatosLiterais.push(frase); // Registra afirmacao literal
    }
  }

  return { fatosLiterais, inferencias }; // Devolve separacao limpa
}

// Detecta e explica contradicoes apenas quando ha sobreposicao tematica forte entre os trechos
function detectarContradicoes(trechos) {
  const contradicoes = []; // Lista de choques encontrados entre trechos
  if (!Array.isArray(trechos) || trechos.length < 2) return contradicoes; // Exige ao menos dois trechos para comparar

  for (let i = 0; i < trechos.length; i++) {
    for (let j = i + 1; j < trechos.length; j++) {
      const a = trechos[i]; // Primeiro trecho da comparacao
      const b = trechos[j]; // Segundo trecho da comparacao
      const normA = normalizarTexto(a.trecho); // Texto normalizado A
      const normB = normalizarTexto(b.trecho); // Texto normalizado B

      const anosA = [...new Set((normA.match(/\b(?:19|20)\d{2}\b/g) || []))]; // Anos citados no trecho A
      const anosB = [...new Set((normB.match(/\b(?:19|20)\d{2}\b/g) || []))]; // Anos citados no trecho B
      const termosA = extrairTermosChave(a.trecho); // Termos tematicos relevantes de A
      const termosComuns = termosA.filter((t) => normB.includes(t)); // Sobreposicao tematica real entre A e B

      if (anosA.length && anosB.length && termosComuns.length >= 3) {
        const choqueAno = anosA.some((ano) => !anosB.includes(ano)) && anosB.some((ano) => !anosA.includes(ano)); // Verifica divergencia de anos
        if (choqueAno) {
          const explicacao = 'Trecho ' + a.indice + ' (' + a.titulo + ') cita ano(s) [' + anosA.join(', ') + '] enquanto Trecho ' + b.indice + ' (' + b.titulo + ') cita ano(s) [' + anosB.join(', ') + '] sobre os mesmos termos (' + termosComuns.slice(0, 4).join(', ') + ').'; // Explica divergencia temporal
          if (!contradicoes.includes(explicacao)) contradicoes.push(explicacao); // Registra contradicao de data/ano
        }
      }

      const negaA = /\b(nao e|nao sao|nao ha|nao existe|nao ocorre|falso|incorreto|descarta)\b/.test(normA); // Verifica negacao direta em A
      const negaB = /\b(nao e|nao sao|nao ha|nao existe|nao ocorre|falso|incorreto|descarta)\b/.test(normB); // Verifica negacao direta em B
      if (negaA !== negaB && termosComuns.length >= 4) {
        const explicacaoNeg = 'Ha tensao de afirmacao/negacao entre Trecho ' + a.indice + ' (' + a.titulo + ') e Trecho ' + b.indice + ' (' + b.titulo + ') envolvendo ' + termosComuns.slice(0, 4).join(', ') + '; verificar o contexto exato de cada fonte.'; // Explica o choque de afirmacao vs negacao
        if (!contradicoes.includes(explicacaoNeg)) contradicoes.push(explicacaoNeg); // Registra contradicao textual
      }
    }
  }

  return contradicoes; // Retorna explicacoes objetivas das contradicoes
}

// Aponta lacunas objetivas quando os trechos nao trazem dados cobrados pela consulta
function identificarLacunas(consulta, trechos, contradicoes = [], termosChave = []) {
  const lacunas = []; // Lista de pontos nao confirmados no material
  const qNorm = normalizarTexto(consulta); // Consulta normalizada
  const baseNorm = normalizarTexto(trechos.map((t) => t.trecho).join(' ')); // Todo o conteudo dos trechos filtrados

  if (!trechos.length) {
    lacunas.push('Nao ha base suficiente nos trechos para confirmar o que foi pedido.'); // Lacuna quando nao ha material
    return lacunas; // Encerra checagem
  }

  if (contradicoes.length) {
    lacunas.push('Existem contradicoes entre trechos que exigem cautela antes de concluir.'); // Registra impacto das contradicoes
  }

  const ausentes = termosChave.filter((t) => !baseNorm.includes(t));
  if (ausentes.length) {
    lacunas.push('Termos da consulta nao encontrados literalmente nos trechos: ' + ausentes.slice(0, 5).join(', ') + '.'); // Sinaliza termos ausentes na base
  }

  if (/\b(data|quando|ano|prazo|cronograma)\b/.test(qNorm) && !/\b(19|20)\d{2}\b/.test(baseNorm)) {
    lacunas.push('Ano ou data especifica nao consta nos trechos.'); // Lacuna de tempo
  }
  if (/\b(preco|valor|custo|taxa|porcentagem|percentual|numero|quantidade)\b/.test(qNorm) && !/\d/.test(baseNorm)) {
    lacunas.push('Valores numericos ou metricas especificas nao aparecem nos trechos.'); // Lacuna numerica
  }
  if (/\b(autor|autoria|quem escreveu|quem publicou|fonte oficial)\b/.test(qNorm) && !baseNorm.includes('autor') && !trechos.some((t) => t.link)) {
    lacunas.push('Autoria ou link de fonte primaria nao esta explicito nos trechos.'); // Lacuna de autoria/fonte
  }

  return lacunas; // Retorna lacunas detectadas sem preencher no chute
}

// Monta o texto estruturado respeitando o teto total de 5000 caracteres
function formatarSaidaRefinada(consulta, trechos, fatos, inferencias, contradicoes, lacunas, classificacao = false) {
  const linhas = [
    'Consulta: ' + limparEspacos(consulta),
    'Fatos no material:'
  ]; // Cabecalho de fatos

  if (fatos.length) {
    for (const f of fatos) linhas.push('- ' + f); // Lista cada fato literal
  } else {
    linhas.push('- Nenhum fato isolado alem dos trechos listados abaixo.'); // Registra ausencia de frase isolada
  }

  linhas.push('Trechos filtrados:'); // Secao de trechos
  for (const t of trechos) {
    const sufixoLink = t.link ? ' [' + t.link + ']' : ''; // Acrescenta fonte quando disponivel
    linhas.push(t.indice + '. ' + t.titulo + sufixoLink + ': ' + t.trecho); // Exibe trecho
  }

  if (classificacao) {
    linhas.push('Regra de lista/classificacao: cite SOMENTE item que aparece ' +
      'literalmente nos trechos acima; item sem suporte na fonte corta, ' +
      'nao complete a lista de memoria nem por semelhanca (ex.: raca de ' +
      'outro grupo nao entra). Se a fonte nao listar item, diga que nao ' +
      'confirmou a lista.'); // Cada item precisa de suporte
  }

  linhas.push('Contradicoes identificadas e explicacao:'); // Secao de contradicoes
  if (contradicoes.length) {
    for (const c of contradicoes) linhas.push('- ' + c); // Lista contradicoes e suas explicacoes
  } else {
    linhas.push('- Nenhuma contradicao evidente entre os trechos filtrados.'); // Registra ausencia de choque claro
  }

  linhas.push('Inferencias ou estimativas citadas no material:'); // Secao de inferencias
  if (inferencias.length) {
    for (const inf of inferencias) linhas.push('- ' + inf); // Lista trechos condicionais/estimados
  } else {
    linhas.push('- Nenhuma inferencia ou estimativa explicita destacada.'); // Indica ausencia no material
  }

  linhas.push('Lacunas (nao confirmado no material):'); // Secao de lacunas
  if (lacunas.length) {
    for (const lac of lacunas) linhas.push('- ' + lac); // Lista pontos ausentes
  } else {
    linhas.push('- Nenhuma lacuna especifica apontada; nao inventar dados fora do texto.'); // Reforco contra extrapolacao
  }

  return limitarTextoTotal(linhas.join('\n'), LIMITE_TOTAL_REFINADO); // Aplica limite maximo de 5000 caracteres
}

// Refina ate 3 trechos filtrando relevancia e separando fatos, inferencias, contradicoes e lacunas
async function refinarTrechos(consulta, trechosBrutos, opcoes = {}) {
  const maxItens = Math.min(Math.max(Number(opcoes.maxTrechos) || MAX_TRECHOS_REFINADOS, 1), MAX_TRECHOS_REFINADOS); // Garante teto de 3 trechos
  // Lista/classificacao: termo generico ("racas", "quais") nao e
  // relevancia; o termo central ("molossos") e que precisa estar
  // na base, senao fonte boa com a lista e recusada por vocabulario.
  const genericasClassificacao = new Set(['racas','raca','tipos','tipo','grupos','grupo','especies','familias','categorias','classes','exemplos','exemplo','quais','classificacao']);
  const termosChave = extrairTermosChave(consulta)
    .filter((t) => !textoUtil.ehPerguntaClassificacao(consulta) ||
      !genericasClassificacao.has(t)); // Termos principais da consulta
  const normalizados = (Array.isArray(trechosBrutos) ? trechosBrutos : [])
    .map((item, idx) => normalizarTrecho(item, idx))
    .filter(Boolean); // Normaliza entradas

  if (!normalizados.length) {
    const contradicoes = []; // Sem trechos para comparar contradicoes
    const lacunas = identificarLacunas(consulta, [], contradicoes, termosChave); // Registra falta de base
    return {
      ok: false,
      semBase: true,
      trechos: [],
      fatos: [],
      inferencias: [],
      contradicoes,
      lacunas,
      texto: formatarSaidaRefinada(consulta, [], [], [], contradicoes, lacunas)
    }; // Retorna estrutura sinalizando ausencia de base
  }

  const ordenados = normalizados
    .map((item, posOriginal) => ({
      item,
      score: calcularRelevancia(item, termosChave),
      posOriginal
    }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score; // Prioriza maior aderencia aos termos da pergunta
      return a.posOriginal - b.posOriginal; // Mantem ordem original em empate
    }); // Ordena trechos por relevancia

  // Relevancia minima: trecho que mal encosta na pergunta nao e
  // base. Sem isso, Wikipedia sempre consultada devolve verbete
  // vizinho ("jogo de ontem do time azul" -> Portuguesa) e a
  // factual gera sem base de verdade em vez de recusar honesto.
  // Melhor trecho precisa encostar de verdade: 2+ termos-chave
  // (1 so em consulta de 1-2 termos). Metade seria rigor demais
  // pra consulta enriquecida com fio, que traz termo a mais.
  const minimoRelevancia = termosChave.length <= 2
    ? termosChave.length : 2;
  if (termosChave.length && (!ordenados.length ||
      ordenados[0].score < minimoRelevancia)) {
    const contradicoes = [];
    const lacunas = identificarLacunas(consulta, [], contradicoes, termosChave);
    return {
      ok: false,
      semBase: true,
      trechos: [],
      fatos: [],
      inferencias: [],
      contradicoes,
      lacunas,
      texto: formatarSaidaRefinada(consulta, [], [], [], contradicoes, lacunas)
    };
  }

  // Pergunta temporal ("jogo de ontem", "hoje") com trecho sem
  // nenhum marcador de tempo nao e base: verbete enciclopedico
  // vizinho nao responde o que aconteceu ontem.
  const temporais = termosChave.filter((t) =>
    ['ontem', 'amanha'].includes(t)); // hoje/agora sao enchimento comum
  if (temporais.length && ordenados.length) {
    const melhor = normalizarTexto(
      (ordenados[0].item.titulo || '') + ' ' + (ordenados[0].item.trecho || ''));
    if (!temporais.some((t) => melhor.includes(t))) {
      const contradicoes = [];
      const lacunas = identificarLacunas(consulta, [], contradicoes, termosChave);
      return {
        ok: false,
        semBase: true,
        trechos: [],
        fatos: [],
        inferencias: [],
        contradicoes,
        lacunas,
        texto: formatarSaidaRefinada(consulta, [], [], [], contradicoes, lacunas)
      };
    }
  }

  const selecionados = ordenados
    .filter((entry, idx) => idx === 0 || entry.score >= minimoRelevancia)
    .slice(0, maxItens)
    .map((entry, i) => ({
      indice: i + 1,
      titulo: entry.item.titulo,
      trecho: entry.item.trecho,
      link: entry.item.link,
      score: entry.score
    })); // Seleciona ate 3 trechos mais aderentes

  const fatos = []; // Fatos literais consolidados
  const inferencias = []; // Inferencias/estimativas consolidadas

  for (const t of selecionados) {
    const sep = separarFatosEInferencias(t.trecho); // Separa frases por nivel no texto
    for (const f of sep.fatosLiterais) {
      if (!fatos.includes(f)) fatos.push(f); // Evita repeticao
    }
    for (const inf of sep.inferencias) {
      if (!inferencias.includes(inf)) inferencias.push(inf); // Evita repeticao
    }
  }

  const contradicoes = detectarContradicoes(selecionados); // Identifica e explica choques entre trechos
  const lacunas = identificarLacunas(consulta, selecionados, contradicoes, termosChave); // Detecta lacunas frente ao pedido
  const classificacao = textoUtil.ehPerguntaClassificacao(consulta);
  if (classificacao) lacunas.push('Lista/classificacao: so item com suporte literal nos trechos; item sem suporte corta.');
  const texto = formatarSaidaRefinada(consulta, selecionados, fatos, inferencias, contradicoes, lacunas, classificacao); // Monta texto estruturado limitado a 5000 chars

  return {
    ok: true,
    semBase: false,
    trechos: selecionados,
    fatos,
    inferencias,
    contradicoes,
    lacunas,
    classificacao,
    texto
  }; // Devolve resultado refinado para o respondedor
}

module.exports = {
  MAX_TRECHOS_REFINADOS,
  LIMITE_TOTAL_REFINADO,
  refinarTrechos
};
