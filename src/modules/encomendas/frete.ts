// Cálculo de frete da encomenda (puro, sem rede).
//
// Fórmula do briefing:
//   frete = máximo(mínimo, arredondar_pra_cima(km × (1 + margem) × porKm))
//   acima de maxKm de rota → não calcula: "combinar com o gerente".
//
// A distância de rota (km) vem da Routes API (api/encomendas-frete) ou, se a
// chave não estiver configurada, é digitada à mão pela equipe.

import type { EncomendaConfig } from "../../core/types";

export const FRETE_DEFAULT: Omit<EncomendaConfig, "restaurantId"> = {
  fretePorKm: 5,
  freteMargem: 0.15,
  freteMinimo: 20,
  freteMaxKm: 15,
  origemEndereco: "",   // cada restaurante informa o endereço da loja na aba Frete
};

export function configComDefaults(c: EncomendaConfig | null, rid: string): EncomendaConfig {
  return {
    restaurantId: rid,
    fretePorKm: c?.fretePorKm ?? FRETE_DEFAULT.fretePorKm,
    freteMargem: c?.freteMargem ?? FRETE_DEFAULT.freteMargem,
    freteMinimo: c?.freteMinimo ?? FRETE_DEFAULT.freteMinimo,
    freteMaxKm: c?.freteMaxKm ?? FRETE_DEFAULT.freteMaxKm,
    origemEndereco: c?.origemEndereco ?? FRETE_DEFAULT.origemEndereco,
    origemCep: c?.origemCep, origemRua: c?.origemRua, origemNumero: c?.origemNumero,
    origemComplemento: c?.origemComplemento, origemBairro: c?.origemBairro,
    origemCidade: c?.origemCidade, origemUf: c?.origemUf,
  };
}

export type FreteCalc = {
  km: number | null;
  kmMargem: number | null;
  bruto: number | null;
  valor: number;        // arredondado, com mínimo aplicado
  foraDeArea: boolean;  // acima do limite
  pendente: boolean;    // ainda não tem km (precisa calcular/digitar)
};

/** Calcula o frete a partir do km de rota e da config. km null = pendente. */
export function calcularFrete(kmRota: number | null | undefined, cfg: EncomendaConfig): FreteCalc {
  if (kmRota == null || !Number.isFinite(kmRota)) {
    return { km: null, kmMargem: null, bruto: null, valor: 0, foraDeArea: false, pendente: true };
  }
  const kmMargem = kmRota * (1 + cfg.freteMargem);
  const bruto = kmMargem * cfg.fretePorKm;
  const valor = Math.ceil(Math.max(cfg.freteMinimo, bruto));
  return {
    km: kmRota,
    kmMargem,
    bruto,
    valor,
    foraDeArea: kmRota > cfg.freteMaxKm,
    pendente: false,
  };
}
