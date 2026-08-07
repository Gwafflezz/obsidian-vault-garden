// Vercel Edge Middleware (framework-agnóstico). Roda ANTES de servir qualquer
// arquivo estático de dist/. Bloqueia páginas/imagens de projetos privados sem
// sessão — a barreira real de produção. Mesma lógica de auth/gate.mjs usada no
// server.mjs local.
import { next } from "@vercel/edge";
import { decide, parseCookies, COOKIE } from "./auth/gate.mjs";

export const config = {
  // roda em tudo, exceto as funções /api e internos da Vercel
  matcher: ["/((?!api/|_vercel/).*)"],
};

export default async function middleware(req: Request) {
  const url = new URL(req.url);
  const pathname = decodeURIComponent(url.pathname);
  const cookies = parseCookies(req.headers.get("cookie") || "");

  const d = await decide(pathname, cookies[COOKIE]);
  if (d.action === "pass") return next();

  // Asset privado (imagem) → 401. Página privada → redireciona para a home com
  // ?unlock, para o MESMO modal client-side abrir sobre a home borrada (unifica
  // acesso direto por URL com o clique dentro do site).
  if (/\.[a-z0-9]+$/i.test(pathname)) {
    return new Response("Unauthorized", { status: 401, headers: { "cache-control": "no-store" } });
  }
  const home = new URL("/", req.url);
  home.searchParams.set("unlock", d.project!.key);
  home.searchParams.set("next", pathname);
  return Response.redirect(home, 302);
}
