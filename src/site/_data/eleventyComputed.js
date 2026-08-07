const { getGraph } = require("../../helpers/linkUtils");
const { getFileTree } = require("../../helpers/filetreeUtils");
const { userComputed } = require("../../helpers/userUtils");

// Grafo COMPLETO (como o original): todos os nós/links, para o depth 2/3 ficar
// rico. Decisão do Davi: os títulos/caminhos das notas aparecem no graph.json
// público (metadados), mas os BODIES continuam protegidos (searchIndex público
// só, páginas gated). Clicar num nó privado navega → o gate pede a senha.
// (A árvore de arquivos continua podando os privados; só o grafo é completo.)
module.exports = {
  graph: async (data) => await getGraph(data),
  filetree: (data) => getFileTree(data),
  userComputed: (data) => userComputed(data),
};
