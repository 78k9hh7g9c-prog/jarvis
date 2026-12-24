// servicos/resumoEstudo.js
// Le e prepara conteudo de estudo a partir de link (HTML, texto puro
// ou PDF, via leituraLink) ou texto colado, sem inventar dados.

const { extrairLink, buscarParaProvar } = require('../apis/busca');
const { lerLink, htmlParaTexto, mensagemFalhaLeitura } = require('./leituraLink');

const LIMITE_TEXTO_ESTUDO = 9000;

// Texto longo: amostra distribuida (inicio, meio e fim) em vez de so
// o comeco, pra resumo de TCC/artigo nao ser so da introducao.
function amostrarTexto(texto, limite = LIMITE_TEXTO_ESTUDO) {
  const t = String(texto || '').trim();
  if (t.length <= limite) return t;
  const parte = Math.floor(limite / 3);
  const meio = Math.floor(t.length / 2 - parte / 2);
  return [
    t.slice(0, parte),
    '[... trecho do meio ...]',
    t.slice(meio, meio + parte),
    '[... trecho final ...]',
    t.slice(-parte)
  ].join('\n');
}

// Compatibilidade: leitura direta de URL agora e o lerLink completo.
async function baixarTextoUrl(link, timeoutMs = 20000, opcoes = {}) {
  const leitura = await lerLink(link, { ...opcoes, timeoutMs });
  return {
    ok: leitura.ok,
    texto: leitura.ok ? amostrarTexto(leitura.texto) : '',
    tipo: leitura.tipo,
    urlFinal: leitura.urlFinal,
    motivo: leitura.motivo
  };
}

function extrairTextoSemLink(entrada, link) {
  let texto = String(entrada || '').trim();
  if (link) texto = texto.replace(link, ' ');
  // Remove o comando de resumo pra sobrar so o texto colado (so quando
  // a entrada comeca com o comando; texto colado puro fica intacto).
  texto = texto.replace(/^\s*(jarv\w*[,:\s]+)?(resume|resumir|resuma|faz um resumo|faca um resumo|manda um resumo|quero um resumo|preciso de um resumo)\b[^.:\n]{0,40}?(?::|-|\n|$)\s*/i, ' ');
  return texto.replace(/\s+/g, ' ').trim();
}

function montarPromptResumoEstrito(baseTexto, origemRotulo) {
  return [
    'Resuma o material de estudo abaixo em portugues claro e direto.',
    'Regras estritas anti-alucinacao:',
    '1. Use APENAS informacoes presentes no texto fornecido.',
    '2. NAO invente amostra, metodo, estatistica, data, autor ou conclusao que nao estejam no texto.',
    '3. Quando um ponto nao constar no texto, escreva exatamente: Nao informado no material.',
    '4. Separe com clareza o que o estudo afirma de eventuais limitacoes declaradas.',
    'Origem: ' + origemRotulo,
    'Conteudo:',
    baseTexto
  ].join('\n');
}

async function lerEResumirEstudo(entrada, opcoes = {}) {
  const bruto = String(entrada || '').trim();
  const link = extrairLink(bruto);
  const textoColado = extrairTextoSemLink(bruto, link);
  const resumirFn = typeof opcoes.gerarResumo === 'function' ? opcoes.gerarResumo : null;
  const ler = typeof opcoes.lerLink === 'function' ? opcoes.lerLink : lerLink;

  let baseTexto = '';
  let origem = 'nenhuma';
  let aviso = '';

  if (link) {
    const leitura = await ler(link, {
      timeoutMs: opcoes.timeoutMs || 20000,
      limiteBytes: opcoes.limiteBytes,
      resolver: opcoes.resolver,
      transporte: opcoes.transporte
    });
    if (leitura.ok && leitura.texto) {
      baseTexto = amostrarTexto(leitura.texto);
      origem = 'link_' + (leitura.tipo || 'direto');
    } else {
      const trechosBusca = typeof opcoes.buscarParaProvar === 'function'
        ? await opcoes.buscarParaProvar(link, 3)
        : await buscarParaProvar(link, 3);
      if (Array.isArray(trechosBusca) && trechosBusca.length) {
        baseTexto = trechosBusca
          .map((t, i) => '[' + (i + 1) + '] ' + (t.titulo ? t.titulo + ': ' : '') + t.trecho)
          .join('\n\n');
        origem = 'busca_link';
        aviso = 'Nao foi possivel ler o link diretamente (' + leitura.motivo + '); usando apenas trechos verificados encontrados.';
      } else if (textoColado.length >= 120) {
        baseTexto = amostrarTexto(textoColado);
        origem = 'texto_colado_fallback';
        aviso = 'Nao consegui acessar o conteudo do link (' + leitura.motivo + '); resumi apenas o texto colado.';
      } else {
        return {
          ok: false,
          resumo: '',
          trechosBase: [],
          origem: 'indisponivel',
          motivo: leitura.motivo,
          aviso: mensagemFalhaLeitura(leitura.motivo)
        };
      }
    }
  } else if (textoColado.length >= 40) {
    baseTexto = amostrarTexto(textoColado);
    origem = 'texto_colado';
  } else {
    return {
      ok: false,
      resumo: '',
      trechosBase: [],
      origem: 'sem_conteudo',
      aviso: 'Manda o link do estudo ou cola o texto que voce quer resumir. 🙄'
    };
  }

  const promptEstrito = montarPromptResumoEstrito(baseTexto, link || origem);
  if (!resumirFn) {
    return { ok: true, resumo: '', trechosBase: [baseTexto], promptEstrito, origem, aviso };
  }
  const resumoGerado = await resumirFn(promptEstrito, { baseTexto, origem, link, trechosBase: [baseTexto] });
  return {
    ok: true,
    resumo: String(resumoGerado || '').trim(),
    trechosBase: [baseTexto],
    promptEstrito,
    origem,
    aviso
  };
}

module.exports = {
  LIMITE_TEXTO_ESTUDO,
  htmlParaTexto,
  baixarTextoUrl,
  amostrarTexto,
  montarPromptResumoEstrito,
  lerEResumirEstudo
};
