// ════════════════════════════════════════════════════════════════════════════
//  SEED PROVISÓRIO — catálogo de insumos do Sororoca a partir dos 2 formulários
//  JotForm (Bar/Vinhos + Salão/Limpeza) + o PDF "Estoque Mínimo e Ideal" (cozinha).
//
//  COMO REMOVER (depois de conferir):
//    1. apague este arquivo; 2. remova o import + <SeedSororocaButton/> em ComprasPage.
//
//  REIMPORTA LIMPANDO: como os ids são determinísticos (sorf_/sori_), o botão
//  apaga o que o seed criou antes e recria — assim correções aqui refletem no
//  Firestore sem duplicar nem deixar lixo. NÃO define mínimo/ideal (vêm vazios no
//  PDF) — definir depois em Produtos. Espaços (locais) default por fornecedor;
//  refinar nas chips.
//
//  Grupos "sem fornecedor" (semFornecedor:true) = listas de compra avulsa (sem
//  fornecedor fixo, compra pesquisando/online): viram CATEGORIA, não fornecedor.
// ════════════════════════════════════════════════════════════════════════════
import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { collection, getDocs, query, where, writeBatch, doc, setDoc } from "firebase/firestore";
import { db } from "../../core/firebase/config";
import { sanitizeForFirestore } from "../../core/firebase/sanitize";
import type { Insumo, Fornecedor, UnidadeMedida } from "../../core/types";

type Grupo = { fornecedor: string; area: string; locais: string[]; itens: string[]; semFornecedor?: boolean };

