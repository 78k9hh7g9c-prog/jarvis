// linguagens/programacao.js
// Domínio rigoroso para programação e engenharia de software no WhatsApp.
// Aplica fonte monoespaçada (```) apenas em código e preserva o conteúdo interno.

const INSTRUCAO_PROGRAMACAO = [
  'Domínio: Programação e Código.',
  'Use blocos com fonte monoespaçada (```) APENAS para trechos ou blocos de código; mantenha explicações técnicas em texto normal.',
  'Separe o texto explicativo dos blocos de código com uma linha em branco antes de abrir e depois de fechar ```.',
  'Garanta sintaxe precisa, nomes consistentes e tratamento claro de casos de borda ou erros quando relevante.'
].join(' ');

function detectarProgramacao(texto) {
  const t = String(texto || '');
  const lower = t.toLowerCase();
  return (
    /```/.test(t) ||
    /\b(programacao|programação|javascript|typescript|nodejs|node\.js|python|java|csharp|c\+\+|golang|rust|html|css|sql|json|regex|array|objeto|endpoint|compilador|runtime|script|module\.exports|require\(|console\.log|async\s+function|function\s+\w+|const\s+\w+|let\s+\w+|var\s+\w+|def\s+\w+|class\s+\w+|return\b)\b/i.test(
      lower
    ) ||
    /=>|===|!==|\b[a-zA-Z_]\w*\s*\([^)]*\)\s*\{/.test(t)
  );
}

function pareceLinhaDeCodigo(linha) {
  const s = String(linha || '').trim();
  if (!s || s.startsWith('```')) return false;
  return (
    /^(async\s+function|function|const|let|var|def|class|return|import|export|if\s*\(|else\s*\{|else\b|for\s*\(|while\s*\(|switch\s*\(|try\s*\{|catch\s*\(|module\.exports)\b/.test(
      s
    ) ||
    /\b(console\.log|require\(|=>|===|!==)\b/.test(s) ||
    /[;{}]$/.test(s)
  );
}

function envolverCodigoSolto(texto) {
  const linhas = String(texto || '').split('\n');
  const saida = [];
  let emBloco = false;
  let buffer = [];

  const descarregar = () => {
    if (!buffer.length) return;
    saida.push('```');
    saida.push(...buffer);
    saida.push('```');
    buffer = [];
  };

  for (const linha of linhas) {
    if (/^\s*```/.test(linha)) {
      descarregar();
      emBloco = !emBloco;
      saida.push(linha);
      continue;
    }

    if (emBloco) {
      saida.push(linha);
      continue;
    }

    if (pareceLinhaDeCodigo(linha)) {
      buffer.push(linha);
    } else {
      descarregar();
      saida.push(linha);
    }
  }

  descarregar();
  return saida.join('\n');
}

function posAjuste(texto) {
  if (!texto) return '';
  let t = envolverCodigoSolto(String(texto));
  t = t.replace(/([^\n])\n```/g, '$1\n\n```');
  t = t.replace(/```\n([^\n])/g, '```\n\n$1');
  return t.replace(/\n{3,}/g, '\n\n').trim();
}

module.exports = {
  nome: 'programacao',
  instrucao: INSTRUCAO_PROGRAMACAO,
  detectar: detectarProgramacao,
  posAjuste
};
