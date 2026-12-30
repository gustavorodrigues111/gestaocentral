// Reorganiza os cargos do Sororoca Paraty conforme a CCT 2026/2028 (PDFs de
// Remuneração e de Funções/atividades). Reaproveita os cargos atuais que já
// batem (renomeia pro padrão CCT, preenche salário base + adicionais explícitos
// + descrição), cria os que faltam e INATIVA os que a CCT não prevê.
//
// NÃO mexe em: "Estagiário de cozinha" e "Cozinheiro(a) Terceirizado(a)".
// NÃO mexe em pontos de gorjeta dos reaproveitados (mantém os atuais).
// recebeProducao = false em todos (definição do cliente).
//
// USO (na raiz do projeto):
//   node scripts/cargos-paraty-cct.mjs           → DRY-RUN (só mostra o plano)
//   APPLY=1 node scripts/cargos-paraty-cct.mjs   → aplica de verdade
//   → pergunta e-mail e SENHA do admin na hora (senha aparece na tela, não passa
//     pelo shell). Chaves do Firebase lidas do .env.local/.env.
//   Restaurante com nome != "paraty"? Rode com RID=<id>.
//
// Idempotente: reaproveitados por id atual; criados com id determinístico
// (cargo_<rid>_<slug>); inativação só marca ativo=false.

import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import readline from "node:readline";
import { initializeApp } from "firebase/app";
import { getAuth, signInWithEmailAndPassword } from "firebase/auth";
import { getFirestore, collection, getDocs, doc, setDoc, updateDoc, query, where } from "firebase/firestore";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const APPLY = !!process.env.APPLY;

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
const brl = (v) => v == null ? "—" : Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const slugify = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/[()]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

// ── Descrições (função + atividades do nível, dos PDFs) ───────────────────────
const COMUNS = "\n\nComuns a todos os cargos: limpeza e organização; produção e preparação; recebimento, conferência e armazenamento de compras; transferências entre estoques; contagens e controle de validade; montagem, abertura e fechamento da casa; apoio a outros setores; treinamentos e reuniões. Cumpre normas de higiene e segurança, usa uniforme e EPI e registra o ponto.";

const FN = {
  subchefe: "Coordena a cozinha no dia a dia e garante o padrão dos pratos: conduz o serviço e distribui a equipe entre as praças, prepara e finaliza pratos, confere fichas técnicas, porcionamento e desperdício, recebe e confere pescados e insumos, organiza produção, estoques e pedidos de compra da cozinha, orienta e treina os cozinheiros e acompanha os controles de higiene, temperatura e validade.",
  chefeFila: "Coordena o salão durante o turno e atende clientes: supervisiona abertura e fechamento do salão, distribui praças e acompanha os tempos de atendimento, atende mesas e recebe clientes, filas e reservas, resolve ocorrências, orienta e treina garçons e cumins, confere contagens e pedidos de compra do salão e opera, abre e fecha o caixa.",
  cozinheiro: "Prepara alimentos nas praças e na produção, conforme as fichas técnicas (o cargo é o mesmo para serviço e produção): organiza a praça, prepara, finaliza e monta pratos (praça fria, fritadeira, fogão, forno a carvão e montagem), executa produções (caldos, molhos, bases, limpeza e porcionamento de pescados), etiqueta e controla validade e armazenamento, apoia o recebimento e a organização dos estoques e limpa a praça.",
  garcom: "Atende as mesas, serve alimentos e bebidas e recebe pagamentos: monta e desmonta o salão, apresenta o cardápio e sugere pratos e bebidas, registra pedidos no sistema, serve e recolhe louças, copos e talheres, acompanha o tempo dos pedidos com a cozinha e o bar, abastece geladeiras e estações, limpa e organiza o salão e fecha contas, recebe pagamentos e opera o caixa ou PDV.",
  cumim: "Dá apoio aos garçons e à recepção de clientes: pole louças, copos e talheres e monta mesas e estações, leva pratos e bebidas às mesas e recolhe o que foi usado, limpa e organiza o salão e o passe, abastece geladeiras e estações, faz a comunicação entre salão, cozinha e bar e recepciona clientes quando escalado.",
  bartender: "Prepara bebidas, atende clientes no bar e cuida do estoque do bar: prepara o bar antes do serviço, faz drinques clássicos e da casa, doses, vinhos e bebidas sem álcool conforme as receitas, atende e registra pedidos, fecha contas, recebe pagamentos e opera o caixa ou PDV, controla entradas, saídas, validade e armazenamento e limpa bancada, geladeiras, utensílios e copos.",
  barback: "Dá apoio ao bartender: abastece o bar com gelo, bebidas, frutas, copos e materiais, corta frutas e prepara insumos e guarnições conforme as receitas, lava, pole e organiza copos e utensílios, limpa e organiza o bar e o estoque de bebidas e leva bebidas do bar às estações do salão.",
  auxLimpeza: "Limpa e conserva todas as áreas do restaurante: salão, cozinha, corredores, quintal e áreas de apoio, higieniza os banheiros de clientes e empregados com coleta do lixo (atribuição exclusiva deste cargo, que não manipula alimentos), recolhe, separa e leva o lixo, lava louças, panelas e utensílios, repõe materiais de higiene e controla e armazena os produtos de limpeza.",
};
const NV = (fn, nivel) => fn + "\n\n" + nivel + COMUNS;

