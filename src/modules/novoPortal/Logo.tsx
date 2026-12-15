// Logomarca planejamento.app — ícone (quadrado navy + "p" creme + marca de régua
// terracota) desenhado em SVG pra ficar nítido em qualquer tamanho e tema.
const NAVY = "#16243E";
const CREAM = "#F2ECE0";
const TERRA = "#B5673E";

export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-label="planejamento.app">
      <rect width="48" height="48" rx="11" fill={NAVY} />
      {/* p — haste com topo chanfrado + barriga */}
      <path d="M16.6 16.3 L24 12.4 V37.6 H16.6 Z" fill={CREAM} />
      <circle cx="26.4" cy="22" r="9.6" fill={CREAM} />
      <circle cx="28.3" cy="21.3" r="4" fill={NAVY} />
      {/* marca de régua (timeline) em terracota */}
      <rect x="11.5" y="39" width="25" height="2.6" rx="1.3" fill={TERRA} />
      <rect x="20.7" y="34.4" width="2.6" height="10.8" rx="1.3" fill={TERRA} />
    </svg>
  );
}
