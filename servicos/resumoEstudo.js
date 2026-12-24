// servicos/resumoEstudo.js
// Le e prepara conteudo de estudo a partir de link ou texto sem inventar dados ausentes.

const https = require('https'); // Cliente HTTPS nativo do Node.js
const http = require('http'); // Cliente HTTP nativo do Node.js
const { extrairLink, buscarParaProvar, cortarTrecho } = require('../apis/busca'); // Reutiliza utilitarios e busca verificada
const { validarUrlPublica, criarLookupFixo } = require('./urlSegura'); // Bloqueia SSRF (rede interna/localhost)

const LIMITE_TEXTO_ESTUDO = 4500; // Limite de caracteres extraidos para nao estourar contexto

// Remove tags HTML, scripts e estilos deixando apenas texto legivel
function htmlParaTexto(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<\/(p|div|section|article|h1|h2|h3|h4|li|tr|br)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim(); // Normaliza espacos e quebras de linha
}

// Baixa o conteudo textual direto de uma URL publica com timeout e limite de tamanho.
// Valida o destino antes de conectar e a cada redirecionamento (max. 5 saltos),
// para o bot nao ser usado para acessar rede interna/localhost (SSRF).
async function baixarTextoUrl(link, timeoutMs = 12000, redirectsRestantes = 5) {
  const validacao = await validarUrlPublica(link); // Confere esquema, host e IPs resolvidos
  if (!validacao.ok) {
    return { ok: false, texto: '', motivo: validacao.motivo }; // Nao conecta em destino interno/invalido
  }
  const urlObj = validacao.url; // URL ja validada

  return new Promise((resolve) => {
    const cliente = urlObj.protocol === 'http:' ? http : https; // Seleciona cliente de rede
    const req = cliente.get(urlObj, {
      lookup: criarLookupFixo(validacao.enderecos), // Conecta so nos IPs validados
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; JarvisEstudoBot/1.0)',
        'Accept': 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8'
      },
      timeout: timeoutMs
    }, (res) => {
      const status = res.statusCode || 0; // Codigo HTTP retornado
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume(); // Descarta corpo do redirecionamento
        let destino = ''; // URL de redirecionamento resolvida
        try {
          destino = new URL(res.headers.location, urlObj.toString()).toString(); // Resolve caminho relativo ou absoluto
        } catch {
          return resolve({ ok: false, texto: '', motivo: 'redirect_invalido' }); // Falha ao resolver destino
        }
        if (redirectsRestantes <= 0) {
          return resolve({ ok: false, texto: '', motivo: 'redirects_demais' }); // Corta loop de redirecionamento
        }
        return baixarTextoUrl(destino, timeoutMs, redirectsRestantes - 1).then(resolve); // Segue redirecionamento revalidando o destino
      }

      if (status < 200 || status >= 300) {
        res.resume(); // Libera conexao em respostas de erro/bloqueio
        return resolve({ ok: false, texto: '', motivo: 'http_' + status }); // Sinaliza bloqueio ou falha HTTP
      }

      let bruto = ''; // Acumula corpo da pagina
      res.setEncoding('utf8'); // Garante decodificacao UTF-8
      res.on('data', (chunk) => {
        if (bruto.length < 250000) bruto += chunk; // Evita leitura excessiva de paginas gigantes
      });
      res.on('end', () => {
        const textoLimpo = htmlParaTexto(bruto); // Extrai texto legivel do HTML
        if (textoLimpo.length < 180) {
          return resolve({ ok: false, texto: '', motivo: 'conteudo_insuficiente_ou_bloqueado' }); // Evita resumir pagina vazia ou paywall
        }
        resolve({
          ok: true,
          texto: cortarTrecho(textoLimpo, LIMITE_TEXTO_ESTUDO),
          motivo: 'ok'
        }); // Retorna texto extraido com seguranca
      });
    });

    req.on('timeout', () => {
      req.destroy(); // Encerra requisicao travada
      resolve({ ok: false, texto: '', motivo: 'timeout' }); // Sinaliza estouro de tempo
    });

    req.on('error', () => {
      resolve({ ok: false, texto: '', motivo: 'erro_rede' }); // Sinaliza erro de conexao
    });
  });
}

// Separa o texto colado removendo a URL caso o usuario tenha colado link junto com o texto
function extrairTextoSemLink(entrada, link) {
  let texto = String(entrada || '').trim(); // Limpa entrada original
  if (link) {
    texto = texto.replace(link, ' '); // Remove a URL para isolar o texto colado
  }
  return texto.replace(/\s+/g, ' ').trim(); // Normaliza espacos
}

