// Preferência de CASCA do MASTER durante a transição v1 → v2.
//   "v2" (padrão) = portal novo (/novo). "v1" = admin legado (AppShell).
// Só o master usa (toggle no menu do usuário, nas duas cascas). Guardado por
// dispositivo em localStorage — cada host é uma origem isolada, então a escolha
// vale por navegador/host. Lido no ProtectedShell pra decidir qual casca montar.
const CASCA_KEY = "casca_pref";

export function getCascaPref(): "v1" | "v2" {
  try { return localStorage.getItem(CASCA_KEY) === "v1" ? "v1" : "v2"; } catch { return "v2"; }
}

export function setCascaPref(v: "v1" | "v2"): void {
  try { localStorage.setItem(CASCA_KEY, v); } catch { /* */ }
}
