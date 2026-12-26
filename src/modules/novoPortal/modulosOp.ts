// Config por restaurante: quais módulos do OPERACIONAL ficam visíveis no kiosk.
//
// Modelo de dados: guardamos a lista de módulos DESATIVADOS (não os ativos).
// Assim o padrão é "tudo ligado" — restaurante sem doc, ou com a lista vazia,
// mostra todos os módulos de SURFACES.op. E um módulo NOVO adicionado ao
// surfaces.tsx aparece automaticamente em todo restaurante (não está em
// `desativados`), sem precisar migrar os docs existentes.
//
// Doc: operacionalModulos/{restaurantId} = { desativados: string[], updatedAt }
import { doc, onSnapshot, setDoc, type Unsubscribe } from "firebase/firestore";
import { db } from "../../core/firebase/config";

const COL = "operacionalModulos";

export type ModulosOpConfig = { desativados: string[] };

/** Ouve a config de um restaurante. cb recebe a lista de ids desativados. */
export function ouvirModulosOp(restaurantId: string, cb: (desativados: string[]) => void): Unsubscribe {
  return onSnapshot(
    doc(db, COL, restaurantId),
    (snap) => {
      const data = snap.data() as { desativados?: unknown } | undefined;
      cb(Array.isArray(data?.desativados) ? (data!.desativados as string[]) : []);
    },
    () => cb([]),
  );
}

/** Grava a lista de ids desativados do restaurante. */
export async function salvarModulosOp(restaurantId: string, desativados: string[]): Promise<void> {
  await setDoc(
    doc(db, COL, restaurantId),
    { desativados, updatedAt: new Date().toISOString() },
    { merge: true },
  );
}
