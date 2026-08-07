// Servidor LOCAL para dev/preview/screenshots. Serve dist/ (o site DG idêntico)
// aplicando o MESMO gate compartilhado (auth/gate.mjs) que o Edge Middleware usa
// em produção na Vercel. Sem dependências além de jose.
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  COOKIE,
  decide,
  renderPrompt,
  projectByKey,
  checkPassword,
  getUnlocked,
  signUnlocked,
  sanitizeNext,
  parseCookies,
  cookieString,
  hintCookieString,
  HINT_COOKIE,
} from "./auth/gate.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(__dirname, "dist");
const PORT = process.env.PORT || 4321;

// carrega .env.local (KEY=valor ou KEY="valor") em process.env
(() => {
  const f = path.join(__dirname, ".env.local");
  if (!existsSync(f)) return;
  for (const line of readFileSync(f, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
})();

const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".xml": "application/xml; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
  ".svg": "image/svg+xml", ".webp": "image/webp", ".avif": "image/avif", ".ico": "image/x-icon",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".txt": "text/plain; charset=utf-8",
};

function resolveFile(pathname) {
  let p = decodeURIComponent(pathname);
  if (p.endsWith("/")) p += "index.html";
  else if (!path.extname(p)) p += "/index.html";
  const abs = path.normalize(path.join(DIST, p));
  if (abs !== DIST && !abs.startsWith(DIST + path.sep)) return null; // traversal guard
  return abs;
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8");
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    const pathname = url.pathname;
    const cookies = parseCookies(req.headers.cookie);

    // ── endpoints de auth ──
    if (pathname === "/api/unlock" && req.method === "POST") {
      const form = new URLSearchParams(await readBody(req));
      const project = projectByKey(form.get("project") || "");
      const next = sanitizeNext(form.get("next") || "/");
      const wantsJson = (req.headers.accept || "").includes("application/json");
      const MAXAGE = 60 * 60 * 24 * 30;

      if (!project || !checkPassword(project, form.get("password") || "")) {
        if (wantsJson) {
          res.writeHead(401, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
          return res.end(JSON.stringify({ ok: false, error: "Senha incorreta." }));
        }
        const body = renderPrompt(project || { key: "", label: "projeto" }, next, "Senha incorreta.");
        res.writeHead(401, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        return res.end(body);
      }

      const cur = await getUnlocked(cookies[COOKIE]);
      const keys = [...new Set([...cur, project.key])];
      const token = await signUnlocked(keys);
      const setCookie = [cookieString(COOKIE, token, MAXAGE, false), hintCookieString(keys, MAXAGE, false)];
      if (wantsJson) {
        res.writeHead(200, { "content-type": "application/json; charset=utf-8", "set-cookie": setCookie, "cache-control": "no-store" });
        return res.end(JSON.stringify({ ok: true, next }));
      }
      res.writeHead(303, { location: next, "set-cookie": setCookie });
      return res.end();
    }
    if (pathname === "/api/logout" && req.method === "POST") {
      res.writeHead(303, {
        location: "/",
        "set-cookie": [`${COOKIE}=; Path=/; Max-Age=0`, `${HINT_COOKIE}=; Path=/; Max-Age=0`],
      });
      return res.end();
    }

    // ── gate ──
    const d = await decide(pathname, cookies[COOKIE]);
    if (d.action === "prompt") {
      // Asset privado (imagem etc.) → 401. Página privada → redireciona para a
      // home com ?unlock, para o MESMO modal client-side abrir sobre a home
      // borrada (unifica com o clique dentro do site).
      const isAsset = /\.[a-z0-9]+$/i.test(pathname);
      if (isAsset) {
        res.writeHead(401, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
        return res.end("Unauthorized");
      }
      const home = "/?unlock=" + encodeURIComponent(d.project.key) + "&next=" + encodeURIComponent(pathname);
      res.writeHead(302, { location: home, "cache-control": "no-store" });
      return res.end();
    }

    // ── serve estático ──
    const abs = resolveFile(pathname);
    if (!abs) return notFound(res);
    let s;
    try { s = await stat(abs); } catch { return serve404(res); }
    if (s.isDirectory()) return serve404(res);
    const data = await readFile(abs);
    const ext = path.extname(abs).toLowerCase();
    res.writeHead(200, { "content-type": MIME[ext] || "application/octet-stream" });
    res.end(data);
  } catch (e) {
    res.writeHead(500, { "content-type": "text/plain" });
    res.end("Server error: " + e.message);
  }
});

function redirect(res, location) { res.writeHead(303, { location }); res.end(); }
function notFound(res) { res.writeHead(404, { "content-type": "text/plain" }); res.end("Not found"); }
async function serve404(res) {
  try {
    const data = await readFile(path.join(DIST, "404.html"));
    res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
    res.end(data);
  } catch { notFound(res); }
}

server.listen(PORT, () => console.log(`lamia-garden-auth (local) em http://localhost:${PORT}`));
