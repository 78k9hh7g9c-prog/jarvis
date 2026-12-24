# Jarves

Bot assistente de WhatsApp em Node.js (CommonJS), usando Baileys para a
conexão com o WhatsApp e a Groq como modelo de linguagem. Ele conversa em
grupo e no privado quando chamado, pesquisa fatos, baixa mídia, lê foto,
resume material de estudo, consulta dados financeiros e guarda memória de
conversa, fatos e temas.

## Como rodar

Pré-requisito: Node.js instalado.

```bash
npm install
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
`qr.txt`, os JSON de memória em `ferramentas/memoria/` e arquivos temporários
de download.

## Mapa de pastas

| Pasta | Responsabilidade |
|---|---|
| `index.js` (raiz) | Ponto de entrada fino: conecta, recebe mensagens, deduplica, enfileira e entrega ao orquestrador. |
| `config/` | Leitura do `.env` (`config.js`) e dados da dona vindos do ambiente (`dona.js`). Sem segredo escrito no código. |
| `core/` | Cérebro e regras: orquestrador (decide o fluxo de cada mensagem), personalidade, travas e invariantes, autoridade/anti-burla, distinção de nomes citados, continuar no PV, cliente do LLM, refinador anti-alucinação e `texto.js` (normalização/opinião compartilhadas). |
| `whatsapp/` | Borda com o Baileys: conexão/QR, leitura da mensagem, envio/resposta, pessoas e marcações (nome, telefone e LID) e a classificação chamado x citado. |
| `apis/` | Clientes de serviços externos: busca factual (`fontes/`: Tavily, DuckDuckGo, Wikipedia), mídia/download e dados financeiros. |
| `servicos/` | Serviços de apoio e funcionalidades: downloads, foto/visão, resumo de estudo, URL segura (anti-SSRF), fila e tratamento de erros. |
| `ferramentas/memoria/` | Memórias do bot: `curta` (janela e trocas recentes), `fatos` (verdade e disputas), `temas` (organização por assunto) e `base` (persistência JSON compartilhada). Os dados ficam em JSON local, fora do repositório. |
| `linguagens/` | Pós-ajustes de saída: formatação, emoji, LaTeX/matemática, programação e regras gerais de linguagem. |
| `testes/` | Testes automatizados (`*.test.js`), um arquivo por área sensível. |

## Convenções

- Cada pasta guarda só a sua responsabilidade; lógica compartilhada mora num
  módulo só (por exemplo `core/texto.js` e `ferramentas/memoria/base.js`),
  em vez de repetida em vários lugares.
- Mensagens prontas do código terminam com o emoji de deboche definido no
  projeto; respostas normais do modelo não levam esse emoji.
- Preço/cotação sempre sai com data e hora da fonte comparadas ao relógio
  do bot, e nunca vira fato permanente na memória.