export const SEED_SOROROCA: Grupo[] = [
  // ─────────── VINHOS (Equipe Salão) · Adega + Estoque de bebidas ───────────
  { fornecedor: "JfcTradbras Sakê", area: "Vinhos", locais: ["Adega", "Estoque de bebidas"], itens: [
    "Sake Hakushika Josen Kuromatsu Suave 720ml", "Sake Hakushika Namachozo 300ml" ] },
  { fornecedor: "Mega Sakê", area: "Vinhos", locais: ["Adega", "Estoque de bebidas"], itens: [
    "Sake Niida Shizenshu Kan Atsurae Kimoto Junmai" ] },
  { fornecedor: "Vinhos Berkeman", area: "Vinhos", locais: ["Adega", "Estoque de bebidas"], itens: [
    "Matias Riccitelli, Kung Fu Pet Nat" ] },
  { fornecedor: "Vinhos Diasa", area: "Vinhos", locais: ["Adega", "Estoque de bebidas"], itens: [
    "Viña Alta, Esencial Naranjo" ] },
  { fornecedor: "Vinhos Grapy", area: "Vinhos", locais: ["Adega", "Estoque de bebidas"], itens: [
    "Castelo D'Alba Branco, Rui Roboredo Madeira", "Les Gallinetes Tinto, Joseph Foraster", "Brisat del Coster" ] },
  { fornecedor: "Vinhos Tanyno", area: "Vinhos", locais: ["Adega", "Estoque de bebidas"], itens: [
    "Calcarius Chablis" ] },
  { fornecedor: "Vinhos VM", area: "Vinhos", locais: ["Adega", "Estoque de bebidas"], itens: [
    "Arniston Bay", "Henri Kieffer & Fils, Riesling", "Naudin Doudet Chardonnay", "Rocamadre Criolla Blanca", "Krontiras Cosmic Laranja" ] },
  { fornecedor: "Vinhos World Wine", area: "Vinhos", locais: ["Adega", "Estoque de bebidas"], itens: [
    "Gerard Berthrand, Papilou" ] },
  { fornecedor: "Vinhos Maximo Boschi", area: "Vinhos", locais: ["Adega", "Estoque de bebidas"], itens: [
    "Vezzi Brut" ] },
  { fornecedor: "Vinhos Zahil", area: "Vinhos", locais: ["Adega", "Estoque de bebidas"], itens: [
    "La Guita Manzanilla", "Rutini Cepa Tradicional Semillon", "Quinta de Azevedo, Loureiro e Alvarinho",
    "Abbotts e Delaunay, Grenach Blanc", "The Stump Jump Riesling", "Domaine la Haute Fevrie",
    "Quinta de Azevedo, Escolha Loureiro", "Lagar de Cervera, Albariño", "Garage Wine Co., Old Wine Pale Rose",
    "Garage Wine Co., Pais 215 BC", "Carpene Malvilti Proseco Treviso DOC" ] },

  // ─────────── INSUMOS DO BAR (Equipe Bar) · Bar + Estoque de bebidas ───────────
  { fornecedor: "Agro Bonfim", area: "Bar", locais: ["Bar", "Câmara fria"], itens: [
    "Amora - BANDEJA", "Caju - BANDEJA", "Jabuticaba - KG", "Kiwi - UND", "Laranja Bahia - KG",
    "Limão Cravo - KG", "Limão Siciliano - KG", "Limão Tahiti - KG", "Manga - UND", "Maracujá - KG",
    "Melão - UND", "Seriguela", "Tangerina" ] },
  { fornecedor: "APTK", area: "Bar", locais: ["Bar", "Estoque de bebidas"], itens: [
    "Vermouth Circollo - CAIXA COM 6 UND" ] },
  { fornecedor: "Eden Coco", area: "Bar", locais: ["Bar", "Câmara fria"], itens: [
    "Água de coco - CX com 15 UND" ] },
  { fornecedor: "FG7 Bebidas", area: "Bar", locais: ["Bar", "Estoque de bebidas"], itens: [
    "Aperol - UND", "Bitter Angostura - UND", "Campari - UND", "Cinzano Rosso - UND",
    "Licor 43 Diego Zamora 750ml - UND", "Licor Cointreau 700ml - UND", "Licor Frangelico 750ml - UND",
    "Licor de Café Tia Maria 750ml - UND", "Noilly Prat - UND", "Rum Havana 3 750ml - UND",
    "Rum Havana 7 750ml - UND", "Salton Brut - UND", "Suco de Tomate Raiola 1L - UND",
    "Tequila El Jimador branca 750ml - UND", "Vodka absolut 1L - UND", "Vodka Smirnoff 998ml - UND",
    "Whisky Dewar's - UND", "Whisky Glenlivet - UND", "Whisky Jack Daniel`s 1L - UND", "Whisky Jim Beam - UND",
    "Whisky Maker's Mark - UND", "Whisky Old Parr - UND" ] },
  { fornecedor: "Heineken", area: "Cervejas", locais: ["Geladeiras de cerveja", "Estoque de bebidas"], itens: [
    "Agua com gas Mamba - UND", "Agua sem gas Mamba / Sao Lourenco - UND", "Agua tonica Vys - UND",
    "Agua tonica Vys zero - UND", "Baer mate - UND", "Heineken Long Neck - UND", "Heineken Zero Long Neck - UND",
    "Heineken Ultra Long Neck - UND", "Lagunitas IPA - UND", "Praya Classica - UND", "Praya Lager sem Gluten - UND" ] },
  { fornecedor: "Singlefin", area: "Bar", locais: ["Bar", "Estoque de bebidas"], itens: [
    "Bergamoncello - UND", "Singlefin Gin - UND", "Gin Ocean - UND", "Gin - Refil - UND" ] },
  { fornecedor: "Bebidas Lobozó", area: "Bar", locais: ["Bar", "Estoque de bebidas"], itens: [
    "Cachaça Lobozó Branca - UND", "Cachaça Lobozó Envelhecida - UND" ] },
  { fornecedor: "Princesa Isabel", area: "Bar", locais: ["Bar", "Estoque de bebidas"], itens: [
    "Cachaça Jiquitaia branca - UND" ] },
  { fornecedor: "Remanso do Peixe", area: "Bar", locais: ["Bar", "Estoque de bebidas"], itens: [
    "Cachaça de Jambu Remanso" ] },
  { fornecedor: "Tocaya", area: "Bar", locais: ["Bar", "Estoque seco"], itens: [
    "Café em grãos - KG" ] },
  { fornecedor: "Icy Code", area: "Bar", locais: ["Congelador do bar", "Câmara congelada"], itens: [
    "Gelo translúcido - PACOTE" ] },
  { fornecedor: "Matury", area: "Bar", locais: ["Bar", "Estoque de bebidas"], itens: [
    "Cajuina organica - 1L", "Cajuina organica - 310ml" ] },
  { fornecedor: "Bicudo", area: "Bar", locais: ["Bar", "Câmara congelada"], itens: [
    "Seriguela - KG", "Graviola - KG", "Cupuaçu - KG", "Cambuci - KG" ] },
  { fornecedor: "Combu", area: "Bar", locais: ["Bar", "Câmara congelada"], itens: [
    "Polpa de cupuaçu integral para sobremesa - KG", "Polpa de Bacuri - KG" ] },
  { fornecedor: "Gelo Top", area: "Bar", locais: ["Congelador do bar", "Câmara congelada"], itens: [
    "Gelo 5 KG - PACOTE" ] },
  { fornecedor: "Alibec", area: "Bar", locais: ["Bar", "Estoque seco"], itens: [
    "Amendoim torrado sem sal e sem Pele - UND" ] },
  { fornecedor: "Terra da Serra", area: "Bar", locais: ["Bar", "Estoque seco"], itens: [
    "Molho inglês 5L - GL" ] },
  { fornecedor: "Mega G", area: "Bar", locais: ["Estoque seco"], itens: [
    "Biscoito champagne - PCT", "Cacau em pó - KG", "Creme de leite - 200g", "Gelatina em pó - SACHE",
    "Leite - LT", "Leite condensado - LATA", "Mate Tostado - UND", "Pó de café funcionario - KG", "Tabasco - UND" ] },

  // ── Listas de compra avulsa (SEM fornecedor fixo) — viram categoria ──
  { fornecedor: "Especiais", area: "Bar", locais: ["Bar", "Estoque seco"], semFornecedor: true, itens: [
    "Azeitona Asaro - UND", "Flor de sal Cimsal", "Óleo de coco - UND", "Pimenta Caiena BR Spices - UND", "Tucupi preto - UND" ] },
  { fornecedor: "Sobremesas", area: "Bar", locais: ["Câmara congelada"], semFornecedor: true, itens: [
    "Pave de Cupuaçu - UND" ] },
  { fornecedor: "Utensílios", area: "Bar", locais: ["Almoxarifado"], semFornecedor: true, itens: [
    "Medidor de Vinho - UND", "Palito para drink em inox", "Tampa garrafa de suco aluminio long neck 27mm dourada - 100 UND" ] },

  // ─────────── LIMPEZA (Equipe Limpeza) · Estoque de descartáveis ───────────
  { fornecedor: "DISTUDO", area: "Limpeza", locais: ["Estoque de descartáveis"], itens: [
    "Álcool 70 Líquido - LITRO", "Álcool gel para as mãos - GALÃO 5 LT", "Avental PVC branco - UND",
    "Bobina picotada 20X28", "Bobina picotada 30X38", "Bobina picotada 40X48", "Cloro - GALÃO 5 LT",
    "Desincrustante - GALÃO 5 LT", "Desinfetante Eucalipto - GALÃO 5 LT", "Detergente Limpol - GALÃO 5 LT",
    "Espanador - UND", "Esponja Dupla Face Scoth Brite - PCT", "Fibraço Scoth Brite - PCT",
    "Filtro de café 103 Melita - UND", "Fosforo paraná - UND", "Luva de limpeza amarela G",
    "Luva de vinil Talge M", "Luva de vinil Talge G", "Luva termica - UND", "Máscara descartável - PCT",
    "Papel aluminio - UND", "Pano de Chao azul - UND", "Papel higiênico Neve Folha Tripla - UND",
    "Papel interfolhado Elite Folha dupla - FARDO", "Papel interfolhado premium Toppape - FARDO",
    "Papel manteiga - UND", "Perfex Descartável Azul - ROLO", "Perfex Descartavel Branco - ROLO",
    "Perfex Descartável Verde - ROLO", "Plástico filme 30cm - UND", "Plástico filme 40cm - UND",
    "Plástico filme 60cm - UND", "Refil Mop Twister - UND", "Removedor - UND", "Sabonete antiseptico - GALÃO 5 LT",
    "Sabonete liquido erva doce - GALÃO 5 LT", "Saco de banheiro - PCT", "Saco leitoso 40 LT - PCT",
    "Saco preto super reforçado 100 LT - PCT", "Saco preto super reforçado 200 LT - PCT",
    "Saco preto super reforçado 400 LT - PCT", "Saco transparente 60 LT - PCT", "Sanitizante - UND",
    "Soda Cáustica - UND", "Touca descartavel G Dejamaro - PCT", "Pá cabo longo - UND",
    "Rodo borracha dupla - UND", "Rodo Limpa Vidro - UND", "Vassoura nylon - UND", "Vassoura piaçava - UND", "Detergente" ] },
  { fornecedor: "Soluções Máquinas", area: "Limpeza", locais: ["Almoxarifado"], itens: [
    "Detergente lava louça grande", "Secante lava louça grande", "Detergente lava louça pequena", "Secante lava louça pequena" ] },

  // ─────────── SALÃO / ESCRITÓRIO (Equipe Salão) ───────────
  // DISTUDO do salão → mesmo fornecedor "DISTUDO" (merge por nome).
  { fornecedor: "DISTUDO", area: "Salão", locais: ["Estoque de descartáveis"], itens: [
    "Açúcar Refinado Premium União sachê - CAIXA", "Adoçante sachê Sucralose LINEA - CAIXA",
    "Canudo biodegradavel embalado - PCT", "Copo descartável com tampa 300 ml papel - PCT",
    "Guardanapo folha dupla 40X40 SNOB - CX 25UN", "Guardanapo 19,5X18 - CX 80UN",
    "Mexedor bambu 11 cm - PCT 50un", "Mop Twister - UND", "Palito de dente - PCT" ] },
  { fornecedor: "Papelaria", area: "Salão", locais: ["Almoxarifado"], semFornecedor: true, itens: [
    "Bloco de notas - UND", "Bobina para PDV - CAIXA", "Caneta BIC Azul - UND", "Caneta para Retroprojetor - UND",
    "Clipes dourados - CAIXA", "Elástico - PCT", "Fita Adesiva larga - UND", "Grampo - UND", "Vela aniversário - PCT" ] },
  { fornecedor: "Mercado Livre", area: "Salão", locais: ["Almoxarifado"], semFornecedor: true, itens: [
    "Bandeja Aluminio Wyda tampa pet 500ml D5 - 50 UND", "Bandeja Aluminio Wyda tampa pet 750ml D7 - 50 UND",
    "Bandeja Aluminio Wyda tampa pet 1500ml D8 - 50 UND", "Etiqueta adesiva mini rotuladora",
    "Fone de ouvido radio comunicador Baofeng 777s Uv5r - 10 UND", "Palito para caipirinha golf 15cm - PCT 50un",
    "Palito para caipirinha golf 18cm - PCT 50un", "Sacola kraft vinhos - 100 UND" ] },
  { fornecedor: "Janine Embalagens", area: "Salão", locais: ["Almoxarifado"], itens: [
    "Sacola papel kraft n8 - 100 UND" ] },
  { fornecedor: "Longaway", area: "Salão", locais: ["Almoxarifado"], itens: [
    "HASHI CACAU 24CM - CAIXA 3000UN" ] },
  { fornecedor: "Primeiros Socorros", area: "Salão", locais: ["Almoxarifado"], semFornecedor: true, itens: [
    "Band-Aid", "Gaze esterilizada", "Ataduras de crepe", "Esparadrapo", "Soro fisiológico 0,9%", "Solução antisséptica" ] },
  { fornecedor: "Copos", area: "Salão", locais: ["Almoxarifado"], semFornecedor: true, itens: [
    "Americano longo 450ml - UND", "Americano rocks 300ml - UND", "Americano Pequeno 190ml - UND",
    "Americano Dose 90ml - UND", "Caipirinha - UND", "Copo pavê - UND", "Dry Martini - UND", "Taça Minduim - UND",
    "Copo Longo coqueiro - UND", "Copo Longo coqueiro verde - UND", "Copo Longo olho de cão - UND", "Copo Barriquinha - UND" ] },

  // ═══════════ COZINHA (PDF "Estoque Mínimo e Ideal") ═══════════
  { fornecedor: "Alibec", area: "Cozinha", locais: ["Estoque seco"], itens: [
    "Amendoim sem pele e sem sal - KG", "Castanha de caju sem sal - KG", "Castanha do Pará - KG" ] },
  { fornecedor: "Banca do Ramon", area: "Cozinha", locais: ["Estoque seco"], itens: [
    "Farinha de trigo Caputo 00" ] },
  { fornecedor: "Carvão Seleção", area: "Cozinha", locais: ["Almoxarifado"], itens: [
    "Carvão - 8KG" ] },
  { fornecedor: "Casa Bueno", area: "Cozinha", locais: ["Estoque seco"], itens: [
    "Vinagre de arroz Mizkan - UND" ] },
  { fornecedor: "Casa das Carnes", area: "Cozinha", locais: ["Câmara congelada"], itens: [
    "Acém em bife - KG", "Acém em cubos - KG", "Acém moído - KG", "Bacon - KG", "Carne seca - KG",
    "Copa lombo", "Coração de galinha", "Costela bovina cortada - KG", "Costela suína cortada - KG",
    "Cupim - KG", "Filé de frango - KG", "Filé mignon suíno", "Fraldinha", "Frango à passarinho",
    "Joelho de porco", "Língua bovina", "Linguiça paio", "Linguiça toscana - KG", "Moela",
    "Músculo bovino - KG", "Orelha de porco", "Ossobuco", "Pé de frango", "Pé de porco", "Rabada - KG",
    "Rabo de porco", "Sobrecoxa de frango desossada - KG", "Tulipa de frango" ] },
  { fornecedor: "Chitão", area: "Cozinha", locais: ["Estoque seco"], itens: [
    "Azeite de dendê - L", "Canjiquinha", "Colorau - KG", "Cominho - Gr", "Farinha engomada de mandioca fina - SACO 25 KG",
    "Feijão de corda", "Grão de bico", "Pimenta calabresa", "Pimenta do reino branca - KG", "Pimenta do reino preta - KG", "Semente de coentro - KG" ] },
  { fornecedor: "Cia dos Fermentados", area: "Cozinha", locais: ["Estoque seco"], itens: [
    "Molho inglês vegano 5L - GL" ] },
  { fornecedor: "Combu", area: "Cozinha", locais: ["Câmara congelada"], itens: [
    "Açaí - KG", "Farinha d'água - KG", "Feijão manteiguinha - KG", "Polpa de bacuri integral - KG", "Polpa de cupuaçu integral - KG" ] },
  { fornecedor: "Emporio Pata Negra", area: "Cozinha", locais: ["Estoque seco"], itens: [
    "Páprica doce Lá Barraca", "Páprica picante Lá Barraca" ] },
  { fornecedor: "Fazenda Bela Vista", area: "Cozinha", locais: ["Câmara fria"], itens: [
    "Creme de leite fresco" ] },
  { fornecedor: "Fungo de Quintal", area: "Cozinha", locais: ["Câmara fria"], itens: [
    "Enoki - 200G", "Eringue - KG", "Shimeji - KG", "Shitake - KG" ] },
  { fornecedor: "Gaivota", area: "Cozinha", locais: ["Estoque seco"], itens: [
    "Farinha de arroz glutinoso - KG", "Katsuobushi - KG", "Maionese Kewpie", "Gochugaru - KG" ] },
  { fornecedor: "HF Food", area: "Cozinha", locais: ["Estoque seco"], itens: [
    "Nampla - UND", "Arroz Mirokumai - 5 KG", "Bifum macarrão de arroz", "Farinha panko - KG",
    "Gergelim branco Kamal - KG", "Gergelim preto Kamal", "Gochujang - KG", "Kombu 300G - UND",
    "Molho de ostra - UN", "Nori - PCT", "Óleo de gergelim torrado Kamal - L", "Saquê mirin - 5LT",
    "Saquê seco - 5LT", "Shitake desidratado - 500G", "Shoyu Kikkoman importado - 5LT", "Sweet chili - LT",
    "Tahine", "Tempero sushi Azuma - L", "Vinagre de arroz - 5LT", "Wakame" ] },
  { fornecedor: "Keishi", area: "Cozinha", locais: ["Câmara congelada"], itens: [
    "Massa de guioza - CX" ] },
  { fornecedor: "Kyoday", area: "Cozinha", locais: ["Câmara congelada"], itens: [
    "Massa de pastel - KG" ] },
  { fornecedor: "Lagar", area: "Cozinha", locais: ["Estoque seco"], itens: [
    "Azeite Lagar - 5L" ] },
  { fornecedor: "MB Embalagens", area: "Cozinha", locais: ["Almoxarifado"], itens: [
    "Saco de vácuo G", "Saco de vácuo M", "Saco de vácuo P" ] },
  { fornecedor: "Mega G", area: "Cozinha", locais: ["Estoque seco"], itens: [
    "Açúcar União - KG", "Amido de milho Maizena - KG", "Arroz tipo 1 Camil ou Prato Fino - PACOTE DE 5KG",
    "Banha de porco - KG", "Batata palito 9mm McCain 6x2,5KG - CX 15 KG", "Bicarbonato de sódio - KG",
    "Cacau em pó 100% Melken Harald - KG", "Café em pó Pilão tradicional - 500G", "Cream cheese Philadelphia - 3,6KG",
    "Extrato de tomate Kero - KG", "Farinha de trigo Anaconda Premium - KG", "Feijão carioca Camil - KG",
    "Feijão preto Camil - KG", "Fermento biológico seco Fleischmann - 500G", "Fermento químico Royal - KG",
    "Gelatina incolor sem sabor", "Gema pasteurizada - LT", "Iogurte fresco natural", "Ketchup Heinz bisnaga 397G - UND",
    "Macarrão parafuso - 500G", "Manteiga Tres Marias - 5KG", "Massa de lasanha Renata - KG",
    "Massa espaguete Barilla nacional - KG", "Mel - KG", "Milho de pipoca - KG", "Molho inglês - UND",
    "Mostarda Dijon Maille - 865G", "Mussarela 3 Marias - KG", "Óleo de algodão - BD", "Óleo de milho - UND",
    "Óleo de soja - CX COM 20UND", "Pão de hambúrguer - UND", "Presunto fatiado - KG", "Sal grosso Cisne - KG",
    "Sal refinado Cisne - KG", "Tomate pelado 400G - UND", "Trigo para quibe - KG", "Vinagre de álcool - L",
    "Vinagre de maçã - L", "Vinho branco Almadén - LT", "Pimenta biquinho conserva - UND" ] },
];