// ── Os 20 cargos CCT ──────────────────────────────────────────────────────────
// reuse = nome EXATO do cargo atual a reaproveitar (ou null = criar novo).
// base/prod/quebra/insal em R$. pontos = gorjeta.
const TARGETS = [
  // Cozinha
  { nome: "Subchefe de cozinha", area: "Cozinha", reuse: "Subchefe de cozinha I", pontos: 8.5, base: 2857.14, prod: 142.86, desc: NV(FN.subchefe, "Liderança da cozinha.") },
  { nome: "Cozinheiro 1", area: "Cozinha", reuse: "Cozinheiro(a) I", pontos: 7, base: 2380.95, prod: 119.05, desc: NV(FN.cozinheiro, "Nível 1: domina todas as praças, orienta os demais cozinheiros e apoia os pedidos de compra.") },
  { nome: "Cozinheiro 2", area: "Cozinha", reuse: "Cozinheiro(a) II", pontos: 6, base: 2142.86, prod: 107.14, desc: NV(FN.cozinheiro, "Nível 2: domina mais de uma praça com autonomia e faz contagens de estoque.") },
  { nome: "Cozinheiro 3 (entrada)", area: "Cozinha", reuse: "Cozinheiro(a) III", pontos: 5, base: 1904.76, prod: 95.24, desc: NV(FN.cozinheiro, "Nível 3 (entrada): executa uma ou mais praças com orientação.") },
  // Salão
  { nome: "Chefe de fila", area: "Salão", reuse: "Chefe de fila I", pontos: 9, base: 2759.92, prod: 138.00, quebra: 102.08, desc: NV(FN.chefeFila, "Liderança do salão.") },
  { nome: "Garçom 1", area: "Salão", reuse: "Garçom/Garçonete I", pontos: 7.5, base: 2283.73, prod: 114.19, quebra: 102.08, desc: NV(FN.garcom, "Nível 1: abre e fecha o caixa, faz pedidos de compra, treina garçons e apoia a abertura e o fechamento da casa.") },
  { nome: "Garçom 2", area: "Salão", reuse: "Garçom/Garçonete II", pontos: 6.5, base: 2045.64, prod: 102.28, quebra: 102.08, desc: NV(FN.garcom, "Nível 2: atende com autonomia, faz contagens e preenche os controles do salão.") },
  { nome: "Garçom 3 (entrada)", area: "Salão", reuse: "Garçom/Garçonete III", pontos: 5.5, base: 1807.54, prod: 90.38, quebra: 102.08, desc: NV(FN.garcom, "Nível 3 (entrada): atende sua praça com orientação.") },
  { nome: "Cumim 1", area: "Salão", reuse: null, pontos: 4.5, base: 2095.24, prod: 104.76, desc: NV(FN.cumim, "Nível 1: organiza o apoio do salão e orienta os demais cumins.") },
  { nome: "Cumim 2", area: "Salão", reuse: "Cumin", pontos: 4, base: 1904.76, prod: 95.24, desc: NV(FN.cumim, "Nível 2: executa as rotinas com autonomia e faz contagens de materiais do salão.") },
  { nome: "Cumim 3 (entrada)", area: "Salão", reuse: null, pontos: 3.5, base: 1743.00, prod: 87.15, desc: NV(FN.cumim, "Nível 3 (entrada): executa as rotinas de apoio com orientação.") },
  // Bar
  { nome: "Bartender 1", area: "Bar", reuse: "Bartender I", pontos: 8, base: 2283.73, prod: 114.19, quebra: 102.08, desc: NV(FN.bartender, "Nível 1: faz os pedidos de compra, controla perdas e treina a equipe do bar.") },
  { nome: "Bartender 2", area: "Bar", reuse: "Bartender II", pontos: 7.5, base: 2045.64, prod: 102.28, quebra: 102.08, desc: NV(FN.bartender, "Nível 2: trabalha com autonomia e faz as contagens de estoque.") },
  { nome: "Bartender 3 (entrada)", area: "Bar", reuse: "Bartender III", pontos: 7, base: 1807.54, prod: 90.38, quebra: 102.08, desc: NV(FN.bartender, "Nível 3 (entrada): executa a carta de bebidas com orientação.") },
  { nome: "Barback 1", area: "Bar", reuse: null, pontos: 4.5, base: 2095.24, prod: 104.76, desc: NV(FN.barback, "Nível 1: produz insumos do bar e apoia o preparo de bebidas simples.") },
  { nome: "Barback 2", area: "Bar", reuse: "Barback", pontos: 4, base: 1904.76, prod: 95.24, desc: NV(FN.barback, "Nível 2: executa as rotinas com autonomia e faz contagens de insumos.") },
  { nome: "Barback 3 (entrada)", area: "Bar", reuse: null, pontos: 3.5, base: 1743.00, prod: 87.15, desc: NV(FN.barback, "Nível 3 (entrada): executa as rotinas de apoio com orientação.") },
  // Limpeza (insalubridade conforme laudo)
  { nome: "Auxiliar de limpeza 1", area: "Limpeza", reuse: "Auxiliar de limpeza I", pontos: 4, base: 2095.24, prod: 104.76, insal: 697.20, desc: NV(FN.auxLimpeza, "Nível 1: organiza a rotina de limpeza, orienta os demais auxiliares e apoia os pedidos de compra de materiais.") },
  { nome: "Auxiliar de limpeza 2", area: "Limpeza", reuse: "Auxiliar de limpeza II", pontos: 3, base: 1904.76, prod: 95.24, insal: 697.20, desc: NV(FN.auxLimpeza, "Nível 2: executa as rotinas com autonomia e faz contagens de materiais.") },
  { nome: "Auxiliar de limpeza 3 (entrada)", area: "Limpeza", reuse: "Auxiliar de limpeza III", pontos: 2, base: 1743.00, prod: 87.15, insal: 697.20, desc: NV(FN.auxLimpeza, "Nível 3 (entrada): executa as rotinas com orientação.") },
];

