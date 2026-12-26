// Ciclo de vida do VÍNCULO (empregado) por empresa — modelo "ativo derivado".
//
// A Pessoa é fonte única; cada vínculo de trabalho é um `empregado` por empresa,
// com ciclo próprio. "Ativa" da pessoa é DERIVADA: ela é ativa enquanto tiver
// ≥1 vínculo ativo. Assim dá pra ENCERRAR o vínculo numa empresa e ABRIR em
// outra (transferência A→B) sem reativar a empresa anterior.
//
// Encerrar 1 vínculo ≠ inativar a pessoa inteira (InativarModal faz isso, pra
// quem saiu de tudo). Aqui encerramos só o empregado daquela empresa e
// recomputamos o "ativa".
import { arrayRemove, collection, deleteField, doc, getDocs, query, updateDoc, where } from "firebase/firestore";
import { db } from "../firebase/config";
import { logAudit } from "../audit/versionedChange";
import { registrarDemissao } from "../../modules/trilha/autoEventos";
import { desativarExamesPorDemissao } from "../../modules/exames/gerador";
import type { Empregado } from "../types";

type Ator = { id: string; nome?: string | null };

// Primeiro dia FORA = último dia trabalhado + 1 (UTC, sem fuso).
function nextDay(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/**
 * Encerra UM vínculo (empregado) numa empresa: fecha o período vigente
 * (demissao = últimoDia + 1), estaAtivo=false, demitidoEm. Replica os efeitos
 * do desligamento (trilha + exames) e recomputa o "ativa" da pessoa.
 * NÃO inativa a pessoa globalmente — só este vínculo.
 */
export async function encerrarVinculoEmpregado(
  emp: Empregado,
  ultimoDia: string,
  motivo: string,
  me: Ator,
): Promise<void> {
  const demitidoEm = nextDay(ultimoDia);
  const periodos = (emp.periodos || []).map((p, idx, arr) =>
    idx === arr.length - 1 && !p.demissao
      ? { ...p, demissao: demitidoEm, motivoDemissao: motivo }
      : p,
  );
  await updateDoc(doc(db, "empregados", emp.id), { periodos, estaAtivo: false, demitidoEm });
  await logAudit({
    entityType: "empregado",
    entityId: emp.id,
    restaurantId: emp.restaurantId,
    acao: "demitido",
    diff: { demitidoEm: { antes: null, depois: demitidoEm } },
    motivo,
    registradoPor: me.id,
  });
  try {
    await registrarDemissao({
      restaurantId: emp.restaurantId,
      empregadoId: emp.id,
      empregadoNome: emp.nome,
      ultimoDia,
      motivo,
      registradoPor: me.id,
    });
  } catch (e) { console.warn("[encerrarVinculo] trilha:", e); }
  try {
    await desativarExamesPorDemissao(emp.id, { id: me.id, nome: me.nome || "" }, motivo);
  } catch (e) { console.warn("[encerrarVinculo] exames:", e); }

  // Revoga o ACESSO da pessoa a esta empresa — senão um demitido continua
  // enxergando (e mexendo) nos módulos da empresa que deixou.
  if (emp.pessoaId) {
    await revogarAcessoEmpresa(emp.pessoaId, emp.restaurantId);
    await recomputarPessoaAtiva(emp.pessoaId, me);
  }
}

/**
 * Corta todo o acesso de uma pessoa a UMA empresa: tira o rid de restaurantIds
 * e apaga permissions/profileIds/specialPermissions/vinculos daquela empresa.
 * O histórico (empregado com demissão) é preservado; só o acesso vivo some.
 * Idempotente (arrayRemove/deleteField em chave ausente não dão erro).
 */
export async function revogarAcessoEmpresa(pessoaId: string, rid: string): Promise<void> {
  await updateDoc(doc(db, "pessoas", pessoaId), {
    restaurantIds: arrayRemove(rid),
    [`permissions.${rid}`]: deleteField(),
    [`profileIds.${rid}`]: deleteField(),
    [`specialPermissions.${rid}`]: deleteField(),
    [`vinculos.${rid}`]: deleteField(),
  });
}

/**
 * Recomputa pessoa.ativa a partir dos vínculos (modelo derivado):
 *  - tem ≥1 empregado ativo → ativa=true
 *  - tem empregados, todos encerrados → ativa=false (+ inativadaEm)
 *  - NÃO tem nenhum empregado → não mexe (pode ser prestador/master/diretoria
 *    sem vínculo de trabalho; "ativa" desses é gerido à parte).
 */
export async function recomputarPessoaAtiva(pessoaId: string, me?: Ator): Promise<void> {
  const snap = await getDocs(query(collection(db, "empregados"), where("pessoaId", "==", pessoaId)));
  if (snap.empty) return;
  const algumAtivo = snap.docs.some((d) => (d.data() as Empregado).estaAtivo !== false);
  await updateDoc(
    doc(db, "pessoas", pessoaId),
    algumAtivo
      ? { ativa: true }
      : { ativa: false, inativadaEm: new Date().toISOString(), ...(me ? { inativadaPor: me.id } : {}) },
  );
}
