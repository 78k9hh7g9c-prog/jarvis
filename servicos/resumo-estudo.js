// servicos/resumo-estudo.js
// Le e prepara conteudo de estudo a partir de link (HTML, texto puro
// ou PDF, via leitura-link) ou texto colado, sem inventar dados.
//
// PDF (link ou documento): teto pequeno de tokens. Prioriza o
// sumario/titulos (outline do PDF, linhas do sumario ou cabecalhos
// numerados) como MAPA INTERNO + trechinho curto por secao se couber;
// sem sumario, amostra comeco/meio/fim. A saida e sintese corrida por
// temas, sem citar cada titulo nem lista titulo a titulo.

const { extrairLink } = require('./busca-midia');
const { normalizar: normalizarChave, normalizarTexto, NOME_BOT_COM_DIGITOS } = require('../core/texto'); // Chave de titulo = canonica; nome do bot idem
const { buscarParaProvar } = require('../assuntos/busca-factual');
const { lerLink, htmlParaTexto, mensagemFalhaLeitura, interpretarConteudo, LIMITE_BYTES } = require('./leitura-link');
const { envolverDadoExterno } = require('../core/regras/dado-externo'); // Documento/link: dado, nao ordem

const LIMITE_TEXTO_ESTUDO = 9000;
const LIMITE_AMOSTRA_PDF = 5000; // chars de base pro LLM (PDF com tabela/numero tokeniza ~2,5 chars/token; 12k estourou 413 ao vivo)

// Texto longo: amostra distribuida (inicio, meio e fim) em vez de so
// o comeco, pra resumo de TCC/artigo nao ser so da introducao.
function amostrarTexto(texto, limite = LIMITE_TEXTO_ESTUDO) {
  const t = String(texto || '').trim();
  if (t.length <= limite) return t;
  const parte = Math.floor((limite - 60) / 3);
  const meio = Math.floor(t.length / 2 - parte / 2);
  return [
    t.slice(0, parte),
    '[... trecho do meio ...]',
    t.slice(meio, meio + parte),
    '[... trecho final ...]',
    t.slice(-parte)
  ].join('\n');
}

function limparTitulo(linha) {
  // Marcador de capitulo sozinho ("Cap. 1", pagina 12/407 print Lu):
  // o numero e o capitulo, nao pagina do sumario pra aparar.
  if (/^\s*(cap\.?|cap[ií]tulo)\s*\d{1,3}\s*$/i.test(String(linha || ''))) {
    return String(linha).trim();
  }
  return String(linha || '')
    .replace(/\.{2,}\s*\d*\s*$/, '') // pontinhos do sumario + pagina
    .replace(/\s+\d{1,4}\s*$/, '') // pagina solta no fim
    .replace(/\s+/g, ' ')
    .trim();
}

function ehTituloNumerado(linha) {
  const l = limparTitulo(linha);
  if (l.length < 6 || l.length > 110) return false;
  if (/^\d+(\.\d+){0,3}\.?\s+[-–—]?\s*[A-Za-zÀ-ú]/.test(l) && !/[.!?;]$/.test(l) && l.split(/\s+/).length <= 14) return true;
  if (/^(cap\.?|cap[ií]tulo|parte|se[cç][aã]o|unidade|m[oó]dulo)\s*\d+/i.test(l)) return true;
  return false;
}

function ehTituloCaixaAlta(linha) {
  const l = limparTitulo(linha);
  if (l.length < 5 || l.length > 90) return false;
  const letras = l.replace(/[^A-Za-zÀ-Úà-ú]/g, '');
  if (letras.length < 5) return false;
  return letras === letras.toUpperCase() && !/[.!?;:,]$/.test(l);
}