// ── Os que serão INATIVADOS (sem equivalente na CCT) ──────────────────────────
const INATIVAR = [
  "Chefe de Bar I", "Chefe de Bar II", "Chefe de Bar III",
  "Auxiliar de cozinha I", "Auxiliar de cozinha II", "Auxiliar de cozinha III",
  "Chefe de cozinha I", "Chefe de cozinha II", "Chefe de cozinha III",
  "Cozinheiro(a) de produção I", "Cozinheiro(a) de produção II", "Cozinheiro(a) de produção III",
  "Cozinheiro(a) III - 30 horas",
  "Peixeiro(a) I", "Peixeiro(a) II", "Peixeiro(a) III",
  "Subchefe de cozinha II", "Subchefe de cozinha III",
  "Subchefe de produção I", "Subchefe de produção II", "Subchefe de produção III",
  "Chefe de limpeza I", "Chefe de limpeza II", "Chefe de limpeza III",
  "Chefe de fila II", "Chefe de fila III",
  "Maitre I", "Maitre II", "Maitre III",
];
// NUNCA tocar:
const NAO_TOCAR = ["Estagiário de cozinha", "Cozinheiro(a) Terceirizado(a)"];

function montaAdicionais(t) {
  const a = {};
  if (t.prod != null) a.produtividade = t.prod;
  if (t.quebra != null) a.quebraCaixa = t.quebra;
  if (t.insal != null) { a.insalubridade = t.insal; a.insalubridadeConformeLaudo = true; }
  return Object.keys(a).length ? a : undefined;
}
const total = (t) => (t.base || 0) + (t.prod || 0) + (t.quebra || 0) + (t.insal || 0);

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

  console.log(APPLY ? "\n★ MODO APPLY — vai gravar no Firestore.\n" : "\n○ DRY-RUN — nada será gravado. Rode com APPLY=1 pra aplicar.\n");

  const email = unquote(process.env.SEED_EMAIL) || "gustavo@quibebe.com.br";
  const senha = unquote(process.env.SEED_PASSWORD);
  if (!senha) {
    console.error("\n✗ Falta a senha. Esse script é não-interativo (pra funcionar pelo botão Run).");
    console.error("  Abra scripts/.env.seed no seu editor e adicione a linha:");
    console.error("      SEED_PASSWORD=suaSenhaAqui");
    console.error("  (opcional) SEED_EMAIL=outro@email  — senão usa " + email);
    console.error("  Salve e rode de novo. Depois de aplicar, apague a linha SEED_PASSWORD.\n");
    process.exit(1);
  }

  const app = initializeApp(cfg);
  const auth = getAuth(app);
  const db = getFirestore(app);
  console.log("→ login como", email);
  await signInWithEmailAndPassword(auth, email, senha);

  // acha o restaurante
  let rid = unquote(process.env.RID);
  let restNome = "(RID forçado)";
  if (!rid) {
    const snap = await getDocs(collection(db, "restaurants"));
    const achados = snap.docs.filter((d) => /paraty/i.test(d.data().nome || ""));
    if (achados.length !== 1) throw new Error("Não achei 1 restaurante 'paraty'. Rode com RID=<id>.");
    rid = achados[0].id; restNome = achados[0].data().nome;
  }
  console.log(`✓ Restaurante = ${restNome} | id = ${rid}\n`);

  // cargos atuais → mapa por nome
  const snap = await getDocs(query(collection(db, "cargos"), where("restaurantId", "==", rid)));
  const porNome = new Map(snap.docs.map((d) => [d.data().nome, { id: d.id, ...d.data() }]));

  // valida que todos os nomes de reuse/inativar existem
  const faltando = [];
  for (const t of TARGETS) if (t.reuse && !porNome.has(t.reuse)) faltando.push(`reuse "${t.reuse}"`);
  for (const n of INATIVAR) if (!porNome.has(n)) faltando.push(`inativar "${n}"`);
  if (faltando.length) {
    console.warn("⚠ Nomes não encontrados no cadastro atual (serão pulados):");
    faltando.forEach((f) => console.warn("   -", f));
    console.warn("");
  }

  let nUpd = 0, nNew = 0, nInat = 0;

  console.log("═══ 20 CARGOS CCT ═══");
  for (let i = 0; i < TARGETS.length; i++) {
    const t = TARGETS[i];
    const adic = montaAdicionais(t);
    const campos = {
      restaurantId: rid,
      nome: t.nome,
      area: t.area,
      pontos: t.pontos,
      semGorjeta: false,
      recebeProducao: false,
      salarioBase: t.base,
      descricao: t.desc,
      ativo: true,
      ordem: i + 1,
      ...(adic ? { adicionais: adic } : {}),
    };
    const reuseDoc = t.reuse ? porNome.get(t.reuse) : null;
    if (reuseDoc) {
      console.log(`• ${t.nome}  ← reaproveita "${t.reuse}"  | pts ${t.pontos} | total R$ ${brl(total(t))}`);
      if (APPLY) { await updateDoc(doc(db, "cargos", reuseDoc.id), campos); nUpd++; }
    } else {
      const id = `cargo_${rid}_${slugify(t.nome)}`;
      console.log(`• ${t.nome}  ← NOVO (id ${id})  | pts ${t.pontos} | total R$ ${brl(total(t))}`);
      if (APPLY) { await setDoc(doc(db, "cargos", id), { ...campos, createdAt: new Date().toISOString() }, { merge: true }); nNew++; }
    }
  }

  console.log(`\n═══ INATIVAR ${INATIVAR.length} cargos sem equivalente CCT ═══`);
  for (const n of INATIVAR) {
    const d = porNome.get(n);
    if (!d) continue;
    if (d.ativo === false) { console.log(`· ${n} (já inativo)`); continue; }
    console.log(`· ${n} → inativar`);
    if (APPLY) { await updateDoc(doc(db, "cargos", d.id), { ativo: false }); nInat++; }
  }

  console.log(`\n═══ INTOCADOS ═══`);
  NAO_TOCAR.forEach((n) => console.log(`· ${n} ${porNome.has(n) ? "(mantido como está)" : "(não existe — ok)"}`));

  if (APPLY) console.log(`\n✓ Aplicado: ${nUpd} atualizados, ${nNew} criados, ${nInat} inativados.`);
  else console.log(`\n○ DRY-RUN concluído. Nada gravado. Rode "APPLY=1 node scripts/cargos-paraty-cct.mjs" pra aplicar.`);
  process.exit(0);
}

main().catch((e) => { console.error("\n✗ ERRO:", e.message || e); process.exit(1); });
