// Carga inicial do catálogo de encomendas — portada do protótipo
// "Encomendas de Natal Lobozó". A primeira categoria (Menu de Natal) é o
// destaque; itens por kg têm o valor final definido depois de pesar.
//
// Usada só pra semear a coleção `encomendasCatalogo` quando ela está vazia
// (botão "Carregar cardápio do Natal" na aba Catálogo). Depois disso, a fonte
// da verdade é o Firestore e a equipe edita por lá.

export type SeedItem = {
  nome: string;
  preco: number | null;
  unidade: "un" | "kg";
  info?: string;
};

export type SeedCategoria = { categoria: string; destaque?: boolean; itens: SeedItem[] };

export const CATALOGO_SEED: SeedCategoria[] = [
  {
    categoria: "Menu de Natal",
    destaque: true,
    itens: [
      { nome: "Peixe Namorado na panela", preco: null, unidade: "un", info: "Serve 2 a 3 pessoas · preço a definir" },
      { nome: "Paleta de leitão assada (cerca de 1 kg)", preco: null, unidade: "un", info: "Serve 3 pessoas · preço a definir" },
      { nome: "Cabrito assado", preco: 240, unidade: "kg", info: "Serve 4 a 5 pessoas · por kg" },
      { nome: "Afogado do Vale do Paraíba", preco: 180, unidade: "kg", info: "Serve 3 a 4 pessoas · por kg" },
      { nome: "Porchetta caipira 300 g", preco: 129, unidade: "un", info: "Serve 1 a 2 pessoas" },
      { nome: "Salada de batata 500 g", preco: 54, unidade: "un", info: "Vegetariano" },
      { nome: "Salada de repolho, chuchu e gengibre 400 g", preco: 54, unidade: "un", info: "Vegetariano" },
      { nome: "Cuscuz paulista de palmito e abóbora 300 g", preco: 99, unidade: "un", info: "Vegetariano" },
      { nome: "Cuscuz paulista de camarão e vegetais 300 g", preco: 109, unidade: "un" },
    ],
  },
  {
    categoria: "Sob encomenda",
    itens: [
      { nome: "Peixe recheado e assado", preco: 240, unidade: "kg", info: "Por kg" },
      { nome: "Galinha d'Angola assada", preco: 180, unidade: "kg", info: "Por kg" },
    ],
  },
  {
    categoria: "Para compartilhar",
    itens: [
      { nome: "Frango orgânico recheado inteiro", preco: 146, unidade: "un" },
      { nome: "Frango orgânico recheado metade", preco: 99, unidade: "un" },
      { nome: "Salada de batata com maionese", preco: 27, unidade: "un" },
      { nome: "Quibebe de abóbora", preco: 27, unidade: "un" },
      { nome: "Farofa de milho", preco: 19, unidade: "un" },
      { nome: "Pamonha de milho salgada", preco: 27, unidade: "un" },
      { nome: "Repolho, chuchu e gengibre", preco: 27, unidade: "un" },
      { nome: "Verduras com molho de paçoca", preco: 27, unidade: "un" },
      { nome: "Arroz branco", preco: 19, unidade: "un" },
      { nome: "Feijão gordo", preco: 39, unidade: "un" },
      { nome: "Tutu de feijão", preco: 39, unidade: "un" },
    ],
  },
  {
    categoria: "Frios e petiscos",
    itens: [
      { nome: "Língua de boi defumada", preco: 48, unidade: "un" },
      { nome: "Codeguim da Curiango", preco: 54, unidade: "un" },
      { nome: "Terrina de rabada com agrião e alho", preco: 52, unidade: "un" },
      { nome: "Babaganoush caipira", preco: 42, unidade: "un" },
      { nome: "Vinagrete de polvo e cambuci", preco: 95, unidade: "un" },
      { nome: "Pururuca de porco", preco: 18, unidade: "un" },
      { nome: "Caldinho de mocotó de porco", preco: 19, unidade: "un" },
      { nome: "Pastéis de angu (6 un)", preco: 44, unidade: "un" },
      { nome: "Croquetas do Lobozó (4 un)", preco: 44, unidade: "un" },
      { nome: "Polenta frita com páprica", preco: 49, unidade: "un" },
      { nome: "Jiló recheado de canjiquinha", preco: 18, unidade: "un" },
      { nome: "Frango frito 3 pedaços", preco: 48, unidade: "un" },
      { nome: "Frango frito 6 pedaços", preco: 72, unidade: "un" },
      { nome: "Porchetta caipira aperitivo", preco: 94, unidade: "un" },
      { nome: "Pão de fermentação natural", preco: 19, unidade: "un" },
    ],
  },
  {
    categoria: "Sanduíches e pratos",
    itens: [
      { nome: "Frango frito no brioche", preco: 54, unidade: "un" },
      { nome: "Porchetta caipira na ciabatta", preco: 54, unidade: "un" },
      { nome: "Adicional polenta frita (sanduíche)", preco: 21, unidade: "un" },
      { nome: "Lobozó de vegetais", preco: 89, unidade: "un" },
      { nome: "Lobozó de linguiça, amendoim e bacon", preco: 94, unidade: "un" },
      { nome: "Cuscuz paulista de palmito e abóbora", preco: 99, unidade: "un" },
      { nome: "Cuscuz paulista de camarão e vegetais", preco: 109, unidade: "un" },
      { nome: "Peixe frito, purê de banana e quiabo", preco: 109, unidade: "un" },
      { nome: "Frango ensopado com pequi e angu", preco: 89, unidade: "un" },
      { nome: "Frango orgânico assado", preco: 89, unidade: "un" },
      { nome: "Porchetta caipira assada", preco: 94, unidade: "un" },
      { nome: "Copa lombo à cavalo", preco: 94, unidade: "un" },
    ],
  },
  {
    categoria: "Especiais do dia",
    itens: [
      { nome: "Milanesa de porco com queijo (seg)", preco: 94, unidade: "un" },
      { nome: "Arroz de carreteiro (seg)", preco: 94, unidade: "un" },
      { nome: "Carbonada en zapallo (ter)", preco: 94, unidade: "un" },
      { nome: "Arroz de pato (ter)", preco: 94, unidade: "un" },
      { nome: "Feijoada da Paulistânia (qua e sáb)", preco: 94, unidade: "un" },
      { nome: "Arroz de Braga (qua)", preco: 94, unidade: "un" },
      { nome: "Vori vori (qui)", preco: 99, unidade: "un" },
      { nome: "Macarrão de comitiva (qui)", preco: 94, unidade: "un" },
      { nome: "Costela bovina assada (sex)", preco: 94, unidade: "un" },
      { nome: "Arroz lambe lambe (sex)", preco: 94, unidade: "un" },
      { nome: "Arroz de costela com agrião (sáb)", preco: 94, unidade: "un" },
      { nome: "Costelinha de porco assada (dom)", preco: 179, unidade: "un" },
      { nome: "Arroz de bacalhau e brócolis (dom)", preco: 124, unidade: "un" },
    ],
  },
  {
    categoria: "Sobremesas",
    itens: [
      { nome: "Sorvete, doce de leite e paçoca", preco: 42, unidade: "un" },
      { nome: "Tarta de queso Canastra", preco: 46, unidade: "un" },
      { nome: "Queijo brasileiro do dia e compota", preco: 38, unidade: "un" },
      { nome: "Sorvetes do Lobozó (2 bolas)", preco: 28, unidade: "un" },
    ],
  },
  {
    categoria: "Bebidas",
    itens: [
      { nome: "Caipirinha de caju com limão", preco: 43, unidade: "un" },
      { nome: "Caipirinha de um, dois ou três limões", preco: 39, unidade: "un" },
      { nome: "Caipirinha da fruta do dia", preco: 43, unidade: "un" },
      { nome: "Rabo de galo", preco: 40, unidade: "un" },
      { nome: "Negroni", preco: 46, unidade: "un" },
      { nome: "Gin tônica", preco: 42, unidade: "un" },
      { nome: "Vermute com laranja", preco: 42, unidade: "un" },
      { nome: "Jabuticaba amiga", preco: 44, unidade: "un" },
      { nome: "Jurubeba sour", preco: 36, unidade: "un" },
      { nome: "PitanGin", preco: 36, unidade: "un" },
      { nome: "Batida de frutas da Mata Atlântica", preco: 32, unidade: "un" },
      { nome: "Tônico de uvaia", preco: 44, unidade: "un" },
      { nome: "Cambuci, melado e cachaça", preco: 48, unidade: "un" },
      { nome: "Dose cachaça Lobozó branca", preco: 14, unidade: "un" },
      { nome: "Dose cachaça Lobozó envelhecida", preco: 18, unidade: "un" },
      { nome: "Dose cachaça Jiquitaia branca", preco: 16, unidade: "un" },
      { nome: "Dose Princesa Isabel Jaqueira", preco: 18, unidade: "un" },
      { nome: "Dose Princesa Isabel Jequitibá", preco: 18, unidade: "un" },
      { nome: "Dose cachaça Terra Arada", preco: 18, unidade: "un" },
      { nome: "Dose cachaça Remanso Jambú", preco: 18, unidade: "un" },
      { nome: "Heineken Ultimate 330 ml", preco: 18, unidade: "un" },
      { nome: "Heineken 600 ml", preco: 25, unidade: "un" },
      { nome: "Heineken 330 ml", preco: 17, unidade: "un" },
      { nome: "Heineken 0.0 330 ml", preco: 16, unidade: "un" },
      { nome: "Praya Lager 330 ml", preco: 16, unidade: "un" },
      { nome: "Praya Clássica 330 ml", preco: 17, unidade: "un" },
      { nome: "Praya Clássica 600 ml", preco: 26, unidade: "un" },
      { nome: "Lagunitas IPA 355 ml", preco: 23, unidade: "un" },
      { nome: "Água Mamba sem gás", preco: 9, unidade: "un" },
      { nome: "Água Mamba com gás", preco: 9, unidade: "un" },
      { nome: "Suco da Mata Atlântica", preco: 16, unidade: "un" },
      { nome: "Baer-Mate", preco: 16, unidade: "un" },
      { nome: "Mate gelado", preco: 13, unidade: "un" },
      { nome: "Mate gelado com pitanga ou cambuci", preco: 16, unidade: "un" },
      { nome: "Água tônica FYS", preco: 9, unidade: "un" },
      { nome: "Água tônica FYS Zero", preco: 9, unidade: "un" },
      { nome: "Café coado 180 ml", preco: 12, unidade: "un" },
      { nome: "Café coado 350 ml", preco: 19, unidade: "un" },
    ],
  },
  {
    categoria: "Vinhos",
    itens: [
      { nome: "Borbulhante de cambuci 375 ml", preco: 99, unidade: "un" },
      { nome: "Pét Nat Vivente Branco", preco: 199, unidade: "un" },
      { nome: "Calabuig Branco", preco: 114, unidade: "un" },
      { nome: "Kriya IGP Biológico", preco: 184, unidade: "un" },
      { nome: "Heiderer-Mayer Grüner Veltliner", preco: 175, unidade: "un" },
      { nome: "Vamos de Parranda Chardonnay", preco: 140, unidade: "un" },
      { nome: "Lazy Winemaker Laranja", preco: 175, unidade: "un" },
      { nome: "Le Jaja Syrah Rosé", preco: 139, unidade: "un" },
      { nome: "Esteva", preco: 184, unidade: "un" },
      { nome: "Calabuig Tempranillo", preco: 114, unidade: "un" },
      { nome: "Tantehue Tinto", preco: 96, unidade: "un" },
      { nome: "Atalaya Tinto", preco: 124, unidade: "un" },
    ],
  },
];