// ── Parser: separa nome × unidade × fator do texto do item ───────────────────
export function parseItem(raw: string): { nome: string; unidade: UnidadeMedida; unidadeOutroLabel?: string; fatorCompra?: number } {
  let s = raw.replace(/\s+/g, " ").trim();
  s = s.replace(/\s*\((?:pedido|contagem)\)\s*/gi, " ").trim();

  const idx = Math.max(s.lastIndexOf(" - "), s.lastIndexOf("- "));
  const nome = idx >= 0 ? s.slice(0, idx).trim() : s;
  const cauda = (idx >= 0 ? s.slice(idx) : "").toLowerCase();
  const escopo = cauda || s.toLowerCase();

  let fatorCompra: number | undefined;
  const mCom = escopo.match(/com\s*(\d{1,4})/);
  const mUn = escopo.match(/(\d{2,5})\s*un(?:d|idades?)?\b/);
  if (mCom) fatorCompra = parseInt(mCom[1], 10);
  else if (mUn) fatorCompra = parseInt(mUn[1], 10);
  if (fatorCompra !== undefined && (fatorCompra <= 1 || Number.isNaN(fatorCompra))) fatorCompra = undefined;

  let unidade: UnidadeMedida = "un";
  let unidadeOutroLabel: string | undefined;
  if (/\bfardo\b/.test(escopo)) unidade = "fardo";
  else if (/gal[aã]o|\bgl\b/.test(escopo)) { unidade = "outro"; unidadeOutroLabel = /5\s*lt|5\s*l\b/.test(escopo) ? "galão 5L" : "galão"; }
  else if (/\bcaixa\b|\bcx\b/.test(escopo)) unidade = "cx";
  else if (/\bpct\b|pacote/.test(escopo)) unidade = "pct";
  else if (/\brolo\b/.test(escopo)) { unidade = "outro"; unidadeOutroLabel = "rolo"; }
  else if (/bandeja/.test(escopo)) { unidade = "outro"; unidadeOutroLabel = "bandeja"; }
  else if (/saco/.test(escopo)) { unidade = "outro"; unidadeOutroLabel = "saco"; }
  else if (/\blata\b/.test(escopo)) unidade = "lata";
  else if (/\bkg\b/.test(escopo)) unidade = "kg";
  else if (/\bgr\b/.test(escopo)) unidade = "g";
  else if (/\blitro\b|^- ?1l\b|\b1l\b|\blt\b|\bl\b/.test(escopo)) unidade = "L";
  else if (/\bml\b/.test(escopo)) unidade = "un";
  else unidade = "un";

  return { nome, unidade, ...(unidadeOutroLabel ? { unidadeOutroLabel } : {}), ...(fatorCompra ? { fatorCompra } : {}) };
}

