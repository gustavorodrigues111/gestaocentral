// ════════════════════════════════════════════════════════════════════════════
//  Credenciais de conector POR RESTAURANTE (multi-empresa) — com FALLBACK pro
//  env global. Serve TEF (Smart TEF) e NFC-e (Focus NFe): cada restaurante pode
//  ter seu próprio grupo de credenciais; quem não tiver cai no env global.
//
//  REGRA DE OURO: o env global (sem sufixo) é o comportamento atual. Hoje só
//  Sororoca-SP está configurado nesses envs globais, então SP continua IDÊNTICO
//  — nada aqui muda SP. Um restaurante novo (ex.: Paraty) só passa a usar conta
//  própria quando alguém criar as envs com o sufixo dele; até lá, cai no global.
//
//  Sufixo do rid: o id do restaurante é um auto-id OPACO do Firestore, então por
//  padrão o sufixo é o próprio rid higienizado (A-Z0-9 → "_"). Pra deixar as envs
//  legíveis, dá pra apelidar via o env CONECTOR_ALIAS (JSON rid→apelido):
//      CONECTOR_ALIAS = {"8fK3...":"PARATY","aZ9...":"SP"}
//  Aí as envs ficam: SMARTTEF_TOKEN__PARATY, FOCUS_NFE_CNPJ__PARATY, etc.
//
//  Arquivo prefixado com "_" → a Vercel NÃO o expõe como rota.
// ════════════════════════════════════════════════════════════════════════════

function sanitize(s: string): string {
  return (s || "").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

let aliasCache: Record<string, string> | null = null;
function sufixoDe(rid?: string | null): string {
  if (!rid) return "";
  if (aliasCache === null) {
    try { aliasCache = JSON.parse(process.env.CONECTOR_ALIAS || "{}") as Record<string, string>; }
    catch { aliasCache = {}; }
  }
  const apelido = aliasCache[rid];
  return sanitize(apelido || rid);
}

/**
 * Lê uma env de conector com resolução por restaurante + fallback pro global.
 *   envRid("SMARTTEF_TOKEN", rid)
 *     → process.env["SMARTTEF_TOKEN__<sufixo>"]  (se existir e não-vazia)
 *     → senão process.env["SMARTTEF_TOKEN"]      (global = SP)
 * `rid` vazio/sem sufixo → só o global.
 */
export function envRid(prefix: string, rid?: string | null): string {
  const global = process.env[prefix] || "";
  const suf = sufixoDe(rid);
  if (!suf) return global;
  const perRid = process.env[`${prefix}__${suf}`];
  return (perRid != null && perRid !== "") ? perRid : global;
}

/**
 * True quando existe um GRUPO de credenciais PRÓPRIO pro restaurante, detectado
 * pela env-chave com sufixo (ex.: a subscription key do TEF, ou o token da
 * NFC-e). Útil só pra log/mensagem — a resolução em si é campo a campo via envRid.
 */
export function temContaPropria(chavePrefix: string, rid?: string | null): boolean {
  const suf = sufixoDe(rid);
  if (!suf) return false;
  const v = process.env[`${chavePrefix}__${suf}`];
  return v != null && v !== "";
}

/** Rótulo da conta usada (o apelido/sufixo, ou "global"). Para auditoria/log. */
export function contaLabel(chavePrefix: string, rid?: string | null): string {
  return temContaPropria(chavePrefix, rid) ? sufixoDe(rid) : "global";
}
