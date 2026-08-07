// Núcleo de gating compartilhado (ESM puro, Web-API only).
// Usado pelo servidor local (server.mjs) E pelo Vercel Edge Middleware
// (middleware.ts) — uma única fonte da lógica, sem divergência.
import { SignJWT, jwtVerify } from "jose";
import cfg from "./projects.js";

export const COOKIE = "lamia_unlocked";
const ALG = "HS256";
const enc = new TextEncoder();

function secret() {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error("AUTH_SECRET não definido (env).");
  return enc.encode(s);
}

export function normalize(u) {
  if (!u) return "/";
  try {
    u = decodeURIComponent(u);
  } catch {
    /* keep */
  }
  const s = String(u).replace(/^\/+/, "").replace(/\/+$/, "");
  return "/" + s;
}

// Imagens de projeto vivem sob /img/user/<projeto>/... — mapeia para o espaço de
// projeto para herdarem o gate do projeto dono.
function toProjectSpace(pathname) {
  const n = normalize(pathname);
  if (n.startsWith("/img/user/")) return "/" + n.slice("/img/user/".length);
  return n;
}

export function projectForPath(pathname) {
  const n = toProjectSpace(pathname);
  return (
    cfg.privateProjects.find((p) => {
      const np = normalize(p.prefix);
      return n === np || n.startsWith(np + "/");
    }) || null
  );
}

export function projectByKey(key) {
  return cfg.privateProjects.find((p) => p.key === key) || null;
}

export async function signUnlocked(keys) {
  return new SignJWT({ unlocked: keys })
    .setProtectedHeader({ alg: ALG })
    .setIssuedAt()
    .setExpirationTime("30d")
    .sign(secret());
}

export async function getUnlocked(token) {
  if (!token) return [];
  try {
    const { payload } = await jwtVerify(token, secret(), { algorithms: [ALG] });
    return Array.isArray(payload.unlocked) ? payload.unlocked : [];
  } catch {
    return [];
  }
}

export function sanitizeNext(next) {
  if (!next || typeof next !== "string") return "/";
  if (!next.startsWith("/") || next.startsWith("//")) return "/";
  return next;
}

export function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export function checkPassword(project, password) {
  const expected = process.env[project.env] || "";
  return expected.length > 0 && constantTimeEqual(password, expected);
}

export function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (k) out[k] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function cookieString(name, value, maxAge, secure) {
  const parts = [`${name}=${value}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAge}`];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

// Cookie NÃO-HttpOnly de DICA: lista os projetos desbloqueados só para o cliente
// decidir se intercepta o clique (mostra o modal) ou deixa navegar. Não é
// credencial — a barreira real é o cookie HttpOnly + o gate no servidor.
export const HINT_COOKIE = "lamia_hint";
export function hintCookieString(keys, maxAge, secure) {
  const v = encodeURIComponent((keys || []).join(","));
  const parts = [`${HINT_COOKIE}=${v}`, "Path=/", "SameSite=Lax", `Max-Age=${maxAge}`];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

// Decisão central: passa livre, ou pede a senha do projeto dono do caminho.
export async function decide(pathname, cookieToken) {
  const project = projectForPath(pathname);
  if (!project) return { action: "pass" };
  const unlocked = await getUnlocked(cookieToken);
  if (unlocked.includes(project.key)) return { action: "pass" };
  return { action: "prompt", project };
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Prompt pequeno e centralizado, no visual escuro do site (mesmo wallpaper).
export function renderPrompt(project, next, error) {
  const label = escapeHtml(project.label);
  const nx = escapeHtml(sanitizeNext(next));
  const err = error ? `<p class="err">${escapeHtml(error)}</p>` : "";
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${label} — autenticação</title>
<style>
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
  font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
  background:#181825 url("https://w.wallhaven.cc/full/g8/wallhaven-g8z1rq.png") center/cover no-repeat fixed;color:#cdd6f4}
.backdrop{position:fixed;inset:0;background:rgba(17,17,27,.74);backdrop-filter:blur(6px)}
.card{position:relative;width:min(92vw,360px);background:rgba(30,30,46,.94);border:1px solid #313244;
  border-radius:14px;padding:26px 24px;box-shadow:0 24px 64px rgba(0,0,0,.55)}
.lock{font-size:26px;text-align:center;line-height:1}
h1{font-size:1.02rem;margin:.55rem 0 .2rem;text-align:center}
.sub{font-size:.82rem;color:#a6adc8;text-align:center;margin:0 0 1.1rem}
.b{color:#89dceb;font-weight:600}
label{display:block;font-size:.74rem;color:#a6adc8;margin-bottom:.35rem}
input[type=password]{width:100%;padding:.6rem .7rem;border-radius:9px;border:1px solid #45475a;
  background:#11111b;color:#cdd6f4;font-size:1rem}
input:focus{outline:none;border-color:#89dceb;box-shadow:0 0 0 3px rgba(137,220,235,.2)}
button{width:100%;margin-top:1rem;padding:.62rem;border:0;border-radius:9px;background:#89dceb;color:#11111b;
  font-weight:700;font-size:.95rem;cursor:pointer}
button:hover{background:#74c7ec}
.err{background:rgba(243,139,168,.14);color:#f38ba8;border:1px solid rgba(243,139,168,.4);
  border-radius:8px;padding:.45rem .6rem;font-size:.82rem;margin:0 0 .85rem;text-align:center}
.back{display:block;text-align:center;margin-top:.9rem;font-size:.78rem;color:#a6adc8;text-decoration:none}
.back:hover{color:#cdd6f4}
</style></head>
<body>
<div class="backdrop"></div>
<form class="card" method="POST" action="/api/unlock">
  <h1>Área protegida</h1>
  <p class="sub">Informe a senha do projeto <span class="b">${label}</span>.</p>
  ${err}
  <label for="pw">Senha</label>
  <input id="pw" name="password" type="password" autocomplete="current-password" autofocus required>
  <input type="hidden" name="project" value="${escapeHtml(project.key)}">
  <input type="hidden" name="next" value="${nx}">
  <button type="submit">Entrar</button>
  <a class="back" href="/">← Voltar ao início</a>
</form>
</body></html>`;
}