const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 36);
const nrm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

// Exceções POR ITEM (sobrepõem os locais do grupo). Ex.: perecíveis do Mega G
// que, no geral de "Estoque seco", na verdade ficam na Câmara fria.
const LOCAIS_ITEM: Record<string, string[]> = {
  "mussarela 3 marias": ["Câmara fria"],
  "presunto fatiado": ["Câmara fria"],
  "manteiga tres marias": ["Câmara fria"],
  "iogurte fresco natural": ["Câmara fria"],
  "gema pasteurizada": ["Câmara fria"],
  "cream cheese philadelphia": ["Câmara fria"],
  "cajuina organica": ["Bar", "Câmara fria"],
  "suco de tomate raiola 1l": ["Bar"],
};

// Categorias (area) que NÃO passam por contagem — vão direto pro Pedido (avulso).
export const CATEGORIAS_PEDIDO_DIRETO = ["Cozinha"];

type SeedPlan = {
  fornecedores: Array<Pick<Fornecedor, "id" | "nome">>;
  insumos: Array<Pick<Insumo, "id" | "nome" | "unidade" | "unidadeOutroLabel" | "fatorCompra" | "categoria" | "area" | "locais" | "fornecedorPreferredId"> & { fornNome: string | null }>;
};

export function montarSeedSororoca(): SeedPlan {
  const fornecedores: SeedPlan["fornecedores"] = [];
  const insumos: SeedPlan["insumos"] = [];
  const fornVistos = new Set<string>();
  const insVistos = new Set<string>();
  for (const g of SEED_SOROROCA) {
    const semForn = !!g.semFornecedor;
    const fid = semForn ? null : `sorf_${slug(g.fornecedor)}`;
    if (fid && !fornVistos.has(fid)) { fornVistos.add(fid); fornecedores.push({ id: fid, nome: g.fornecedor }); }
    for (const raw of g.itens) {
      const p = parseItem(raw);
      const iid = `sori_${slug(g.fornecedor)}_${slug(p.nome)}`.slice(0, 64);
      if (insVistos.has(iid)) continue;   // dedup por id
      insVistos.add(iid);
      insumos.push({
        id: iid, nome: p.nome, unidade: p.unidade, unidadeOutroLabel: p.unidadeOutroLabel,
        fatorCompra: p.fatorCompra, categoria: g.fornecedor, area: g.area, locais: LOCAIS_ITEM[nrm(p.nome)] ?? g.locais,
        fornecedorPreferredId: fid, fornNome: semForn ? null : g.fornecedor,
      });
    }
  }
  return { fornecedores, insumos };
}

