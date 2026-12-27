// Setup inicial do módulo RESERVAS do Sororoca Paraty, direto no Firestore.
// Acha o restaurante pelo nome (/paraty/i), faz login de admin (a regra do
// Firestore exige auth pra escrever) e grava:
//   • saloes/{id}         — 4 salões (modelo "por capacidade")
//   • mesas/{id}          — todas as mesas nomeadas do mapa físico
//   • configReservas/{rid}— janelas (19:00, todo dia menos terça) + duração/antecedência
//
// USO (na raiz do projeto):
//   node scripts/seed-reservas-paraty.mjs
//   → pergunta e-mail e SENHA do admin na hora (senha aparece na tela, mas não
//     passa pelo shell). As chaves do Firebase ele lê do .env.local / .env.
//   Restaurante com nome diferente de "paraty"? Rode com RID=<id> pra forçar.
//   Já existe config e quer sobrescrever? Rode com FORCE=1.
//
// Idempotente: IDs determinísticos (salao_<rid>_<slug>, mesa_<rid>_<numero>) —
// rodar de novo re-grava no mesmo lugar, sem duplicar.

import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import readline from "node:readline";
import { initializeApp } from "firebase/app";
import { getAuth, signInWithEmailAndPassword } from "firebase/auth";
import { getFirestore, collection, getDocs, doc, getDoc, setDoc, query, where } from "firebase/firestore";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

