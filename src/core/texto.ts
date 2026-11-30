// Normaliza texto pra BUSCA: remove acento e caixa. Use nos DOIS lados (termo
// digitado e campo pesquisado) pra "acai" achar "açaí", "pao" achar "pão" etc.
// Não faz trim do campo (preserva semântica de substring); faça trim do termo.
export const semAcento = (s?: string | null): string =>
  (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
