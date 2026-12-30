// ════════════════════════════════════════════════════════════════════════════
//  Erro de cache local (IndexedDB) do Firestore.
//
//  O Firestore grava TODA mutação primeiro no IndexedDB do navegador e só
//  depois sincroniza com o servidor. Quando o navegador perde a conexão com o
//  IndexedDB — comum em celular (aba em segundo plano), navegação privada,
//  pouco armazenamento ou várias abas/dispositivos no mesmo cache — a gravação
//  local falha com IndexedDbTransactionError / code=unavailable /
//  "Connection to Indexed Database server lost". Nesse caso a ação NÃO foi
//  salva (nem chegou ao servidor) e o certo é recarregar a página.
//
//  Não é bug da tela que disparou: é limitação conhecida do SDK web. Em vez de
//  jogar a mensagem técnica crua pro usuário, detectamos esse erro e mostramos
//  um banner global pedindo pra recarregar (ver CacheIndexedDbBanner).
// ════════════════════════════════════════════════════════════════════════════

export const EVENTO_CACHE_CAIU = "gc:cache-indexeddb-caiu";

/** True se o erro é queda da conexão com o cache local (IndexedDB) do Firestore. */
export function ehErroCacheIndexedDb(e: unknown): boolean {
  if (!e) return false;
  const err = e as { name?: unknown; code?: unknown; message?: unknown };
  const nome = String(err.name ?? "");
  const msg = String(err.message ?? "");
  const code = String(err.code ?? "");
  if (nome === "IndexedDbTransactionError") return true;
  if (/IndexedDbTransactionError/i.test(msg)) return true;
  if (/Connection to Indexed Database server lost/i.test(msg)) return true;
  // FirestoreError "unavailable" vindo da camada de persistência local.
  if (
    (code === "unavailable" || /code=unavailable/i.test(msg)) &&
    /indexed\s?db|persist|local (write )?mutations/i.test(msg)
  ) {
    return true;
  }
  return false;
}

/**
 * Se `e` for um erro de cache, sinaliza o banner global e devolve true
 * (pra quem chamou dar `return` e não mostrar a mensagem técnica crua).
 */
export function reportarErroCache(e: unknown): boolean {
  if (!ehErroCacheIndexedDb(e)) return false;
  try {
    window.dispatchEvent(new CustomEvent(EVENTO_CACHE_CAIU));
  } catch {
    /* ambiente sem window — ignora */
  }
  return true;
}

/**
 * Mensagem de erro pronta pra um `setErro(...)`: se foi queda de cache,
 * aciona o banner global e devolve um texto amigável; senão, devolve
 * `prefixo` + a mensagem do erro (o comportamento antigo).
 */
export function mensagemErro(e: unknown, prefixo: string): string {
  if (reportarErroCache(e)) {
    return "A conexão com o cache do navegador caiu. Recarregue a página e tente de novo (a ação não foi salva).";
  }
  return prefixo + (e instanceof Error ? e.message : "?");
}