async function carregarEnv() {
  // scripts/.env.seed primeiro: o .env.local do projeto guarda as chaves do
  // Firebase mascaradas ("[SENSITIVE]"); como o 1º valor lido vence, a config
  // web real (pública) do .env.seed tem precedência.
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

// ── SALÕES ───────────────────────────────────────────────────────────────────
// reservavel=false → fica no mapa (mesas), mas NÃO entra nas janelas de reserva.
// Capacidade de reserva = 40% da capacidade física (soma das mesas do salão).
const SALOES = [
  { slug: "superior",  nome: "Salão 1 — Parte superior",     ordem: 1, reservavel: false },
  { slug: "bar",       nome: "Salão 2 — Em frente ao bar",   ordem: 2, reservavel: true  },
  { slug: "cozinha",   nome: "Salão 3 — Em frente à cozinha", ordem: 3, reservavel: true  },
  { slug: "quintal",   nome: "Salão 4 — Quintal",            ordem: 4, reservavel: true  },
];
const PCT_RESERVAVEL = 0.40;          // "a princípio 40% da capacidade do salão"
const PAX_MIN_MESA = 2;               // menor reserva aceita
const PAX_MAX_MESA = 4;               // maior mesa/junção oferecida no form

// ── MESAS (mapa físico) ──────────────────────────────────────────────────────
// [salaoSlug, nome, capacidade, tipoMesa]  — tipoMesa "alta" = balcão.
const MESAS = [
  // Salão 1 — superior (302/303 = balcão de frente p/ janela)
  ["superior", "300", 2, "baixa"], ["superior", "301", 2, "baixa"],
  ["superior", "302", 2, "alta"],  ["superior", "303", 2, "alta"],
  ["superior", "304", 4, "baixa"], ["superior", "305", 4, "baixa"],
  ["superior", "306", 4, "baixa"], ["superior", "307", 4, "baixa"],
  ["superior", "308", 4, "baixa"], ["superior", "309", 4, "baixa"],
  // Salão 2 — frente ao bar (1–6 duplas; 7–11 balcão = 5 lugares)
  ["bar", "1", 2, "baixa"], ["bar", "2", 2, "baixa"], ["bar", "3", 2, "baixa"],
  ["bar", "4", 2, "baixa"], ["bar", "5", 2, "baixa"], ["bar", "6", 2, "baixa"],
  ["bar", "7", 1, "alta"], ["bar", "8", 1, "alta"], ["bar", "9", 1, "alta"],
  ["bar", "10", 1, "alta"], ["bar", "11", 1, "alta"],
  // Salão 3 — frente à cozinha (101–103 duplas; 104–107 balcão = 5 lugares)
  ["cozinha", "101", 2, "baixa"], ["cozinha", "102", 2, "baixa"], ["cozinha", "103", 2, "baixa"],
  ["cozinha", "104", 2, "alta"], ["cozinha", "105", 1, "alta"], ["cozinha", "106", 1, "alta"], ["cozinha", "107", 1, "alta"],
  // Salão 4 — quintal. 201–204 recebem 2 cada individualmente (juntam → 4/6; unir
  // é operação no salão, não capacidade base). 206/207 = 4 (configuráveis p/ 2).
  ["quintal", "200", 4, "baixa"], ["quintal", "201", 2, "baixa"], ["quintal", "202", 2, "baixa"],
  ["quintal", "203", 2, "baixa"], ["quintal", "204", 2, "baixa"], ["quintal", "205", 4, "baixa"],
  ["quintal", "206", 4, "baixa"], ["quintal", "207", 4, "baixa"],
  ["quintal", "208", 2, "baixa"], ["quintal", "209", 2, "baixa"],
];

// ── JANELAS ──────────────────────────────────────────────────────────────────
// Reserva todo dia MENOS terça (dia 2), num único horário: 19:00.
const HORARIO = "19:00";
const DIA_FECHADO = 2;            // 0=dom … 6=sáb → terça fechada
const DURACAO_SLOT_MIN = 90;
const ANTECEDENCIA_DIAS = 90;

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
  const cred = await signInWithEmailAndPassword(auth, email, senha);
  const uid = cred.user.uid;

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
  console.log(`✓ Restaurante = ${restNome} | id = ${rid}`);

  // ── guarda: não sobrescreve sem FORCE ──
  const cfgRef = doc(db, "configReservas", rid);
  const jaCfg = await getDoc(cfgRef);
  const jaSal = await getDocs(query(collection(db, "saloes"), where("restaurantId", "==", rid)));
  if ((jaCfg.exists() || !jaSal.empty) && !process.env.FORCE) {
    console.error(`\n⚠ Já existe reserva configurada (config=${jaCfg.exists()}, salões=${jaSal.size}).`);
    console.error("  Pra sobrescrever, rode de novo com FORCE=1.\n");
    process.exit(1);
  }

  const now = new Date().toISOString();
  const salaoId = (slug) => `salao_${rid}_${slug}`;
  const capFisica = (slug) => MESAS.filter((m) => m[0] === slug).reduce((a, m) => a + m[2], 0);

  // ── salões ──
  let nSal = 0;
  const idsReservaveis = [];
  for (const s of SALOES) {
    const id = salaoId(s.slug);
    const fisica = capFisica(s.slug);
    const cap = s.reservavel ? Math.max(PAX_MIN_MESA, Math.round(fisica * PCT_RESERVAVEL)) : fisica;
    if (s.reservavel) idsReservaveis.push(id);
    const payload = stripUndef({
      id, restaurantId: rid, nome: s.nome, ordem: s.ordem, ativo: true,
      modeloCapacidade: "por_capacidade",
      capacidadeMaxPax: cap,
      paxMinPorMesaCap: PAX_MIN_MESA,
      paxMaxPorMesaCap: Math.min(PAX_MAX_MESA, cap),
      criadoEm: now, criadoPor: uid, atualizadoEm: now,
    });
    await setDoc(doc(db, "saloes", id), payload);
    nSal++;
    console.log(`  salão ${s.nome} · física ${fisica} · reserva ${s.reservavel ? cap + " pax (40%)" : "— (não reservável)"}`);
  }

  // ── mesas ──
  let nMesa = 0;
  for (let i = 0; i < MESAS.length; i++) {
    const [slug, nome, capacidade, tipoMesa] = MESAS[i];
    const id = `mesa_${rid}_${nome}`;
    await setDoc(doc(db, "mesas", id), stripUndef({
      id, restaurantId: rid, nome: String(nome), capacidade,
      salaoId: salaoId(slug), tipoMesa, ativa: true, ordem: i + 1,
    }));
    nMesa++;
  }

  // ── janelas / config ──
  const janelas = [0, 1, 2, 3, 4, 5, 6].map((dia) => ({
    dia,
    slots: dia === DIA_FECHADO ? [] : [{ horario: HORARIO, salaoIds: idsReservaveis }],
  }));
  await setDoc(cfgRef, {
    id: rid, restaurantId: rid, janelas,
    duracaoSlotMin: DURACAO_SLOT_MIN,
    janelaAntecedenciaDias: ANTECEDENCIA_DIAS,
    ...(jaCfg.exists() && jaCfg.data().templateConfirmacao ? { templateConfirmacao: jaCfg.data().templateConfirmacao } : {}),
    atualizadoEm: now, atualizadoPor: uid,
  });

  console.log(`\n✓ Reservas do ${restNome} configuradas:`);
  console.log(`  • ${nSal} salões · ${nMesa} mesas`);
  console.log(`  • Janela: ${HORARIO} todo dia menos terça · salões reserváveis: ${idsReservaveis.length}`);
  console.log(`  • Duração ${DURACAO_SLOT_MIN} min · antecedência ${ANTECEDENCIA_DIAS} dias`);
  console.log("  Abra o módulo Reservas → Config pra ajustar o que quiser.");
  process.exit(0);
}

main().catch((e) => {
  const code = e?.code || "";
  console.error("\n✗ Erro:", e.message || e);
  if (code.includes("invalid-credential") || code.includes("wrong-password") || code.includes("user-not-found")) {
    console.error("  → Senha/e-mail não conferem. Teste o MESMO login no app pra confirmar.");
  } else if (code.includes("permission-denied")) {
    console.error("  → Regra do Firestore barrou a escrita. Confirme que esse login é admin/master.");
  } else if (code.includes("app-check")) {
    console.error("  → App Check bloqueou. Me avise que eu troco de abordagem.");
  }
  process.exit(1);
});
