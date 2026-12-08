// ════════════════════════════════════════════════════════════════════════════
//  /api/encomendas-frete — distância de ROTA de carro (km) entre a loja e o
//  endereço de entrega, via Google Routes API. Só usuário logado.
//
//  A chave fica em GOOGLE_MAPS_KEY (variável de ambiente, nunca no front).
//  SEM a chave, responde { disponivel: false } e o app cai no km manual —
//  assim o módulo funciona hoje e o cálculo automático liga sozinho no dia
//  que a chave for configurada, sem novo deploy de código.
//
//  Body (POST, JSON): { origem: string, destino: string }
//  Resposta 200: { disponivel: true, km: number } | { disponivel: false, motivo: string }
// ════════════════════════════════════════════════════════════════════════════
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { requireUser, AuthError } from "./_auth.js";

export const config = { maxDuration: 15 };

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== "POST") { res.status(405).json({ error: "Use POST." }); return; }
  try { await requireUser(req); } catch (e) { res.status(e instanceof AuthError ? e.status : 401).json({ error: e instanceof Error ? e.message : "Não autorizado." }); return; }

  const key = process.env.GOOGLE_MAPS_KEY;
  if (!key) { res.status(200).json({ disponivel: false, motivo: "Chave do Google Maps não configurada — use o km manual." }); return; }

  const body = (typeof req.body === "string" ? safeParse(req.body) : req.body) as { origem?: string; destino?: string } | null;
  const origem = String(body?.origem || "").trim();
  const destino = String(body?.destino || "").trim();
  if (!origem || !destino) { res.status(400).json({ error: "Faltam origem/destino." }); return; }

  try {
    const r = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": "routes.distanceMeters",
      },
      body: JSON.stringify({
        origin: { address: origem },
        destination: { address: destino },
        travelMode: "DRIVE",
        routingPreference: "TRAFFIC_UNAWARE",
        units: "METRIC",
      }),
    });
    if (!r.ok) {
      const txt = await r.text().catch(() => "");
      res.status(200).json({ disponivel: false, motivo: `Routes API falhou (HTTP ${r.status}). Use o km manual.`, detalhe: txt.slice(0, 200) });
      return;
    }
    const j = (await r.json()) as { routes?: { distanceMeters?: number }[] };
    const metros = j.routes?.[0]?.distanceMeters;
    if (metros == null) { res.status(200).json({ disponivel: false, motivo: "Rota não encontrada pra esse endereço. Use o km manual." }); return; }
    res.status(200).json({ disponivel: true, km: Math.round((metros / 1000) * 10) / 10 });
  } catch (e) {
    res.status(200).json({ disponivel: false, motivo: e instanceof Error ? e.message : "Erro ao calcular a rota. Use o km manual." });
  }
}

function safeParse(s: string): unknown { try { return JSON.parse(s); } catch { return null; } }