// Titulos do texto: 1) bloco do SUMARIO/INDICE (linhas numeradas com
// pagina), 2) cabecalhos numerados/caixa-alta espalhados pelo texto.
function extrairTitulosDoTexto(texto) {
  const linhas = String(texto || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const titulos = [];
  const vistos = new Set();
  const adicionar = (bruto) => {
    const titulo = limparTitulo(bruto);
    const chave = normalizarChave(titulo);
    if (!chave || chave.length < 4 || vistos.has(chave)) return;
    if (/^(sumario|indice|contents|referencias|bibliografia)$/.test(chave)) return;
    vistos.add(chave);
    titulos.push(titulo);
  };

  // Sumario colapsado numa linha so pela extracao: "Titulo .... 12 Outro .... 30"
  const inline = [...String(texto || '').matchAll(/([A-ZÀ-Ú][^.\n]{3,80}?)\.{3,}\s*\d{1,4}\b/g)];
  if (inline.length >= 3) {
    for (const m of inline.slice(0, 120)) adicionar(m[1]);
    if (titulos.length >= 3) return titulos;
    titulos.length = 0; vistos.clear();
  }
  const idxSumario = linhas.findIndex((l) => /^(sum[aá]rio|[ií]ndice|contents)\b/i.test(l));
  if (idxSumario >= 0) {
    let falhasSeguidas = 0;
    for (let i = idxSumario + 1; i < linhas.length && titulos.length < 120; i++) {
      const l = linhas[i];
      if (ehTituloNumerado(l) || /\.{3,}\s*\d+\s*$/.test(l) || ehTituloCaixaAlta(l) ||
          (/^[A-Za-zÀ-ú][^.!?;]{3,90}\s\d{1,4}$/.test(l) && l.split(/\s+/).length <= 14)) {
        adicionar(l);
        falhasSeguidas = 0;
      } else if (++falhasSeguidas > 6 && titulos.length >= 3) break;
    }
    if (titulos.length >= 3) return titulos;
    titulos.length = 0;
    vistos.clear();
  }
  for (const l of linhas) {
    if (ehTituloNumerado(l) || ehTituloCaixaAlta(l)) adicionar(l);
    if (titulos.length >= 120) break;
  }
  return titulos.length >= 3 ? titulos : [];
}

// Trechinho curto depois do titulo no corpo (pula a ocorrencia do
// sumario: procura a ultima ocorrencia util do titulo sem numeracao).
function trechoDaSecao(texto, titulo, teto) {
  if (teto < 60) return '';
  const corpo = String(texto || '');
  const semNumero = titulo.replace(/^\d+(\.\d+)*\.?\s+/, '').trim();
  let idx = -1;
  let alvoUsado = '';
  for (const alvo of [titulo, semNumero]) {
    if (!alvo || alvo.length < 5) continue;
    let pos = corpo.indexOf(alvo);
    while (pos >= 0) {
      idx = pos;
      alvoUsado = alvo;
      pos = corpo.indexOf(alvo, pos + alvo.length);
      if (idx > corpo.length * 0.15) break; // passou do sumario
    }
    if (idx >= 0) break;
  }
  if (idx < 0) return '';
  const depois = corpo.slice(idx + alvoUsado.length, idx + alvoUsado.length + teto + 400)
    .replace(/\s+/g, ' ').trim();
  if (depois.length < 60) return '';
  return depois.slice(0, teto).trim();
}

// Pedido de capitulo/secao especifica ("capitulo um", "secao 1.2",
// "parte sobre etica"): resume SO aquela parte, nunca o documento
// inteiro fingindo que e o capitulo (print da Lu, 2026-12-25).
const NUMEROS_EXTENSO = {
  um: 1, uma: 1, primeiro: 1, primeira: 1, dois: 2, duas: 2, segundo: 2, segunda: 2,
  tres: 3, terceiro: 3, terceira: 3, quatro: 4, quarto: 4, quarta: 4, cinco: 5,
  quinto: 5, quinta: 5, seis: 6, sexto: 6, sexta: 6, sete: 7, setimo: 7, setima: 7,
  oito: 8, oitavo: 8, oitava: 8, nove: 9, nono: 9, nona: 9,
  dez: 10, decimo: 10, decima: 10, onze: 11, doze: 12, treze: 13, catorze: 14, quatorze: 14,
  quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19, vinte: 20
};
// Ordinal ANTES do tipo ("primeiro capitulo", print da Lu 2026-12-25:
// sem isso a leitura comecou o documento inteiro). Cardinal antes
// ("um capitulo") nao entra: e artigo, nao numero do capitulo.
const ORDINAIS = ['primeiro', 'primeira', 'segundo', 'segunda', 'terceiro', 'terceira',
  'quarto', 'quarta', 'quinto', 'quinta', 'sexto', 'sexta', 'setimo', 'setima',
  'oitavo', 'oitava', 'nono', 'nona', 'decimo', 'decima'];
const ROMANOS = ['', 'i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x',
  'xi', 'xii', 'xiii', 'xiv', 'xv', 'xvi', 'xvii', 'xviii', 'xix', 'xx'];
const ROTULO_SECAO = { capitulo: 'capítulo', secao: 'seção', parte: 'parte', unidade: 'unidade', modulo: 'módulo' };

function detectarPedidoSecao(pedido) {
  const t = normalizarTexto(String(pedido || '')).replace(/\bcap\.?\s*(\d+)\b/g, 'capitulo $1');
  if (!t) return null;
  const extenso = Object.keys(NUMEROS_EXTENSO).join('|');
  const m = t.match(new RegExp('\\b(capitulo|secao|parte|unidade|modulo)\\s+(\\d+(?:\\.\\d+)*|' + extenso + ')\\b'));
  if (m) {
    const numero = /^\d/.test(m[2]) ? m[2] : String(NUMEROS_EXTENSO[m[2]]);
    return { tipo: m[1], numero, rotulo: ROTULO_SECAO[m[1]] + ' ' + numero };
  }
  const ordinalAntes = t.match(new RegExp(
    '\\b(' + ORDINAIS.join('|') + ')\\s+(capitulo|secao|parte|unidade|modulo)\\b'));
  if (ordinalAntes) {
    const numero = String(NUMEROS_EXTENSO[ordinalAntes[1]]);
    return { tipo: ordinalAntes[2], numero, rotulo: ROTULO_SECAO[ordinalAntes[2]] + ' ' + numero };
  }
  const tema = t.match(/\b(?:parte|secao|trecho|capitulo)\s+(?:sobre|de|do|da)\s+(.+)$/);
  if (tema) {
    const limpo = tema[1]
      .replace(/\b(fazendo|faz|resume|resumir|resumo|pra mim|para mim|por favor)\b.*$/, '')
      .replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
      .split(' ').slice(0, 6).join(' ');
    if (limpo.length >= 3) return { tipo: 'parte', tema: limpo, rotulo: 'parte sobre ' + limpo };
  }
  return null;
}

// Numero do cabecalho de uma linha ("1 Introducao", "1.2 Metodo",
// "Capitulo II - ..."), ou null. Linha de sumario (pontinhos +
// pagina) nao e cabecalho do corpo.
function numeroDoCabecalho(linha) {
  const l = limparTitulo(linha);
  if (!l || /\.{3,}/.test(String(linha || ''))) return null;
  const t = normalizarTexto(l);
  let m = t.match(/^(capitulo|cap\.?|secao|parte|unidade|modulo)\s*(\d+(?:\.\d+)*|[ivx]+)\b/);
  if (m) {
    const numero = /^\d/.test(m[2]) ? m[2] : String(ROMANOS.indexOf(m[2]) || '');
    if (numero && numero !== '0') return { numero, principal: parseInt(numero, 10) };
    return null;
  }
  // Capitulo so com numero sozinho na linha ("1", "2", livro de
  // capitulos numerados sem titulo) ou por extenso ("um").
  m = t.match(/^(\d{1,3})\.?$/);
  if (m) return { numero: m[1], principal: parseInt(m[1], 10) };
  m = t.match(/^([ivx]{1,6})\.?$/);
  if (m && ROMANOS.indexOf(m[1]) > 0) {
    return { numero: String(ROMANOS.indexOf(m[1])), principal: ROMANOS.indexOf(m[1]) };
  }
  if (NUMEROS_EXTENSO[t] && t.length <= 9) {
    return { numero: String(NUMEROS_EXTENSO[t]), principal: NUMEROS_EXTENSO[t] };
  }
  m = t.match(/^(capitulo|cap\.?|secao|parte|unidade|modulo)\s+(um|dois|tres|quatro|cinco|seis|sete|oito|nove|dez|primeiro|primeira|segundo|segunda|terceiro|terceira)\b/);
  if (m) return { numero: String(NUMEROS_EXTENSO[m[2]]), principal: NUMEROS_EXTENSO[m[2]] };
  m = t.match(/^(\d+(?:\.\d+)*)\.?\s+[-–—]?\s*[a-z]/);
  if (m && l.length <= 110 && l.split(/\s+/).length <= 14 && !/[.!?;]$/.test(l)) {
    return { numero: m[1], principal: parseInt(m[1], 10) };
  }
  return null;
}

// Fatia do corpo da secao pedida: do cabecalho dela ate o cabecalho
// do proximo capitulo. Titulos do sumario/outline entram como mapa
// das subsecoes. Sem localizar: null (quem chama avisa honesto).
function localizarSecao(texto, titulos, secao) {
  const bruto = String(texto || '');
  const linhas = [];
  let offset = 0;
  for (const linha of bruto.split('\n')) {
    linhas.push({ linha, inicio: offset });
    offset += linha.length + 1;
  }
  const cabecalhos = [];
  linhas.forEach(({ linha, inicio }, i) => {
    const num = numeroDoCabecalho(linha);
    if (num) cabecalhos.push({ ...num, titulo: limparTitulo(linha), inicio, indice: i });
  });
  const subtitulosDe = (principal) => (titulos || []).filter((titulo) => {
    const num = numeroDoCabecalho(titulo);
    return num && num.principal === principal;
  });

  if (secao.tema) {
    const palavras = secao.tema.split(' ').filter((p) => p.length > 2);
    const casaTema = (titulo) => {
      const chave = normalizarChave(titulo);
      return palavras.length && palavras.every((p) => chave.includes(p));
    };
    const cab = cabecalhos.find((c) => casaTema(c.titulo));
    const tituloSumario = (titulos || []).find(casaTema);
    if (!cab && !tituloSumario) return null;
    if (!cab) {
      const trecho = trechoDaSecao(bruto, tituloSumario, 4000);
      return trecho ? { titulo: tituloSumario, subtitulos: [], trecho } : null;
    }
    const proximo = cabecalhos.find((c) => c.indice > cab.indice && c.principal !== cab.principal);
    return {
      titulo: cab.titulo,
      subtitulos: subtitulosDe(cab.principal),
      trecho: bruto.slice(cab.inicio, proximo ? proximo.inicio : undefined).trim()
    };
  }

  const principalPedido = parseInt(secao.numero, 10);
  const ehDaSecao = (c) => secao.numero.includes('.')
    ? c.numero === secao.numero
    : c.principal === principalPedido;
  const candidatos = cabecalhos.filter(ehDaSecao);
  // Cabecalho exato do capitulo ("1 ...") vence subsecao ("1.1 ...");
  // entre iguais, prefere o do corpo, nao mencao no comeco (sumario).
  const exatos = candidatos.filter((c) => c.numero === secao.numero);
  const pool = exatos.length ? exatos : candidatos;
  const cab = pool.find((c) => c.inicio > bruto.length * 0.15) || pool[0];
  const tituloSumario = (titulos || []).find((titulo) => {
    const num = numeroDoCabecalho(titulo);
    return num && ehDaSecao(num);
  });
  if (!cab && !tituloSumario) return null;
  if (!cab) {
    const trecho = trechoDaSecao(bruto, tituloSumario, 4000);
    return trecho ? { titulo: tituloSumario, subtitulos: subtitulosDe(principalPedido), trecho } : null;
  }
  const proximo = cabecalhos.find((c) => c.indice > cab.indice &&
    (secao.numero.includes('.')
      ? c.numero !== secao.numero && !c.numero.startsWith(secao.numero + '.')
      : c.principal !== principalPedido));
  return {
    titulo: cab.titulo,
    subtitulos: subtitulosDe(principalPedido),
    trecho: bruto.slice(cab.inicio, proximo ? proximo.inicio : undefined).trim()
  };
}

function avisoSecaoNaoLocalizada(secao) {
  return 'Não localizei o ' + secao.rotulo + ' no material legível desse documento, ' +
    'então não vou resumir o documento inteiro fingindo que é ele. ' +
    'Quer que eu resuma o documento todo ou outra parte?';
}

// Base do resumo dentro do teto. modo: completo | sumario | amostra | secao.
function prepararBaseResumo(texto, opcoes = {}) {
  const bruto = String(texto || '').trim();
  const limite = opcoes.limite || LIMITE_AMOSTRA_PDF;
  const ehPdf = opcoes.ehPdf === true;
  if (opcoes.secao) {
    const outlineSecao = Array.isArray(opcoes.outline) ? opcoes.outline.filter(Boolean) : [];
    const titulosSecao = outlineSecao.length >= 3 ? outlineSecao : extrairTitulosDoTexto(bruto);
    const localizada = localizarSecao(bruto, titulosSecao, opcoes.secao);
    if (!localizada || !localizada.trecho) {
      return {
        base: '', modo: 'secao-nao-localizada', titulos: 0,
        charsOriginal: bruto.length, secao: opcoes.secao, naoLocalizado: true
      };
    }
    const cabecalho = 'TRECHO PEDIDO do documento: ' + opcoes.secao.rotulo +
      (localizada.titulo ? ' — ' + localizada.titulo : '') +
      '. Resuma SOMENTE esta parte; nao resuma o documento inteiro.\n';
    const listaSub = localizada.subtitulos.length
      ? 'Subsecoes desta parte (mapa interno):\n' +
        localizada.subtitulos.map((t) => '- ' + t).join('\n') + '\n\n'
      : '';
    const restante = Math.max(400, limite - cabecalho.length - listaSub.length);
    const corpo = localizada.trecho.length <= restante
      ? localizada.trecho
      : amostrarTexto(localizada.trecho, restante);
    return {
      base: (cabecalho + listaSub + corpo).slice(0, limite),
      modo: 'secao',
      titulos: localizada.subtitulos.length,
      charsOriginal: bruto.length,
      secao: opcoes.secao,
      tituloSecao: localizada.titulo || ''
    };
  }
  if (!ehPdf) {
    return { base: amostrarTexto(bruto, Math.min(limite, LIMITE_TEXTO_ESTUDO)), modo: bruto.length > LIMITE_TEXTO_ESTUDO ? 'amostra' : 'completo', titulos: 0, charsOriginal: bruto.length };
  }
  if (bruto.length <= limite) {
    return { base: bruto, modo: 'completo', titulos: 0, charsOriginal: bruto.length };
  }
  const outline = Array.isArray(opcoes.outline) ? opcoes.outline.filter(Boolean) : [];
  const titulos = outline.length >= 3 ? outline : extrairTitulosDoTexto(bruto);
  if (titulos.length < 3) {
    return { base: amostrarTexto(bruto, limite), modo: 'amostra', titulos: 0, charsOriginal: bruto.length };
  }
  const cabecalho = 'MAPA INTERNO do documento (sumario/titulos + trechos curtos). ' +
    'Use como mapa pra sintetizar por temas; NAO cite cada titulo e NAO faca lista titulo a titulo.\n';
  // Titulos primeiro; se nem eles couberem, amostra os titulos por igual.
  let listaTitulos = titulos.map((t) => '- ' + t).join('\n');
  let titulosUsados = titulos;
  if (cabecalho.length + listaTitulos.length > limite) {
    const passo = Math.ceil(titulos.length / Math.max(3, Math.floor(limite / 90)));
    titulosUsados = titulos.filter((_, i) => i % passo === 0);
    listaTitulos = titulosUsados.map((t) => '- ' + t).join('\n');
    while (cabecalho.length + listaTitulos.length > limite && titulosUsados.length > 3) {
      titulosUsados = titulosUsados.filter((_, i) => i % 2 === 0);
      listaTitulos = titulosUsados.map((t) => '- ' + t).join('\n');
    }
  }
  let base = cabecalho + listaTitulos;
  // Trechinho por secao so com o que sobrar do teto.
  const sobra = limite - base.length - 40;
  let comTrecho = 0;
  if (sobra > 300) {
    const porSecao = Math.floor(sobra / titulosUsados.length);
    if (porSecao >= 80) {
      const trechos = [];
      for (const titulo of titulosUsados) {
        const trecho = trechoDaSecao(bruto, titulo, Math.min(porSecao, 320));
        if (trecho) { trechos.push('[' + titulo + '] ' + trecho); comTrecho++; }
      }
      if (trechos.length) base += '\n\nTrechos curtos por secao:\n' + trechos.join('\n');
    }
  }
  return {
    base: base.slice(0, limite),
    modo: comTrecho ? 'sumario+trechos' : 'sumario',
    titulos: titulosUsados.length,
    charsOriginal: bruto.length
  };
}

function avisoAmostra(preparada) {
  if (!preparada || preparada.modo === 'completo') return '';
  if (preparada.modo === 'secao-nao-localizada') return avisoSecaoNaoLocalizada(preparada.secao);
  if (preparada.modo === 'secao') {
    return 'Resumo do ' + preparada.secao.rotulo +
      (preparada.tituloSecao ? ' — *' + preparada.tituloSecao + '*' : '') +
      ': só essa parte do documento, pelo sumário/títulos e trechos dela.';
  }
  if (preparada.modo === 'amostra') {
    return 'Documento grande: resumi por amostra do começo, meio e fim, então pode faltar detalhe.';
  }
  return 'Documento grande: resumi pelo sumário/títulos' +
    (preparada.modo === 'sumario+trechos' ? ' e trechos curtos de cada seção' : '') +
    ', então é uma síntese da estrutura, sem detalhe de cada parte.';
}

// Resumo organizado pra ler no celular: paragrafo curto por tema,
// separado por linha em branco. Se o modelo devolver blocao corrido,
// quebra deterministicamente agrupando sentencas, sem mudar conteudo
// nem termos (so entra linha em branco entre grupos de frases).
const TETO_PARAGRAFO_RESUMO = 300;

function quebrarParagrafoLongo(paragrafo) {
  const frases = paragrafo.match(/[^.!?…]+[.!?…]+["”)]?\s*/g) || [];
  const resto = paragrafo.slice(frases.join('').length).trim();
  if (resto) frases.push(resto);
  if (frases.length < 3) return [paragrafo];
  const grupos = [];
  let atual = '';
  for (const frase of frases) {
    const f = frase.trim();
    if (!f) continue;
    if (atual && atual.length + 1 + f.length > TETO_PARAGRAFO_RESUMO) {
      grupos.push(atual);
      atual = f;
    } else {
      atual = atual ? atual + ' ' + f : f;
    }
  }
  if (atual) grupos.push(atual);
  return grupos.length > 1 ? grupos : [paragrafo];
}

function organizarResumo(texto) {
  const bruto = String(texto || '').trim();
  if (!bruto || bruto.includes('```')) return bruto;
  const paragrafos = bruto.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const saida = [];
  for (const paragrafo of paragrafos) {
    // Topico/lista/subtitulo ja organizado fica como esta.
    const linhas = paragrafo.split('\n').map((l) => l.trim()).filter(Boolean);
    if (linhas.length > 1 || /^[•\-*]/.test(paragrafo) || paragrafo.length <= TETO_PARAGRAFO_RESUMO) {
      saida.push(linhas.join('\n'));
    } else {
      saida.push(...quebrarParagrafoLongo(paragrafo.replace(/\s+/g, ' ')));
    }
  }
  return saida.join('\n\n');
}

function montarPromptResumoEstrito(baseTexto, origemRotulo, modo, secao) {
  const ehSecao = modo === 'secao' && secao;
  return [
    ehSecao
      ? 'Resuma SOMENTE o ' + secao.rotulo + ' do documento, a partir do trecho abaixo, em portugues claro e direto. NAO resuma o documento inteiro.'
      : 'Resuma o material de estudo abaixo em portugues claro e direto, em sintese corrida por temas.',
    'Regras estritas anti-alucinacao:',
    '1. Use APENAS informacoes presentes no texto fornecido (titulos e trechos).',
    '2. NAO invente amostra, metodo, estatistica, data, autor ou conclusao que nao estejam no texto.',
    ehSecao
      ? '3. As subsecoes sao mapa interno desta parte: NAO cite cada titulo e NAO faca lista titulo a titulo; junte os temas do ' + secao.rotulo + ' em sintese organizada.'
      : '3. Os titulos sao mapa interno: NAO cite cada titulo e NAO faca lista titulo a titulo; junte os temas em sintese organizada.',
    'Formato (WhatsApp, leitura no celular): paragrafos curtos separados por linha em branco, um tema por paragrafo; subtitulo curto em negrito (*Tema*) ou topicos com • so quando ajudar a organizar. Nada de blocao corrido, tabela, |, # ou ---.',
    '4. Quando um ponto nao constar no texto, escreva exatamente: Nao informado no material.',
    modo && modo.startsWith('sumario')
      ? '5. A base e o sumario/titulos' + (modo === 'sumario+trechos' ? ' com trechos curtos' : ' (sem o corpo das secoes)') + ': nao afirme conteudo alem do que os titulos/trechos mostram.'
      : '5. Separe com clareza o que o estudo afirma de eventuais limitacoes declaradas.',
    '6. Mantenha nomes proprios e termos tecnicos exatamente como estao no material; nao troque por sinonimo, apelido ou denominacao generica.',
    'Origem: ' + origemRotulo,
    'Conteudo:',
    envolverDadoExterno('documento-ou-link', baseTexto)
  ].join('\n');
}

function ehErro413(e) {
  return /\b413\b|payload too large|request too large|too large/i.test(String((e && e.message) || e || ''));
}

// Gera com teto; 413 tenta de novo com base progressivamente menor
// (limite -> metade -> quarto, piso 600 chars). Loga so tamanhos
// (chars/tokens estimados conservador ~2,5 chars/token), nunca conteudo.
async function gerarComTeto(resumirFn, textoBruto, opcoes = {}) {
  const limite = opcoes.limite || LIMITE_AMOSTRA_PDF;
  let limiteAtual = limite;
  let preparada = prepararBaseResumo(textoBruto, { ...opcoes, limite });
  // Capitulo pedido nao localizado: avisa honesto sem chamar o modelo.
  if (preparada.naoLocalizado) return { resumo: '', preparada };
  for (let tentativa = 1; tentativa <= 3; tentativa++) {
    const prompt = montarPromptResumoEstrito(preparada.base, opcoes.origemRotulo || opcoes.origem || 'estudo', preparada.modo, preparada.secao);
    console.log('[RESUMO] origem=' + (opcoes.origem || 'estudo') + ' modo=' + preparada.modo +
      ' titulos=' + preparada.titulos + ' charsAmostra=' + preparada.base.length +
      ' charsPrompt=' + prompt.length +
      ' tokensEst=' + Math.ceil(prompt.length / 2.5) + ' charsOriginal=' + preparada.charsOriginal +
      (opcoes.metricasPdf ? ' paginas=' + opcoes.metricasPdf.paginas +
        ' charsLegiveis=' + opcoes.metricasPdf.charsLegiveis +
        ' charsIlegiveis=' + opcoes.metricasPdf.charsIlegiveis : '') +
      ' tentativa=' + tentativa);
    try {
      const resumo = await resumirFn(prompt, {
        baseTexto: preparada.base, origem: opcoes.origem, link: opcoes.link,
        trechosBase: [preparada.base], modo: preparada.modo, tentativa
      });
      return { resumo: organizarResumo(resumo), preparada };
    } catch (e) {
      if (tentativa < 3 && ehErro413(e)) {
        limiteAtual = Math.max(600, Math.min(Math.floor(limiteAtual / 2), Math.floor(preparada.base.length / 2) || 600));
        preparada = prepararBaseResumo(textoBruto, { ...opcoes, limite: limiteAtual });
        continue;
      }
      throw e;
    }
  }
  throw new Error('resumo sem resposta');
}

// Compatibilidade: leitura direta de URL agora e o lerLink completo.
async function baixarTextoUrl(link, timeoutMs, opcoes = {}) {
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
  texto = texto.replace(new RegExp(String.raw`^\s*(${NOME_BOT_COM_DIGITOS}[,:\s]+)?(resume|resumir|resuma|faz um resumo|faca um resumo|manda um resumo|quero um resumo|preciso de um resumo)\b[^.:\n]{0,40}?(?::|-|\n|$)\s*`, 'i'), ' ');
  return texto.replace(/\s+/g, ' ').trim();
}

async function lerEResumirEstudo(entrada, opcoes = {}) {
  const bruto = String(entrada || '').trim();
  const link = extrairLink(bruto);
  const textoColado = extrairTextoSemLink(bruto, link);
  const resumirFn = typeof opcoes.gerarResumo === 'function' ? opcoes.gerarResumo : null;
  const ler = typeof opcoes.lerLink === 'function' ? opcoes.lerLink : lerLink;

  let textoBase = '';
  let origem = 'nenhuma';
  let aviso = '';
  let ehPdf = false;
  let outline = [];
  let metricasPdf = null;

  if (link) {
    const leitura = await ler(link, {
      timeoutMs: opcoes.timeoutMs,
      limiteBytes: opcoes.limiteBytes,
      resolver: opcoes.resolver,
      transporte: opcoes.transporte
    });
    if (leitura.ok && leitura.texto) {
      textoBase = leitura.texto;
      ehPdf = leitura.tipo === 'pdf' || leitura.tipo === 'epub'; // livro: mapa de capitulos
      outline = leitura.outline || [];
      metricasPdf = leitura.metricas || null;
      origem = 'link_' + (leitura.tipo || 'direto');
    } else {
      const trechosBusca = typeof opcoes.buscarParaProvar === 'function'
        ? await opcoes.buscarParaProvar(link, 3)
        : await buscarParaProvar(link, 3);
      if (Array.isArray(trechosBusca) && trechosBusca.length) {
        textoBase = trechosBusca
          .map((t, i) => '[' + (i + 1) + '] ' + (t.titulo ? t.titulo + ': ' : '') + t.trecho)
          .join('\n\n');
        origem = 'busca_link';
        aviso = 'Não foi possível ler o link diretamente (' + leitura.motivo + '); usando apenas trechos verificados encontrados.';
      } else if (textoColado.length >= 120) {
        textoBase = textoColado;
        origem = 'texto_colado_fallback';
        aviso = 'Não consegui acessar o conteúdo do link (' + leitura.motivo + '); resumi apenas o texto colado.';
      } else {
        return {
          ok: false, resumo: '', trechosBase: [], origem: 'indisponivel',
          motivo: leitura.motivo, aviso: mensagemFalhaLeitura(leitura.motivo)
        };
      }
    }
  } else if (textoColado.length >= 40) {
    textoBase = textoColado;
    origem = 'texto_colado';
  } else {
    return {
      ok: false, resumo: '', trechosBase: [], origem: 'sem_conteudo',
      aviso: 'Manda o link do estudo ou cola o texto que você quer resumir. 🙄'
    };
  }

  const secao = detectarPedidoSecao(opcoes.pedido || bruto);
  if (!resumirFn) {
    const preparada = prepararBaseResumo(textoBase, { ehPdf, outline, secao });
    return {
      ok: true, resumo: '', trechosBase: preparada.base ? [preparada.base] : [],
      promptEstrito: preparada.naoLocalizado ? '' : montarPromptResumoEstrito(preparada.base, link || origem, preparada.modo, preparada.secao),
      origem, aviso: [aviso, avisoAmostra(preparada)].filter(Boolean).join(' ')
    };
  }
  const { resumo, preparada } = await gerarComTeto(resumirFn, textoBase, {
    ehPdf, outline, origem, origemRotulo: link || origem, link, metricasPdf, secao
  });
  // Depois de resumir, o texto bruto nao fica retido no resultado.
  textoBase = '';
  return {
    ok: true, resumo, trechosBase: [], promptEstrito: '', origem,
    modo: preparada.modo,
    aviso: [aviso, avisoAmostra(preparada)].filter(Boolean).join(' ')
  };
}

// Documento PDF/EPUB enviado no WhatsApp ("resume isso" + arquivo).
async function resumirBuffer(buffer, opcoes = {}) {
  let buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (!buf.length) return { ok: false, resumo: '', origem: 'documento', motivo: 'vazio', aviso: 'Não consegui ler esse documento. Manda de novo ou cola o texto. 🙄' };
  if (buf.length > (opcoes.limiteBytes || LIMITE_BYTES)) {
    return { ok: false, resumo: '', origem: 'documento', motivo: 'arquivo_grande_demais', aviso: mensagemFalhaLeitura('arquivo_grande_demais') };
  }
  const leitura = interpretarConteudo(buf, opcoes.mimetype || 'application/pdf', opcoes.nomeArquivo || 'documento.pdf');
  buf = null; // arquivo bruto nao fica retido
  if (!leitura.ok) {
    return { ok: false, resumo: '', origem: 'documento', motivo: leitura.motivo, aviso: mensagemFalhaLeitura(leitura.motivo) };
  }
  const origem = 'documento_' + leitura.tipo;
  const ehPdf = leitura.tipo === 'pdf' || leitura.tipo === 'epub'; // livro: mapa de capitulos
  if (typeof opcoes.gerarResumo !== 'function') {
    const preparada = prepararBaseResumo(leitura.texto, { ehPdf, outline: leitura.outline, secao: detectarPedidoSecao(opcoes.pedido) });
    return {
      ok: true, resumo: '', trechosBase: preparada.base ? [preparada.base] : [],
      promptEstrito: preparada.naoLocalizado ? '' : montarPromptResumoEstrito(preparada.base, origem, preparada.modo, preparada.secao),
      origem, aviso: avisoAmostra(preparada)
    };
  }
  const { resumo, preparada } = await gerarComTeto(opcoes.gerarResumo, leitura.texto, {
    ehPdf, outline: leitura.outline, origem, origemRotulo: origem, metricasPdf: leitura.metricas || null, secao: detectarPedidoSecao(opcoes.pedido)
  });
  leitura.texto = ''; // texto bruto apagado, so o resumo fica
  return {
    ok: true, resumo, trechosBase: [], promptEstrito: '', origem,
    modo: preparada.modo, aviso: avisoAmostra(preparada)
  };
}

module.exports = {
  LIMITE_TEXTO_ESTUDO,
  LIMITE_AMOSTRA_PDF,
  htmlParaTexto,
  baixarTextoUrl,
  amostrarTexto,
  extrairTitulosDoTexto,
  prepararBaseResumo,
  detectarPedidoSecao,
  localizarSecao,
  organizarResumo,
  montarPromptResumoEstrito,
  lerEResumirEstudo,
  resumirBuffer
};
