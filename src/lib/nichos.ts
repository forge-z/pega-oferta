// Catalogo de nichos: cada grupo escolhe os seus, cada oferta e classificada aqui.
// Palavra com "!" no fim so casa a palavra inteira (ex.: "pet!" nao pega "peteca").
// Sem "!", casa o comeco da palavra (ex.: "game" pega "gamer" e "games").
// Titulo e palavras-chave passam pela MESMA reducao de plural (colchoes -> colchao,
// lencois -> lencol, bebes -> bebe), entao basta cadastrar o singular.

export interface FonteNicho {
  nome: string;
  url: string;
}

export interface Nicho {
  id: string;
  nome: string;
  palavras: string[];
  fontes: FonteNicho[];
}

const promobit = (slug: string, nome: string): FonteNicho => ({
  nome: `Promobit · ${nome}`,
  url: `https://www.promobit.com.br/promocoes/${slug}/`,
});

export const NICHOS: Nicho[] = [
  {
    id: "tech",
    nome: "Tech & Informática",
    palavras: [
      "notebook", "pc!", "computador", "monitor", "ssd", "hd!", "placa de video", "placa mae", "processador",
      // "intel!" inteira: prefixo pegava "inteligente"
      "ryzen", "intel!", "memoria ram", "teclado", "mouse", "webcam", "roteador", "impressora", "fone",
      "headset", "earbud", "caixa de som", "soundbar", "tv!", "smart tv", "televis", "tablet", "ipad",
      "kindle", "smartwatch", "smartband", "apple watch", "carregador", "power bank", "cabo usb",
      "filtro de linha", "alexa", "echo dot", "projetor", "camera", "drone", "pendrive", "cartao de memoria",
      "water cooler", "gabinete", "fonte atx", "nobreak", "airpods", "jbl",
    ],
    fontes: [promobit("informatica", "Informática"), promobit("eletronicos-audio-e-video", "Eletrônicos, Áudio e Vídeo")],
  },
  {
    id: "celulares",
    nome: "Celulares",
    palavras: [
      "samsung", "galaxy",
      "celular", "smartphone", "iphone", "galaxy", "motorola", "moto g", "xiaomi", "redmi", "poco!",
      "realme", "capinha", "capa para celular", "pelicula",
    ],
    fontes: [promobit("smartphones-tablets-e-telefones", "Celulares e Tablets")],
  },
  {
    id: "games",
    nome: "Games",
    palavras: [
      "game", "playstation", "ps4!", "ps5!", "xbox", "nintendo", "switch!", "console", "dualsense",
      "controle sem fio", "joystick", "steam",
      // "jogo" sozinho pegava "jogo de cama", "jogo de panelas", "jogo de chaves"
      "jogo para ps", "jogo para xbox", "jogo para nintendo", "jogo para switch", "jogo para pc!",
      "jogo midia fisica", "jogo digital",
    ],
    fontes: [promobit("games", "Games e Consoles")],
  },
  {
    id: "casa",
    nome: "Casa & Cozinha",
    palavras: [
      "forminha", "xicara", "pires", "louca", "papai noel", "natal",
      "lava loucas", "lava-loucas", "lavaloucas", "nebulizador", "papel de parede", "papel parede",
      "airfryer", "air fryer", "fritadeira", "cafeteira", "liquidificador", "batedeira", "panela", "frigideira",
      "micro-ondas", "microondas", "geladeira", "refrigerador", "cervejeira", "freezer", "adega", "chopeira", "frigobar", "fogao", "cooktop", "forno", "aspirador",
      "robo aspirador", "ventilador", "ar condicionado", "ar-condicionado", "condicionador de ar", "split", "maquina de lavar", "lava e seca",
      "lava-louca", "jogo de cama", "lencol", "toalha", "travesseiro", "edredom", "colchao", "sofa", "cadeira",
      "mesa!", "tapete", "cortina", "luminaria", "faqueiro", "talheres", "pote", "garrafa termica", "chaleira",
      "sanduicheira", "mixer", "purificador", "ferro de passar",
      "manta", "climatizador", "cuba", "pia!", "xicara", "xícara", "maquina de costura", "costura",
      "campainha", "interfone", "fechadura", "guarda-roupa", "guarda roupa", "closet", "armario", "estante",
      "rack", "escrivaninha", "buffet", "sofa-cama",
      "degrau", "degraus", "step dots", "pingadeira", "torneira",
      "omo", "lava-roupas", "lava roupas", "mop", "balde", "sabao em po", "amaciante",
      // casa: itens do plantao que ficavam sem nicho
      "aparelho de jantar", "jogo de jantar", "aparelho de cha", "aparelho de chá", "jogo de cha", "jogo de chá",
      "tinta acrilica", "tinta acrílica", "tinta eucatex", "tinta esmalte", "tinta latex", "tinta látex", "tinta para parede", "tinta de parede", "eucatex",
      "tanque", "aco inox", "aço inox", "repelente", "sbp",
    ],
    fontes: [
      promobit("eletrodomesticos", "Eletrodomésticos"),
      promobit("eletroportateis", "Eletroportáteis"),
      promobit("utensilios-domesticos", "Utensílios Domésticos"),
      promobit("cama-mesa-e-banho", "Cama, Mesa e Banho"),
      promobit("moveis-e-decoracao", "Móveis e Decoração"),
    ],
  },
  {
    id: "beleza",
    nome: "Beleza & Cuidados",
    palavras: [
      "oleo de banho", "dove", "lip glitter", "glitter",
      "gillette", "lanolina", "massageador", "aparelho de barbear", "wella",
      "perfume", "eau de", "colonia", "maquiagem", "batom", "base liquida", "rimel", "mascara de cilios",
      "shampoo", "condicionador", "creme", "hidratante", "protetor solar", "skin care", "serum", "secador",
      "chapinha", "prancha", "escova rotativa", "barbeador", "aparador", "desodorante", "sabonete",
      "escova de dente", "creme dental", "boticario", "natura!", "loreal", "nivea",
    ],
    fontes: [promobit("perfumes-e-beleza", "Perfumes e Beleza"), promobit("saude-e-higiene", "Saúde e Higiene")],
  },
  {
    id: "moda",
    nome: "Moda & Acessórios",
    palavras: [
      "acessorio", "acessórios", "presilha", "tiara", "prendedor", "kit condor",
      "camiseta", "camisa", "blusa", "calca", "bermuda", "short", "vestido", "saia", "tenis", "sapato",
      "sandalia", "chinelo", "bota!", "bolsa", "mochila", "carteira", "relogio", "jaqueta", "moletom",
      "casaco", "cueca", "calcinha", "sutia", "meia!", "meias!", "lingerie", "oculos", "bone!", "pijama",
      "nike", "adidas", "puma", "olympikus", "havaianas",
    ],
    fontes: [
      promobit("moda-e-calcados-femininos", "Moda Feminina"),
      promobit("moda-e-calcados-masculinos", "Moda Masculina"),
      promobit("relogios-e-joias", "Relógios e Joias"),
    ],
  },
  {
    id: "fitness",
    nome: "Fitness & Suplementos",
    palavras: [
      "whey", "creatina", "suplemento", "pre-treino", "pre treino", "bcaa", "colageno", "proteina", "barra de proteina",
      "termogenico", "academia", "halter", "anilha", "kettlebell", "elastico de treino", "tapete de yoga",
      "yoga", "bicicleta", "bike!", "corrida", "esteira eletrica", "squeeze", "growth", "max titanium",
      "integralmedica",
    ],
    fontes: [promobit("suplementos-e-fitness", "Suplementos e Fitness"), promobit("esporte-e-lazer", "Esporte e Lazer")],
  },
  {
    id: "bebes",
    nome: "Bebês & Crianças",
    palavras: [
      "hipoglos", "babymed", "pomada", "lenco umedecido", "mamypoko", "haste", "algodao", "assadura",
      "escavadeira", "brinquedo", "brinquedos", "toy story", "shimmer",
      // "bebe!" inteira: prefixo pegava "bebedouro"/"bebedor" (bebes vira bebe pela reducao)
      "bebe!", "fralda", "pampers", "huggies", "infantil", "infantis", "infancia", "criancas", "reborn", "buba", "nuk!", "mictorio", "mictório", "garrafinha", "cadeira para auto", "cadeira auto", "bebe conforto", "lencos umedecidos", "lenco umedecido", "fraldas", "chupetas", "mamadeiras", "macacoes", "toalhas umedecidas", "carrinhos de bebe", "crianca", "brinquedo", "lego", "boneca", "barbie",
      "hot wheels", "carrinho de bebe", "mamadeira", "chupeta", "lenco umedecido", "berco", "cadeirinha",
      // bebes: gel dental e papelaria infantil nao tinham vocabulario
      "assento de elevacao", "assento de elevação", "cosco",
      "gel dental", "cocorico", "cocoricó",
      "lapis de cor", "lápis de cor",
      "fisher-price", "mega bloks",
      // brinquedos que nao traziam o vocabulario de bebe e ficavam sem nicho
      "massinha",
      "play doh",
      "play-doh",
      "quebra-cabeca",
      "quebra cabeca",
      "puzzle",
      "jogo de tabuleiro",
      "jogo infantil",
      "action figure",
      "pelucia",
      "boneco",
      "blocos de montar",
      "montessori",
      "didatico",
      "slime",
      "giz de cera",
      "tinta guache",
      "massa de modelar",
      "patinete",
      "bicicleta infantil",
      "piscina inflavel",
      "brinquedos",
      "lol surprise",
      "funko",
      "playmobil",
      "colecionavel",
    ],
    fontes: [promobit("bebes-e-criancas", "Bebês e Crianças"), promobit("brinquedos-e-hobbies", "Brinquedos")],
  },
  {
    id: "pet",
    nome: "Pet",
    palavras: [
      "pet!", "pets!", "cachorro", "cao!", "caes!", "gato!", "gatos!", "racao", "areia sanitaria", "coleira",
      "peitoral", "petisco", "arranhador", "comedouro", "golden", "premier pet", "pedigree", "whiskas",
    ],
    fontes: [promobit("petshop", "Pet Shop")],
  },
  {
    id: "mercado",
    nome: "Mercado & Bebidas",
    palavras: [
      "jack daniel", "cerveja", "vinho", "gin", "vodka", "espumante", "licor", "whisky", "bebida",
      "whisky", "bebida", "bebidas",
      "gatorade", "isotonico", "isotônico", "ketchup", "maionese",
      "biscoito", "bolacha", "cafe!", "capsula", "chocolate", "cerveja", "vinho", "vodka", "whisky", "gin!",
      "refrigerante", "leite", "arroz", "feijao", "azeite", "acucar", "sabao", "lava roupas", "detergente",
      "papel higienico", "amaciante", "nescau", "nescafe", "oreo", "heineken",
      // mercado: salgadinho e energetico caem aqui, nao em beleza
      "pringles", "salgadinho", "batata frita", "energetico", "energético", "monster ultra",
    ],
    fontes: [promobit("supermercado-e-delivery", "Supermercado"), promobit("bebidas", "Bebidas")],
  },
  {
    id: "ferramentas",
    nome: "Ferramentas & Reforma",
    palavras: [
      "furadeira", "parafusadeira", "martelete", "serra!", "esmerilhadeira", "ferramenta", "jogo de chaves",
      "lavadora de alta pressao", "wap", "torneira", "chuveiro", "jardim", "mangueira", "bosch", "makita",
      "dewalt", "black+decker", "tramontina",
    ],
    fontes: [promobit("ferramentas-e-jardim", "Ferramentas e Jardim"), promobit("casa-e-construcao", "Casa e Construção")],
  },
  {
    id: "auto",
    nome: "Carro & Moto",
    palavras: ["pneu", "carro", "moto!", "automotivo", "oleo de motor", "capacete", "som automotivo", "calibrador", "aspirador automotivo"],
    fontes: [promobit("pecas-e-acessorios-para-automoveis", "Carro e Moto")],
  },
  {
    id: "livros",
    nome: "Livros",
    palavras: [
      "livro",
      "livraria",
      "sebo",
      "editora",
      "exemplar",
      "ebook",
      "e-book",
      "kindle",
      "capa dura",
      "capa comum",
      "brochura",
      "autografado",
      "colecao",
      // plural: colecao -> colecoes perde o "a", entao o prefixo nao pega
      "colecoes",
      "colecionador",
      "fabulas",
      // "contos" vira "conto" na reducao de plural: inteira para nao pegar "contorno"
      "contos!",
      "historinhas",
      // "box" e "manga" sozinhos pegavam "box banheiro" e "camiseta manga longa"
      "box de livro",
      "box livro",
      "hq!",
      "manga vol",
      "manga panini",
      "manga jbc",
      "manga newpop",
      "quadrinho",
      "graphic novel",
      "trilogia",
      "biografia",
      "autobiografia",
      "dicionario",
      "biblia",
      "poesia",
      "literatura",
      "romance!",
      "conto!",
      "cronica",
      "intrinseca",
      "companhia das letras",
      "sextante",
      "rocco",
      "record!",
      "harpercollins",
      "planeta!",
      "darkside",
      "suma!",
      "leya",
      "gutenberg",
      "novo seculo",
      "vestigio",
      "todavia",
      "alta books",
    ],
    fontes: [promobit("livros-ebooks-e-ereaders", "Livros e eBooks")],
  },
  {
    id: "viagem",
    nome: "Viagem",
    // "pacote" sozinho pegava "pacote de fraldas"
    palavras: [
      "passagem", "passagens", "hotel", "hospedagem", "viagem", "mala de viagem",
      "pacote de viagem", "pacote turistico", "pacote de ferias", "voo!", "voos!",
      // inteira: "milhas" vira "milha" e o prefixo pegaria "milhao"
      "milhas!",
    ],
    fontes: [promobit("viagem", "Viagem")],
  },
];

