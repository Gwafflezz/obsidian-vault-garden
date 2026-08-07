// Vercel Edge Function: limpa os cookies de sessão (bloqueia tudo de novo).
export const config = { runtime: "edge" };

import { COOKIE, HINT_COOKIE } from "../auth/gate.mjs";

export default async function handler(_req: Request) {
  const headers = new Headers();
  headers.append("set-cookie", `${COOKIE}=; Path=/; Max-Age=0`);
  headers.append("set-cookie", `${HINT_COOKIE}=; Path=/; Max-Age=0`);
  headers.set("location", "/");
  return new Response(null, { status: 303, headers });
}
