// ════════════════════════════════════════════════════════════════════════════
//  /api/site-dados?rid=<restaurantId> — espelho público (só-leitura) do
//  `sitesConfig/{rid}` para sites autorais hospedados fora do app (ex.: o site
//  do Sororoca Paraty). O HTML é escrito à mão, mas NÃO tem os dados embutidos:
//  horário, exceções (dias especiais), cardápio, reserva e endereço vêm daqui em
//  runtime. Assim, quando o admin muda a config, o site acompanha sem re-subir o
//  HTML.
//
//  Expõe só o que é público de qualquer forma (a própria tela pública do app lê
//  `sitesConfig` sem login). Nenhum dado sensível. Leitura no servidor via
//  usuário de serviço (_firestoreRest) pra não depender das regras do cliente e
//  pra poder liberar CORS (o site roda noutra origem).
// ════════════════════════════════════════════════════════════════════════════
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { firestoreLer } from "./_firestoreRest.js";

export const config = { maxDuration: 15 };

// doc id do Firestore: alfanumérico (os rids do projeto têm 20 chars)
const ridOk = (s: string) => /^[A-Za-z0-9]{1,64}$/.test(s);

type Turno = { abre?: string; fecha?: string };
type Rec = Record<string, unknown>;

// hoje em America/Sao_Paulo (YYYY-MM-DD) pra filtrar exceções passadas
function hojeSP(): string {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return f.format(new Date()); // en-CA => YYYY-MM-DD
}

function str(v: unknown): string {
  return typeof v === "string" ? v : v != null ? String(v) : "";
}
function turnos(v: unknown): Turno[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((t) => {
      const o = (t || {}) as Rec;
      return { abre: str(o.abre), fecha: str(o.fecha) };
    })
    .filter((t) => t.abre || t.fecha);
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  if (req.method !== "GET") {
    res.status(405).json({ error: "Método não permitido." });
    return;
  }

  const rid = str(req.query.rid);
  if (!ridOk(rid)) {
    res.status(400).json({ error: "rid inválido." });
    return;
  }

  let cfg: Rec | null;
  try {
    cfg = await firestoreLer("sitesConfig", rid);
  } catch (e) {
    res.status(502).json({ error: e instanceof Error ? e.message : "Falha ao ler a configuração." });
    return;
  }
  if (!cfg) {
    res.status(404).json({ error: "Site não configurado para esse restaurante." });
    return;
  }

  const end = (cfg.endereco || {}) as Rec;
  const linhaEndereco = [
    [str(end.rua), str(end.numero)].filter(Boolean).join(", "),
    str(end.complemento),
    str(end.bairro),
    str(end.cidade),
    str(end.uf),
  ]
    .filter(Boolean)
    .join(" · ");

  // horários: 7 dias, normalizados
  const horarios = (Array.isArray(cfg.horarios) ? cfg.horarios : [])
    .map((h) => {
      const o = (h || {}) as Rec;
      return {
        dia: typeof o.dia === "number" ? o.dia : Number(o.dia) || 0,
        fechado: o.fechado === true,
        turnos: o.fechado === true ? [] : turnos(o.turnos),
      };
    })
    .sort((a, b) => a.dia - b.dia);

  // exceções: só de hoje pra frente, ordenadas, no máximo 40
  const hoje = hojeSP();
  const excecoes = (Array.isArray(cfg.excecoes) ? cfg.excecoes : [])
    .map((x) => {
      const o = (x || {}) as Rec;
      return {
        data: str(o.data),
        fechado: o.fechado === true,
        turnos: o.fechado === true ? [] : turnos(o.turnos),
        motivo: str(o.motivo),
      };
    })
    .filter((x) => x.data && x.data >= hoje)
    .sort((a, b) => a.data.localeCompare(b.data))
    .slice(0, 40);

  const redes = (Array.isArray(cfg.redes) ? cfg.redes : [])
    .map((r) => {
      const o = (r || {}) as Rec;
      return { tipo: str(o.tipo), url: str(o.url), label: str(o.label) };
    })
    .filter((r) => r.url);

  const feat = (cfg.features || {}) as Rec;

  const out = {
    rid,
    slug: str(cfg.slug),
    endereco: {
      rua: str(end.rua),
      numero: str(end.numero),
      complemento: str(end.complemento),
      bairro: str(end.bairro),
      cidade: str(end.cidade),
      uf: str(end.uf),
      cep: str(end.cep),
      googleMapsUrl: str(end.googleMapsUrl),
      linha: linhaEndereco,
    },
    telefone: str(cfg.telefone),
    emailContato: str(cfg.emailContato),
    horarios,
    excecoes,
    cardapio: {
      modo: str(cfg.cardapioModo) || "pdf",
      pdfPt: str(cfg.cardapioPdfPtUrl),
      pdfEn: str(cfg.cardapioPdfEnUrl),
      pdfVinhos: str(cfg.cardapioPdfVinhosUrl),
    },
    reservas: {
      modo: str(cfg.reservasModo) || "interno",
      urlExterna: str(cfg.reservasUrlExterna),
      internoPath: "/reservas/" + rid,
    },
    redes,
    features: {
      hasReservas: feat.hasReservas === true,
      hasCardapio: feat.hasCardapio !== false,
      hasHorario: feat.hasHorario !== false,
      hasSobre: feat.hasSobre !== false,
      hasContato: feat.hasContato !== false,
      hasDelivery: feat.hasDelivery === true,
      hasEventos: feat.hasEventos === true,
    },
    geradoEm: new Date().toISOString(),
  };

  // cache leve: 5 min no cliente/CDN, serve stale por 1h enquanto revalida
  res.setHeader("Cache-Control", "public, max-age=300, s-maxage=300, stale-while-revalidate=3600");
  res.status(200).json(out);
}
