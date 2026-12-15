// Logomarca oficial planejamento.app — usa o arquivo enviado (public/brand).
export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <img
      src="/brand/planejamento-icon.png"
      width={size}
      height={size}
      alt="planejamento.app"
      style={{ display: "block", borderRadius: 7 }}
    />
  );
}
