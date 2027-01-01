# Jarves

Bot assistente de WhatsApp em Node.js (CommonJS), usando Baileys para a
conexão com o WhatsApp e a Groq como modelo de linguagem. Ele conversa em
grupo e no privado quando chamado, pesquisa fatos, baixa mídia, lê foto,
resume material de estudo, lê livro em áudio pro clube do livro (voz pt-BR
gratuita do Edge, sem chave, com marcador de onde parou por chat), consulta
dados financeiros e guarda memória de
conversa, fatos e temas.

## Como rodar

Pré-requisito: Node.js 20 ou mais novo (versão fixada em `.nvmrc` e
`engines` do `package.json`).

```bash
npm ci
cp .env.example .env   # preencher os valores no .env (ver abaixo)
npm start
```

Na primeira execução ele gera um QR code para parear o WhatsApp: o QR fica
em `qr.txt` na raiz do projeto (no servidor, abrir esse arquivo no painel da
hospedagem e escanear com o aparelho). A sessão pareada fica na pasta
`auth/`, que nunca vai para o repositório.

## Como testar

```bash
npm test
```

Os testes ficam em `testes/` e rodam com o runner nativo do Node
(`node --test`). Eles usam WhatsApp e APIs falsos: não precisam de chave,
não chamam rede de verdade e não rodam em produção.

## Segredos e configuração

Todas as chaves e identificadores ficam **só no arquivo `.env`** do servidor
(TedHost), nunca no código nem no repositório. O arquivo `.env.example`
lista os nomes das variáveis que o código lê, com um comentário curto de
cada uma e valores vazios — copie para `.env` e preencha lá. O `.gitignore`
cobre `.env` (e variantes), mas não o `.env.example`, que é seguro versionar
porque não tem valor nenhum.

Também ficam fora do repositório: a sessão do WhatsApp (`auth/`), o
`qr.txt`, os JSON de memória em `memoria/` e arquivos temporários
de download.

## Mapa de pastas

