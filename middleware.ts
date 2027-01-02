// ════════════════════════════════════════════════════════════════════════════
//  Vercel Edge Middleware — escopo MÍNIMO.
//
//  Único objetivo: servir o site AUTORAL (HTML único em
//  /site/sororoca-paraty-html/index.html) na RAIZ do domínio do Sororoca Paraty.
//  Sem isto, o "/" cai no /index.html estático do app (o rewrite do vercel.json
//  não vence arquivo estático na raiz).
//
//  Blast radius contido de propósito:
//   - `matcher: "/"` → o middleware só roda em requisições à raiz. Nenhuma outra
//     rota (api, assets, /cardapio, páginas do admin…) passa por aqui.
//   - Só reescreve quando o host é exatamente o do Paraty. Qualquer outro host
//     (admin.planejamento.app, lobozo.com.br, etc.) passa direto, sem alteração.
//   - try/catch fail-open: se algo der errado, devolve next() — nunca quebra o
//     "/" de ninguém.
// ════════════════════════════════════════════════════════════════════════════
import { next, rewrite } from "@vercel/edge";

export const config = { matcher: "/" };

const PARATY_HOSTS = new Set<string>([
  "sororocaparaty.com.br",
  "www.sororocaparaty.com.br",
]);

export default function middleware(request: Request): Response {
  try {
    const host = (request.headers.get("host") || "").toLowerCase();
    if (PARATY_HOSTS.has(host)) {
      const url = new URL(request.url);
      url.pathname = "/site/sororoca-paraty-html/index.html";
      return rewrite(url);
    }
  } catch {
    // fail-open: nunca derruba a raiz de nenhum host
  }
  return next();
}