/** Fontes de varios nichos ao mesmo tempo (cada oferta e classificada pelo titulo). */
export const FONTES_GERAIS: FonteNicho[] = [
  { nome: "Pechinchou · Ofertas do Dia", url: "https://www.pechinchou.com.br/" },
];

export const NICHOS_POR_ID = new Map(NICHOS.map((n) => [n.id, n]));

/** Plural -> singular aproximado: oes/aes -> ao, ais -> al, eis -> el, ois -> ol, ns -> m, s final. */
function singular(palavra: string): string {
  if (palavra.length < 3 || !/[a-z]s$/.test(palavra)) return palavra;
  if (/(oes|aes)$/.test(palavra)) return `${palavra.slice(0, -3)}ao`;
  if (/ais$/.test(palavra)) return `${palavra.slice(0, -3)}al`;
  if (/eis$/.test(palavra)) return `${palavra.slice(0, -3)}el`;
  if (/ois$/.test(palavra)) return `${palavra.slice(0, -3)}ol`;
  if (/ns$/.test(palavra)) return `${palavra.slice(0, -2)}m`;
  return palavra.slice(0, -1);
}

function normalizar(texto: string): string {
  const limpo = texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9+\-]+/g, " ");
  return ` ${limpo.split(" ").map(singular).join(" ")} `;
}

const PADROES = NICHOS.map((n) => ({
  id: n.id,
  testes: n.palavras.map((p) => {
    const inteira = p.endsWith("!");
    const termo = normalizar(inteira ? p.slice(0, -1) : p).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(inteira ? ` ${termo} ` : ` ${termo}`);
  }),
}));

/** Descobre os nichos de uma oferta pelo titulo (pode ser mais de um). */
/**
 * Titulos em que uma palavra de um nicho aparece com outro sentido.
 * "Condicionador de ar" nao e condicionador de cabelo: sem isso o ar-condicionado
 * entrava tambem como beleza.
 */
const EXCECOES: Array<{ quando: RegExp; remove: string }> = [
  { quando: /condicionador de ar|ar condicionado|ar-condicionado|split|inverter/, remove: "beleza" },
];

export function classificarNichos(titulo: string): string[] {
  const t = normalizar(titulo);
  const achados = PADROES.filter((p) => p.testes.some((re) => re.test(t))).map((p) => p.id);
  return achados.filter((id) => !EXCECOES.some((e) => e.remove === id && e.quando.test(t)));
}

export function lerListaNichos(valor: string | null | undefined): string[] {
  return (valor || "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => NICHOS_POR_ID.has(s));
}
