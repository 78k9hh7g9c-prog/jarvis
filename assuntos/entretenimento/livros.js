// assuntos/entretenimento/livros.js
// Lista de livros dentro de entretenimento: titulos e subtitulos dos
// temas, fontes proprias (Open Library -> Google Books -> Wikipedia
// reserva na busca factual) e travas de precisao por tema.

const TITULOS_LIVROS = [
  {
    titulo: 'Publicação e edição',
    subtitulos: ['ano da primeira publicação', 'edição e reimpressão', 'editora', 'ISBN', 'número de páginas'],
    regra: 'Ano de publicação é o da primeira edição; reimpressão/edição nova não vira ano do livro. Editora, ISBN e páginas só literais na fonte, dizendo de qual edição são.'
  },
  {
    titulo: 'Autor e obra',
    subtitulos: ['autor/autora', 'coautoria e pseudônimo', 'bibliografia', 'sinopse e gênero'],
    regra: 'Autor só como a fonte atribui; pseudônimo se explica sem trocar a autoria. Sinopse resumida com palavras próprias, sem spoiler além do pedido.'
  },
  {
    titulo: 'Série e ordem de leitura',
    subtitulos: ['ordem de publicação', 'ordem cronológica da história', 'livros derivados e contos', 'série completa ou em andamento'],
    regra: 'Ordem de publicação e ordem cronológica são listas diferentes: dizer qual está sendo entregue. Livro fora da série principal entra marcado como derivado/conto.'
  },
  {
    titulo: 'Tradução e versão brasileira',
    subtitulos: ['tradução para português', 'tradutor/tradutora', 'título no Brasil × título original', 'edição brasileira'],
    regra: 'Título brasileiro e original não se misturam: dizer os dois quando diferem. Tradutor e editora brasileira só literais na fonte da edição.'
  },
  {
    titulo: 'Adaptação para tela',
    subtitulos: ['filme', 'série', 'anime/mangá derivado', 'diferenças livro × adaptação'],
    regra: 'Fato da adaptação (elenco, ano, plataforma) vem da fonte da adaptação, não do livro; diferença entre livro e tela só com base nos dois lados.'
  }
];

const FONTES_LIVROS = ['Open Library', 'Google Books', 'Wikipedia (reserva)'];

function instrucaoLivros() {
  return 'Livros: ' + TITULOS_LIVROS.map((t) =>
    t.titulo + ' (' + t.subtitulos.join(', ') + '): ' + t.regra).join(' ') +
    ' Fontes nessa ordem: ' + FONTES_LIVROS.join(' -> ') + '.';
}

module.exports = { TITULOS_LIVROS, FONTES_LIVROS, instrucaoLivros };
