// Build-time tier logic (CommonJS, usado pelo Eleventy).
// Fonte única da verdade: ../../auth/projects.js (módulo JS, não JSON).
const path = require("path");
const cfg = require(path.join(__dirname, "..", "..", "auth", "projects.js"));

function normalize(u) {
  if (!u) return "/";
  try {
    u = decodeURIComponent(u);
  } catch (e) {
    /* keep as-is */
  }
  const s = String(u).replace(/^\/+/, "").replace(/\/+$/, "");
  return "/" + s;
}

const HOME = new Set(cfg.homePaths.map(normalize));

function isHome(url) {
  const n = normalize(url);
  return n === "/" || HOME.has(n);
}

// Público = tudo que NÃO está sob um projeto privado. (Modelo: só Aravita e
// Daise são privados; todo o resto — estudos, Projetos_Pessoais, PIVIT,
// Segmentação, Recursos, central — é público.) Usado nos artefatos públicos
// (searchIndex etc.). `publicPrefixes` é opcional: força público mesmo dentro
// de um projeto privado, se algum dia precisar.
function isPublicUrl(url) {
  if (!url) return false;
  const n = normalize(url);
  if (isHome(n)) return true;
  const forcedPublic = (cfg.publicPrefixes || []).some((p) => {
    const np = normalize(p);
    return n === np || n.startsWith(np + "/");
  });
  if (forcedPublic) return true;
  return projectForUrl(n) === null;
}

// Retorna o projeto privado dono de uma url, ou null.
function projectForUrl(url) {
  const n = normalize(url);
  return (
    cfg.privateProjects.find((p) => {
      const np = normalize(p.prefix);
      return n === np || n.startsWith(np + "/");
    }) || null
  );
}

module.exports = { cfg, normalize, isHome, isPublicUrl, projectForUrl };