// ── Executa: LIMPA o seed anterior (ids sorf_/sori_) e recria ────────────────
async function rodarSeedSororoca(rid: string, criadoPor: string): Promise<{ fornCriados: number; insCriados: number; fornApagados: number; insApagados: number }> {
  const plan = montarSeedSororoca();
  const now = new Date().toISOString();

  const [fSnap, iSnap] = await Promise.all([
    getDocs(query(collection(db, "fornecedores"), where("restaurantId", "==", rid))),
    getDocs(query(collection(db, "insumos"), where("restaurantId", "==", rid))),
  ]);
  // Só mexe no que o seed criou (ids determinísticos). Não toca em cadastros manuais.
  const fornAntigos = fSnap.docs.filter(d => d.id.startsWith("sorf_")).map(d => d.id);
  const insAntigos = iSnap.docs.filter(d => d.id.startsWith("sori_")).map(d => d.id);

  const ops: Array<{ tipo: "del" | "set"; col: "fornecedores" | "insumos"; id: string; data?: Record<string, unknown> }> = [];
  for (const id of fornAntigos) ops.push({ tipo: "del", col: "fornecedores", id });
  for (const id of insAntigos) ops.push({ tipo: "del", col: "insumos", id });
  for (const f of plan.fornecedores) ops.push({ tipo: "set", col: "fornecedores", id: f.id, data: { restaurantId: rid, nome: f.nome, ativo: true, criadoEm: now, criadoPor } });
  for (const it of plan.insumos) ops.push({ tipo: "set", col: "insumos", id: it.id, data: {
    restaurantId: rid, nome: it.nome, categoria: it.categoria, area: it.area, locais: it.locais,
    unidade: it.unidade, unidadeOutroLabel: it.unidadeOutroLabel, fatorCompra: it.fatorCompra,
    fornecedores: it.fornNome ? [{ nome: it.fornNome, fornecedorId: it.fornecedorPreferredId, primario: true }] : [],
    fornecedorPreferredId: it.fornecedorPreferredId ?? null, ativo: true, criadoEm: now, criadoPor, atualizadoEm: now,
  } });

  for (let i = 0; i < ops.length; i += 400) {
    const batch = writeBatch(db);
    for (const op of ops.slice(i, i + 400)) {
      if (op.tipo === "del") batch.delete(doc(db, op.col, op.id));
      else batch.set(doc(db, op.col, op.id), sanitizeForFirestore(op.data!));
    }
    await batch.commit();
  }
  // Config: quais categorias são pedido direto (não contam). Lida pela contagem.
  await setDoc(doc(db, "contagemConfig", rid), sanitizeForFirestore({ restaurantId: rid, categoriasPedidoDireto: CATEGORIAS_PEDIDO_DIRETO, atualizadoEm: now }), { merge: true }).catch(() => {});
  return { fornCriados: plan.fornecedores.length, insCriados: plan.insumos.length, fornApagados: fornAntigos.length, insApagados: insAntigos.length };
}