// Monta o prompt de resumo estrito que proibe preencher lacunas ausentes no material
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
  ].join('\n'); // Retorna instrucao fechada para o modelo/refinador
}

// Le e resume um link ou texto de estudo sem inventar dados ausentes
async function lerEResumirEstudo(entrada, opcoes = {}) {
  const bruto = String(entrada || '').trim(); // Texto original enviado pelo usuario
  const link = extrairLink(bruto); // Tenta localizar URL no pedido
  const textoColado = extrairTextoSemLink(bruto, link); // Isola eventual texto colado pelo usuario
  const resumirFn = typeof opcoes.gerarResumo === 'function' ? opcoes.gerarResumo : null; // Funcao opcional de LLM passada pela camada superior

  let baseTexto = ''; // Conteudo final validado para resumo
  let origem = 'nenhuma'; // Identifica como o conteudo foi obtido
  let aviso = ''; // Mensagem objetiva caso falte parte ou todo o conteudo

  if (link) {
    const leituraDireta = await baixarTextoUrl(link, opcoes.timeoutMs || 12000); // Tenta ler a pagina diretamente
    if (leituraDireta.ok && leituraDireta.texto) {
      baseTexto = leituraDireta.texto; // Usa texto extraido diretamente da URL
      origem = 'link_direto'; // Marca origem direta
    } else {
      const trechosBusca = await buscarParaProvar(link, 3); // Tenta recuperar trechos verificados via camada de busca
      if (Array.isArray(trechosBusca) && trechosBusca.length) {
        baseTexto = trechosBusca
          .map((t, i) => '[' + (i + 1) + '] ' + (t.titulo ? t.titulo + ': ' : '') + t.trecho)
          .join('\n\n'); // Consolida trechos encontrados sem inventar
        origem = 'busca_link'; // Marca origem via trechos indexados
        aviso = 'Nao foi possivel ler a pagina completa diretamente (' + leituraDireta.motivo + '); usando apenas trechos verificados encontrados.'; // Registra limitacao da leitura
      } else if (textoColado.length >= 120) {
        baseTexto = cortarTrecho(textoColado, LIMITE_TEXTO_ESTUDO); // Aproveita texto colado se o link estiver bloqueado
        origem = 'texto_colado_fallback'; // Marca uso do texto colado
        aviso = 'Nao consegui acessar o conteudo do link (' + leituraDireta.motivo + '); resumi apenas o texto colado.'; // Informa motivo sem chutar
      } else {
        return {
          ok: false,
          resumo: '',
          trechosBase: [],
          origem: 'indisponivel',
          aviso: 'Nao consegui acessar o texto completo desse link para resumir sem inventar. Se quiser, cole aqui o trecho ou o texto do estudo.'
        }; // Recusa resumir link inacessivel no escuro
      }
    }
  } else if (textoColado.length >= 40) {
    baseTexto = cortarTrecho(textoColado, LIMITE_TEXTO_ESTUDO); // Usa texto colado pelo usuario
    origem = 'texto_colado'; // Marca origem textual direta
  } else {
    return {
      ok: false,
      resumo: '',
      trechosBase: [],
      origem: 'sem_conteudo',
      aviso: 'Manda o link do estudo ou cola o texto que voce quer resumir.'
    }; // Pede link ou texto quando nao ha base suficiente
  }

  const promptEstrito = montarPromptResumoEstrito(baseTexto, link || origem); // Monta instrucao anti-alucinacao

  if (!resumirFn) {
    return {
      ok: true,
      resumo: '',
      trechosBase: [baseTexto],
      promptEstrito,
      origem,
      aviso
    }; // Devolve base limpa e prompt quando o chamador executa o LLM
  }

  const resumoGerado = await resumirFn(promptEstrito, {
    baseTexto,
    origem,
    link
  }); // Chama funcao de resumo fornecida pelo orquestrador/LLM

  return {
    ok: true,
    resumo: String(resumoGerado || '').trim(),
    trechosBase: [baseTexto],
    promptEstrito,
    origem,
    aviso
  }; // Retorna resumo ancorado apenas no material lido
}

module.exports = {
  LIMITE_TEXTO_ESTUDO,
  htmlParaTexto,
  baixarTextoUrl,
  montarPromptResumoEstrito,
  lerEResumirEstudo
};
