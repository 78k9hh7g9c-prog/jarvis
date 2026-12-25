// assuntos/entretenimento/index.js
// Pasta de entretenimento: obra (sinopse/foto citada/titulo traduzido),
// fontes (TVMaze, AniList, TMDB opcional) e contexto (foto + fala,
// "fala mais" na mesma obra).

const obra = require('./obra');
const fontes = require('./fontes');
const contexto = require('./contexto');

module.exports = { ...obra, ...fontes, ...contexto };
