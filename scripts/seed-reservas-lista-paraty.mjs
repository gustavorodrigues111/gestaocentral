// Sobe uma LISTA de reservas do Sororoca Paraty direto no Firestore.
// Cada reserva vira: reservas/{id} (sem PII) + reservasPII/{id} (nome/telefone).
// Login de admin (regra do Firestore exige auth). Config web do Firebase vem de
// scripts/.env.seed (o .env.local guarda os valores mascarados).
//
// USO (na raiz do projeto):
//   node scripts/seed-reservas-lista-paraty.mjs
//   → pergunta e-mail/senha do admin. RID=<id> força o restaurante. FORCE não é
//     necessário: IDs determinísticos (res_<rid>_lote1_<n>) → re-rodar re-grava.

import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import readline from "node:readline";
import { initializeApp } from "firebase/app";
import { getAuth, signInWithEmailAndPassword } from "firebase/auth";
import { getFirestore, collection, getDocs, doc, setDoc } from "firebase/firestore";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

async function carregarEnv() {
  for (const nome of ["scripts/.env.seed", ".env.local", ".env"]) {
    try {
      const txt = await fs.readFile(path.join(ROOT, nome), "utf8");
      for (const linha of txt.split("\n")) {
        const m = linha.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
        if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
      }
    } catch { /* arquivo pode não existir */ }
  }
}
function pergunta(label, padrao = "") {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((res) => rl.question(`${label}${padrao ? ` [${padrao}]` : ""}: `, (a) => { rl.close(); res((a || padrao).trim()); }));
}
const unquote = (s) => (s || "").replace(/^["']|["']$/g, "");
const stripUndef = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

// ── RESERVAS A SUBIR ──────────────────────────────────────────────────────────
// telefone undefined = "falta". obs = coluna "Origem" (preservada em observações).
const HORARIO = "19:00";
const RESERVAS = [
  { data: "2026-12-28", nome: "Quentin Mahe",      pessoas: 8, telefone: undefined,       obs: "Thiago, grupo Sócios" },
  { data: "2026-12-28", nome: "Fernanda Candiota", pessoas: 4, telefone: "11 99822-3432", obs: "Direct" },
  { data: "2026-12-28", nome: "Bruna Miranda",     pessoas: 2, telefone: "21 99117-6296", obs: "Direct" },
  { data: "2027-01-02", nome: "Luna Perosa",       pessoas: 8, telefone: "11 99221-4430", obs: "Direct" },
  { data: "2027-01-02", nome: "Clarissa Martins",  pessoas: 2, telefone: undefined,       obs: "Direct" },
];

async function main() {
  await carregarEnv();
  const cfg = {
    apiKey: process.env.VITE_FIREBASE_API_KEY,
    authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: process.env.VITE_FIREBASE_PROJECT_ID || "gestaocentral-85b13",
    storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: process.env.VITE_FIREBASE_APP_ID,
  };
  if (!cfg.apiKey) throw new Error("VITE_FIREBASE_API_KEY ausente — rode na raiz do projeto.");

  const email = unquote(process.env.SEED_EMAIL) || await pergunta("E-mail do admin", "gustavo@quibebe.com.br");
  const senha = unquote(process.env.SEED_PASSWORD) || await pergunta("Senha do admin (vai aparecer na tela)");
  if (!email || !senha) throw new Error("E-mail/senha vazios.");

  const app = initializeApp(cfg);
  const auth = getAuth(app);
  const db = getFirestore(app);

  console.log("→ login como", email);
  const cred = await signInWithEmailAndPassword(auth, email, senha);
  const uid = cred.user.uid;

  let rid = unquote(process.env.RID);
  let restNome = "(RID forçado)";
  if (!rid) {
    console.log("→ procurando o restaurante Sororoca Paraty…");
    const snap = await getDocs(collection(db, "restaurants"));
    const achados = snap.docs.filter((d) => /paraty/i.test(d.data().nome || ""));
    if (achados.length !== 1) {
      console.error("Candidatos:", achados.map((d) => `${d.data().nome}=${d.id}`));
      throw new Error("Restaurante ambíguo/não achado — rode com RID=<id>.");
    }
    rid = achados[0].id; restNome = achados[0].data().nome;
  }
  console.log(`✓ Restaurante = ${restNome} | id = ${rid}`);

  const now = new Date().toISOString();
  let n = 0;
  for (let i = 0; i < RESERVAS.length; i++) {
    const r = RESERVAS[i];
    const id = `res_${rid}_lote1_${i + 1}`;      // determinístico → idempotente
    // Doc principal (sem PII)
    await setDoc(doc(db, "reservas", id), stripUndef({
      id, restaurantId: rid,
      data: r.data, horario: HORARIO, pessoas: r.pessoas,
      clienteId: null, eventoId: null,
      mesaId: null, mesaIds: null,
      status: "pendente",
      origem: "interno",
      confirmadaEm: null, chegouEm: null, canceladaEm: null,
      registradoEm: now, registradoPor: uid, atualizadoEm: now,
    }));
    // PII (auth-only)
    await setDoc(doc(db, "reservasPII", id), stripUndef({
      id, restaurantId: rid, data: r.data,
      clienteNomeSnapshot: r.nome,
      clienteTelefoneSnapshot: r.telefone,
      observacoes: r.obs || undefined,
      registradoEm: now,
    }), { merge: true });
    n++;
    console.log(`  ✓ ${r.data} 19h · ${r.nome} · ${r.pessoas}p · ${r.telefone || "sem telefone"} · ${r.obs}`);
  }

  console.log(`\n✓ ${n} reservas subidas no ${restNome} (status: pendente).`);
  console.log("  Abra Reservas → Reservas / Agenda pra ver e atribuir mesa/salão.");
  process.exit(0);
}

main().catch((e) => {
  const code = e?.code || "";
  console.error("\n✗ Erro:", e.message || e);
  if (code.includes("invalid-credential") || code.includes("wrong-password") || code.includes("user-not-found")) {
    console.error("  → Senha/e-mail não conferem.");
  } else if (code.includes("permission-denied")) {
    console.error("  → Regra do Firestore barrou. Confirme login admin/master.");
  }
  process.exit(1);
});
