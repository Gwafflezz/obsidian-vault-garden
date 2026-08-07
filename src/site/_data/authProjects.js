// Dados PÚBLICOS dos projetos privados (key/label/prefix) expostos ao cliente
// para o modal de auth. NUNCA inclui senhas nem nomes de env.
const { cfg } = require("../../helpers/tiers");

module.exports = cfg.privateProjects.map((p) => ({
  key: p.key,
  label: p.label,
  prefix: p.prefix,
}));
