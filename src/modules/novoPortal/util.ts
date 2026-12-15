// Helpers visuais do portal novo.
export function iniciais(nome?: string): string {
  if (!nome) return "·";
  const p = nome.trim().split(/\s+/);
  return ((p[0]?.[0] || "") + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase();
}

const AV_CORES = ["#0E5F63", "#B07017", "#5B50D6", "#2E7D55", "#B23B3B", "#1F6FB2"];
export function corAvatar(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return AV_CORES[h % AV_CORES.length];
}
