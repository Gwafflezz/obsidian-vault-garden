// Vercel Edge Function: valida a senha do projeto e emite a sessão (cookies).
// Responde JSON (para o modal via fetch) ou 303 (para POST de formulário).
export const config = { runtime: "edge" };

import {
  COOKIE,
  projectByKey,
  checkPassword,
  getUnlocked,
  signUnlocked,
  sanitizeNext,
  parseCookies,
  cookieString,
  hintCookieString,
  renderPrompt,
} from "../auth/gate.mjs";

const MAXAGE = 60 * 60 * 24 * 30;

export default async function handler(req: Request) {
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405 });

  const form = new URLSearchParams(await req.text());
  const project = projectByKey(form.get("project") || "");
  const nextUrl = sanitizeNext(form.get("next") || "/");
  const wantsJson = (req.headers.get("accept") || "").includes("application/json");
  const cookies = parseCookies(req.headers.get("cookie") || "");

  if (!project || !checkPassword(project, form.get("password") || "")) {
    if (wantsJson) {
      return new Response(JSON.stringify({ ok: false, error: "Senha incorreta." }), {
        status: 401,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      });
    }
    return new Response(renderPrompt(project || { key: "", label: "projeto" }, nextUrl, "Senha incorreta."), {
      status: 401,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    });
  }

  const cur = await getUnlocked(cookies[COOKIE]);
  const keys = [...new Set([...cur, project.key])];
  const token = await signUnlocked(keys);

  const headers = new Headers();
  headers.append("set-cookie", cookieString(COOKIE, token, MAXAGE, true));
  headers.append("set-cookie", hintCookieString(keys, MAXAGE, true));

  if (wantsJson) {
    headers.set("content-type", "application/json; charset=utf-8");
    headers.set("cache-control", "no-store");
    return new Response(JSON.stringify({ ok: true, next: nextUrl }), { status: 200, headers });
  }
  headers.set("location", nextUrl);
  return new Response(null, { status: 303, headers });
}
