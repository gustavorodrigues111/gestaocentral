// LEITURA (não grava nada): lista os cargos atuais do Sororoca Paraty.
// Serve pra conferir o que já existe antes de popular os cargos novos.
//
// USO (na raiz do projeto):
//   node scripts/cargos-ler.mjs
//   → pergunta e-mail e SENHA do admin na hora (a senha aparece na tela, mas
//     não passa pelo shell). As chaves do Firebase ele lê do .env.local/.env.
//   Restaurante com nome diferente de "paraty"? Rode com RID=<id> pra forçar.
//
// Não escreve em lugar nenhum — pode rodar à vontade.

import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import readline from "node:readline";
import { initializeApp } from "firebase/app";
import { getAuth, signInWithEmailAndPassword } from "firebase/auth";
import { getFirestore, collection, getDocs, query, where } from "firebase/firestore";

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
const brl = (v) => (v === undefined || v === null || v === "") ? "—" : Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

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
  if (!cfg.apiKey) throw new Error("VITE_FIREBASE_API_KEY ausente — rode na raiz do projeto (que tem .env.local).");

  const email = unquote(process.env.SEED_EMAIL) || await pergunta("E-mail do admin", "gustavo@quibebe.com.br");
  const senha = unquote(process.env.SEED_PASSWORD) || await pergunta("Senha do admin (vai aparecer na tela)");
  if (!email || !senha) throw new Error("E-mail/senha vazios.");

  const app = initializeApp(cfg);
  const auth = getAuth(app);
  const db = getFirestore(app);

  console.log("→ login como", email);
  await signInWithEmailAndPassword(auth, email, senha);

  // ── acha o restaurante ──
  let rid = unquote(process.env.RID);
  let restNome = "(RID forçado)";
  if (!rid) {
    console.log("→ procurando o restaurante Sororoca Paraty…");
    const snap = await getDocs(collection(db, "restaurants"));
    const achados = snap.docs.filter((d) => /paraty/i.test(d.data().nome || ""));
    if (achados.length === 0) {
      console.error("Restaurantes:", snap.docs.map((d) => d.data().nome));
      throw new Error("Não achei restaurante com 'paraty' no nome. Rode com RID=<id>.");
    }
    if (achados.length > 1) {
      console.error("Mais de um 'paraty':", achados.map((d) => `${d.data().nome} = ${d.id}`));
      throw new Error("Ambíguo — rode com RID=<id> do Sororoca Paraty.");
    }
    rid = achados[0].id;
    restNome = achados[0].data().nome;
  }
  console.log(`✓ Restaurante = ${restNome} | id = ${rid}\n`);

  // ── lê os cargos ──
  const snap = await getDocs(query(collection(db, "cargos"), where("restaurantId", "==", rid)));
  const cargos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  cargos.sort((a, b) => (a.ordem ?? 999) - (b.ordem ?? 999) || String(a.nome).localeCompare(String(b.nome)));

  console.log(`═══ ${cargos.length} cargo(s) cadastrado(s) no ${restNome} ═══\n`);
  if (cargos.length === 0) {
    console.log("(nenhum cargo cadastrado — está vazio, dá pra criar os 20 do zero)");
  } else {
    for (const c of cargos) {
      const flags = [
        c.ativo === false ? "INATIVO" : "ativo",
        c.semGorjeta ? "semGorjeta" : `pontos=${c.pontos ?? 0}`,
        c.recebeProducao ? "recebeProducao" : null,
        c.descricao ? "tem descrição" : null,
        c.contrato ? "tem contrato" : null,
      ].filter(Boolean).join(", ");
      console.log(`• ${c.nome}`);
      console.log(`    área=${c.area || "—"} | vínculo=${c.tipoVinculo || "—"} | salarioBase=${brl(c.salarioBase)} | ${flags}`);
      console.log(`    id=${c.id}`);
    }
  }
  console.log("\n(leitura concluída — nada foi gravado)");
  process.exit(0);
}

main().catch((e) => { console.error("\n✗ ERRO:", e.message || e); process.exit(1); });