| Pasta | Responsabilidade |
|---|---|
| `index.js` (raiz) | Ponto de entrada fino: conecta, recebe mensagens, deduplica, enfileira e entrega ao orquestrador. |
| `config/` | Leitura do `.env` (`config.js`) e dados da dona vindos do ambiente (`dona.js`). Sem segredo escrito no código. |
| `core/` | Cérebro e decisão: orquestrador (fluxo de cada mensagem), contrato único (tipo/formato/orçamento), `calculadora.js` (conta local determinística, zero token) + `calculadora-avancada.js` (mathjs: derivada simbólica, matriz, sistema, estatística, trig/log; integral definida/limite/raízes numéricos), `completude.js` (saída completa e pipeline único), pistas (genérico/leve/factual), personalidade, cliente do LLM, `log-chamada.js` e `texto.js` (normalização/opinião e nome do bot compartilhados: `temNomeBot`/`semVocativo`). |
| `core/regras/` | Travas e identidade: travas, invariantes, fora-de-escopo, autoridade/anti-burla, identidade, Luares x lua e reconhecimento da dona. |
| `core/conversa/` | Conversa: continuar no PV (`pv.js`), cartinha de boas-vindas, refinador anti-alucinação e `mensagens.js` (mensagens prontas e emojis delas num lugar só). |
| `core/fluxos/` | Fatias do orquestrador, uma por fluxo, recebendo dependências explícitas e com estado único: `envio.js`, `resumo.js`, `obra.js`, `factual.js`, `memoria-contexto.js`, `audio-musica.js`, `disputa.js`, `boas-vindas.js`, `pv.js`, `pendentes.js` (estado persistido), `financeiro.js` (porta da cotação), `downloads.js` (porta de download), `resumo-video.js` (resume vídeo de link/enviado ouvindo o áudio; sem fala, título+capa dizendo isso), `leitura.js` (leitura em áudio/clube do livro), `agenda.js` (postagens agendadas nos grupos: dona direto, terceiro espera OK da dona no PV, lista/cancela com desambiguação numerada, posta pesquisando na pasta do assunto com fonte) e `conversa.js` (conversa principal e pipeline de saída). O `orquestrador.js` é o roteador fino: só a lista ordenada das portas, na mesma ordem de sempre. |
| `whatsapp/` | Borda com o Baileys: conexão/QR, leitura da mensagem (`leitor.js`, com `lerMensagem` inteira), citada/encaminhada/contexto/desembrulhar (`citada.js`), envio/resposta, pessoas e marcações (nome, telefone e LID) e a classificação chamado x citado (`chamada.js`). |
| `assuntos/` | Pastas de assuntos: cada tema pesquisa nos locais certos dele. `tecnologia/` (npm/PyPI, GitHub e documentação oficiais), `conscienciologia/` (sites oficiais), `ecologia/` (CBKC/FCI, órgãos ambientais e universidades; Wikipedia reserva), `direito/` (Planalto, Câmara/Senado, STF/STJ e DOU; status lei x projeto), `ciencias/` (universidades/institutos, SciELO/PubMed, NASA/ESA; consenso x estudo x hipótese), `medicina/` (doença/tratamento/exame/especialidade; PubMed, SciELO, sociedades médicas, Anvisa/bula, Ministério da Saúde; nunca dose sem bula, sem diagnóstico, urgência orienta procurar atendimento), `saude/` (saúde pública/prevenção: Ministério da Saúde, Fiocruz, SUS, vacina/campanha), `noticias/` (Agência Brasil, IBGE, Banco Central; data carimbada), `geografia/` (IBGE primeiro), `historia/` (universidades, arquivos e museus; data sem fonte não afirma), `esporte/` (federações oficiais; data do jogo), `clima/` (INMET, todo o Brasil por cidade; sem cidade pergunta), `entretenimento/` (obra: TVMaze/AniList/TMDB), `financeiro/` (cotação: brapi/Twelve/CoinGecko/BCB/AwesomeAPI; por dentro: `catalogo.js`, `classificar.js`, `relogio.js`, `fontes.js` com clientes+cache, `resposta.js` e `index.js` como porta pública), `gerais/` (fontes gerais, último degrau) e `busca-factual.js` (cascata pasta do assunto → gerais). |
| `apis/` | Só clientes externos crus: mídia/download (`midia/`: `rapidapi.js` env/host/url/timeout, `youtube.js` MP3/busca por nome, `social.js` link/extração/tentativas e `index.js` como porta pública) fontes de busca (`fontes/`: Tavily, DuckDuckGo, Wikipedia e `auxiliares.js` com `comTeto`/`limparHtml` únicos)  `voz.js` (voz do Edge via `msedge-tts`, sem chave) e `imagem.js` (gerar imagem via Cloudflare Workers AI/FLUX.1 schnell, chave gratuita no `.env`). |
| `servicos/` | Funcionalidades: downloads, busca de mídia por nome e trio de decisão de download link/música/vídeo (`busca-midia.js`), letra, identificar música (Shazam), áudio (transcrever/resumir/traduzir/voz), foto/visão, leitura de link, `pdf-texto.js` (extração de PDF: fontes, ObjStm, filtros, ActualText), `epub-texto.js` (EPUB sem dependência: ZIP em memória, spine/sumário, capítulos numerados, DRM avisa honesto), resumo de estudo, `resumo-video.js` (pedido/prompt estrito do resumo de vídeo), `formula-imagem.js` (fórmula complicada desenhada em PNG via MathJax SVG + resvg, sem IA generativa; simples fica no texto), `leitura-audio.js` (livro em áudios de páginas inteiras até 10 min/1400 palavras, páginas reais ou estimadas marcadas; livro na voz Francisca, resposta falada na Antonio), URL segura (anti-SSRF), fila e tratamento de erros. |
| `memoria/` | Memórias do bot: `curta` (janela e trocas recentes), `fatos` (verdade e disputas), `temas` (organização por assunto), `leitura.json` (livro e marcador da leitura em áudio por chat), `agendas.json` (postagens agendadas e pedidos esperando OK da dona) e `base` (persistência JSON e esqueleto compartilhado das três — gaveta do grupo, salvar com poda e limpar só com a dona —, com migração automática dos JSON do caminho antigo `ferramentas/memoria/`). Os dados ficam em JSON local, fora do repositório. |
| `linguagens/` | Pós-ajustes de saída: formatação, emoji, LaTeX/matemática, programação, segmentos protegidos (código/LaTeX) e regras gerais de linguagem. |
| `testes/` | Testes automatizados (`*.test.js`), um arquivo por área sensível. |

## Convenções

- Cada pasta guarda só a sua responsabilidade; lógica compartilhada mora num
  módulo só (por exemplo `core/texto.js` e `memoria/base.js`),
  em vez de repetida em vários lugares.
- Mensagens prontas do código terminam com o emoji de deboche definido no
  projeto; respostas normais do modelo não levam esse emoji.
- Preço/cotação sempre sai com data e hora da fonte comparadas ao relógio
  do bot, e nunca vira fato permanente na memória.