// ── Botão provisório ─────────────────────────────────────────────────────────
export function SeedSororocaButton({ rid, restaurantNome, criadoPor }: { rid: string; restaurantNome: string; criadoPor: string }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const plan = montarSeedSororoca();

  async function go() {
    const ok = window.confirm(
      `Reimportar o catálogo do SOROROCA no restaurante ATUAL "${restaurantNome}"?\n\n` +
      `• ${plan.fornecedores.length} fornecedores\n• ${plan.insumos.length} itens\n\n` +
      `LIMPA o que o seed criou antes (ids sorf_/sori_) e recria. Não toca em cadastros manuais, ` +
      `mas APAGA ajustes feitos nos itens do seed (mínimo/espaços). Ok pra fase de setup.`
    );
    if (!ok) return;
    setBusy(true); setMsg("");
    try {
      const r = await rodarSeedSororoca(rid, criadoPor);
      setMsg(`✓ Recriados ${r.fornCriados} fornecedores e ${r.insCriados} itens (apagados do seed antigo: ${r.fornApagados} fornecedores, ${r.insApagados} itens).`);
    } catch (e) {
      setMsg("Erro: " + (e instanceof Error ? e.message : String(e)));
    } finally { setBusy(false); }
  }

  return (
    <div className="mb-4 rounded-xl border border-dashed border-amber-400 bg-amber-50 dark:bg-amber-900/15 p-3">
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold text-amber-800 dark:text-amber-300">Reimportar catálogo Sororoca (provisório)</div>
          <div className="text-xs text-amber-700/80 dark:text-amber-400/80 mt-0.5">
            Recria {plan.fornecedores.length} fornecedores e {plan.insumos.length} itens (bar, salão, limpeza, vinhos e cozinha). Limpa o seed anterior. Remover depois de conferir.
          </div>
        </div>
        <button type="button" onClick={go} disabled={busy}
          className="inline-flex items-center gap-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold px-3.5 py-2 disabled:opacity-60">
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
          {busy ? "Reimportando…" : "Reimportar agora"}
        </button>
      </div>
      {msg && <div className="mt-2 text-xs font-medium text-amber-900 dark:text-amber-200">{msg}</div>}
    </div>
  );
}
