import crypto from "node:crypto";
import type { Marca } from "./db";

export type LojaDetectada =
  | "amazon"
  | "mercadolivre"
  | "shopee"
  | "aliexpress"
  | "awin"
  | "outra";

export const NOMES_LOJAS: Record<LojaDetectada, string> = {
  amazon: "Amazon",
  mercadolivre: "Mercado Livre",
  shopee: "Shopee",
  aliexpress: "AliExpress",
  awin: "Awin",
  outra: "Loja",
};

/** Lojas com link oficial de afiliado. So esses links vao para os grupos. */
export const LOJAS_OFICIAIS = ["amazon", "mercadolivre", "shopee", "aliexpress"] as const;
export type LojaOficial = (typeof LOJAS_OFICIAIS)[number];

export function ehLojaOficial(loja: string): loja is LojaOficial {
  return (LOJAS_OFICIAIS as readonly string[]).includes(loja);
}

function hostDoLink(urlStr: string): string {
  const t = (urlStr || "").trim();
  try {
    return new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/** Site da loja de verdade (onde fica a pagina do produto), em qualquer pais. */
function hostDeLoja(host: string): LojaOficial | null {
  if (/(^|\.)amazon\.(com|com\.br|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/.test(host)) return "amazon";
  if (/(^|\.)mercadoli[vb]re\.com(\.[a-z]{2})?$/.test(host)) return "mercadolivre";
  if (/(^|\.)shopee\.(com|com\.[a-z]{2}|[a-z]{2}|co\.[a-z]{2})$/.test(host)) return "shopee";
  if (/(^|\.)aliexpress\.(com|us|ru)$/.test(host)) return "aliexpress";
  return null;
}

/**
 * Detecta a loja pelo DOMINIO do link (nao por pedaco de texto: "loja.com" nao e "a.co").
 * Sem lista fixa de encurtador: qualquer dominio com o nome da loja (amazon.*, *.amazon, amzn.*,
 * mercadolivre/mercadolibre, meli.la, shopee/shope.ee/shp.ee, aliexpress) conta.
 */
export function detectarLoja(urlStr: string): LojaDetectada {
  const host = hostDoLink(urlStr);
  if (!host) return "outra";
  const loja = hostDeLoja(host);
  if (loja) return loja;
  if (/(^|\.)(amzn\.[a-z.]+|a\.co)$|(^|\.)amazon$|\.amazon\.[a-z.]+$/.test(host)) return "amazon";
  if (/(^|\.)(meli\.la|mercadoli[vb]re\.[a-z.]+)$/.test(host)) return "mercadolivre";
  if (/(^|\.)(shope\.ee|shp\.ee|shopee\.[a-z.]+)$/.test(host)) return "shopee";
  if (/(^|\.)aliexpress\.[a-z.]+$/.test(host)) return "aliexpress";
  if (/(^|\.)(awin1\.com|tidd\.ly)$/.test(host)) return "awin";
  return "outra";
}

/**
 * Ja e a pagina da loja (e nao um encurtador/redirecionador/vitrine)? So esses vao pro grupo.
 * Excecoes que sao link oficial gerado com a SUA conta: s.shopee.com.br (API da Shopee) e o
 * deep link s.click.aliexpress.com/deep_link.htm (montado com a sua aff_short_key).
 */
export function linkDeLojaOficial(url: string | null | undefined): boolean {
  const u = (url || "").trim();
  const host = hostDoLink(u);
  if (!host) return false;
  // encurtadores que pertencem as proprias lojas: valem como link oficial
  if (/^meli\.la$/i.test(host)) return true;
  if (/^(shope\.ee|shp\.ee)$/i.test(host)) return true;
  if (/^s\.shopee\.com\.br$/.test(host)) return true;
  if (/^s\.click\.aliexpress\.com$/.test(host)) return /\/deep_link\.htm/i.test(u);
  if (!hostDeLoja(host)) return false;
  // /sec/ e o encurtador do ML; /social/ e a vitrine de outro afiliado
  if (/mercadoli[vb]re\.com(\.[a-z]{2})?\/sec\//i.test(u)) return true;
  if (/mercadoli[vb]re\.com(\.[a-z]{2})?\/social\//i.test(u)) return false;
  return true;
}

const UA_EXPANDIR =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36";

/** URL canonica de produto do ML: pagina de produto ou anuncio exato em /up/MLBU. */
export function normalizarProdutoMl(bruta: string): string | null {
  let u: URL;
  try {
    const texto = bruta.replace(/\\u002F/gi, "/").replace(/&amp;/g, "&").trim();
    u = new URL(/^https?:[/][/]/i.test(texto) ? texto : `https://${texto.replace(/^[/][/]/, "")}`);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || !/^(?:www\.|produto\.)?mercadolivre\.com\.br$/i.test(u.hostname)) return null;
  if (/^[/](?:social|sec)[/]/i.test(u.pathname)) return null;
  if (/[/]up[/]MLBU\d+[/]?$/i.test(u.pathname)) {
    const anuncio = (u.searchParams.get("pdp_filters") || "").match(/^item_id:(MLB\d+)$/)?.[1];
    return anuncio ? `https://www.mercadolivre.com.br${u.pathname}?pdp_filters=item_id:${anuncio}` : null;
  }
  const produto = /[/]p[/]MLB\d+[/]?$/i.test(u.pathname) || /MLB-\d{6}/i.test(u.pathname);
  return produto ? `https://www.mercadolivre.com.br${u.pathname}` : null;
}

export function ehVitrineML(url: string): boolean {
  return /mercadoli[vb]re\.com(\.[a-z]{2})?\/social\//i.test(url || "");
}

/** Pagina que e o produto em si (nao busca, nao vitrine). */
export function ehPaginaDeProduto(url: string): boolean {
  const loja = hostDeLoja(hostDoLink(url));
  if (!loja) return false;
  if (loja === "amazon") return /\/(dp|gp\/product|gp\/aw\/d)\/[A-Z0-9]{10}/i.test(url);
  if (loja === "mercadolivre") return normalizarProdutoMl(url) !== null && !ehVitrineML(url);
  if (loja === "shopee") return /-i\.\d+\.\d+|\/product\/\d+\/\d+/.test(url);
  return /\/item\/\d+\.html/.test(url);
}

/**
 * Chegou na loja de verdade? (pagina da loja que nao e encurtador/vitrine). Daqui pra frente nao
 * segue mais: a loja as vezes joga robo pra pagina de erro (ex.: shopee.com.br/unsupported.html).
 */
export function chegouNaLoja(url: string): boolean {
  const host = hostDoLink(url);
  if (!hostDeLoja(host)) return false;
  if (/^(s\.shopee\.|shope\.ee|shp\.ee|s\.click\.aliexpress\.)/.test(host)) return false;
  if (/mercadoli[vb]re\.com(\.[a-z]{2})?\/(sec|social)\//i.test(url)) return false;
  let caminho = "";
  try {
    caminho = new URL(/^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`).pathname;
  } catch {
    return false;
  }
  if (/\/(unsupported|error|captcha|login|signin)(\.html)?([/?#]|$)/i.test(caminho)) return false;
  return true;
}

async function abrir(url: string): Promise<{ status: number; local: string; html: string } | null> {
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      const res = await fetch(url, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: { "User-Agent": UA_EXPANDIR, "Accept-Language": "pt-BR,pt;q=0.9", Accept: "text/html,*/*" },
      });
      let html = "";
      if (res.status < 300 && (res.headers.get("content-type") || "").includes("html")) {
        html = (await res.text()).slice(0, 1_500_000);
      }
      clearTimeout(timer);
      return { status: res.status, local: res.headers.get("location") || "", html };
    } catch {
      /* tenta mais uma vez */
    }
  }
  return null;
}

/** Proximo pulo escondido no HTML: meta refresh, location.href em JS, ou canonical/og:url da loja. */
function proximoPuloNoHtml(html: string, base: string): string | null {
  const absoluto = (v: string) => {
    try {
      return new URL(v.replace(/&amp;/g, "&").replace(/\\\//g, "/"), base).toString();
    } catch {
      return null;
    }
  };
  const refresh = html.match(/<meta[^>]+http-equiv=["']?refresh["']?[^>]+content=["'][^"']*url=([^"'>\s]+)/i);
  if (refresh) return absoluto(refresh[1]);
  const js = html.match(/(?:window\.|document\.)?location(?:\.href)?\s*(?:=|\.replace\(|\.assign\()\s*["']([^"']+)["']/i);
  if (js && /^https?:|^\//i.test(js[1])) return absoluto(js[1]);
  for (const re of [
    /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i,
    /<meta[^>]+property=["']og:url["'][^>]+content=["']([^"']+)["']/i,
  ]) {
    const m = html.match(re);
    const u = m && absoluto(m[1]);
    if (u && hostDeLoja(hostDoLink(u))) return u;
  }
  return null;
}

/** Pagina intermediaria (agregador, encurtador com botao) com UM produto de loja dentro: pega ele. */
function produtoUnicoNoHtml(html: string): string | null {
  const texto = html.replace(/\\u002F/gi, "/").replace(/\\\//g, "/").replace(/&amp;/g, "&");
  const achados = new Map<string, string>();
  const padroes: Array<[RegExp, (m: RegExpMatchArray) => [string, string]]> = [
    [/https?:\/\/(?:www\.)?amazon\.com\.br\/(?:[^"'\s<>]*\/)?(?:dp|gp\/product)\/([A-Z0-9]{10})/gi, (m) => [`amz:${m[1].toUpperCase()}`, `https://www.amazon.com.br/dp/${m[1].toUpperCase()}`]],
    [/https?:\/\/(?:www\.)?mercadolivre\.com\.br\/[^"'\s<>?#]*\/p\/(MLB\d+)/gi, (m) => [`ml:${m[1]}`, m[0]]],
    [/https?:\/\/produto\.mercadolivre\.com\.br\/(MLB-\d+)[^"'\s<>?#]*/gi, (m) => [`ml:${m[1]}`, m[0]]],
    [/https?:\/\/(?:www\.)?shopee\.com\.br\/[^"'\s<>?#]*-i\.(\d+)\.(\d+)/gi, (m) => [`shp:${m[2]}`, m[0]]],
    [/https?:\/\/(?:[a-z]{2,3}\.)?aliexpress\.com\/item\/(\d+)\.html/gi, (m) => [`ali:${m[1]}`, m[0]]],
  ];
  for (const [re, f] of padroes) {
    for (const m of texto.matchAll(re)) {
      const [chave, url] = f(m);
      if (!achados.has(chave)) achados.set(chave, url);
    }
  }
  return achados.size === 1 ? Array.from(achados.values())[0] : null;
}

/**
 * Link de afiliado do ML (meli.la, mercadolivre.com/sec) de outra pessoa abre a VITRINE dela
 * (/social/<perfil>?matt_tool=<tag dela>), nao o produto. A vitrine traz o produto em destaque
 * no card "card-featured": pega o link limpo do produto, sem a tag de ninguem.
 */
/** Card em destaque da vitrine: e o unico que diz qual produto o link divulga. */
export function produtoDoHtmlDaVitrineML(htmlBruto: string): string | null {
  const html = htmlBruto.replace(/\\u002F/gi, "/");
  const m = html.match(/"id"\s*:\s*"card-featured"[\s\S]{0,1500}?"url"\s*:\s*"([^"]+)"/);
  return m ? normalizarProdutoMl(m[1]) : null;
}

export async function produtoDaVitrineML(urlVitrine: string): Promise<string | null> {
  if (!ehVitrineML(urlVitrine)) return null;
  const r = await abrir(urlVitrine);
  return r?.html ? produtoDoHtmlDaVitrineML(r.html) : null;
}

/**
 * Do link que chegou (encurtador de qualquer tipo, redirecionador, vitrine, link de afiliado de
 * outra pessoa) ate a pagina da loja. Nao depende de lista de encurtadores: segue pulo a pulo
 * qualquer link que ainda nao seja a loja (ate 10 pulos) e para assim que chega nela.
 * Se nao chegar na loja, devolve o ultimo endereco (e a oferta cai em "Sem link oficial de loja").
 */
export async function desencurtarUrl(urlInicial: string): Promise<string> {
  let atual = urlInicial.trim();
  if (!/^https?:\/\//i.test(atual)) return atual;
  const vistos = new Set<string>();
  for (let pulo = 0; pulo < 10; pulo++) {
    if (chegouNaLoja(atual)) return atual;
    if (vistos.has(atual)) return atual;
    vistos.add(atual);
    const r = await abrir(atual);
    if (!r) return atual;
    if (r.status >= 300 && r.status < 400 && r.local) {
      try {
        atual = new URL(r.local, atual).toString();
      } catch {
        return atual;
      }
      continue;
    }
    // Vitrine: pelo endereco ou pelo proprio HTML (a pagina pode vir sem /social/ na URL).
    if (ehVitrineML(atual) || r.html.includes('"id":"card-featured"')) {
      return produtoDoHtmlDaVitrineML(r.html) || atual;
    }
    if (!r.html) return atual;
    const proximo = proximoPuloNoHtml(r.html, atual) || produtoUnicoNoHtml(r.html);
    if (!proximo || proximo === atual) return atual;
    atual = proximo;
  }
  return atual;
}

export function extrairHashDedup(urlStr: string, tituloFallback = ""): string {
  const loja = detectarLoja(urlStr);

  // Amazon ASIN
  if (loja === "amazon") {
    const m = urlStr.match(/(?:\/dp\/|\/gp\/product\/|\/product\/)([A-Z0-9]{10})/i);
    if (m) return `amazon:${m[1].toUpperCase()}`;
  }

  // Mercado Livre MLB ID
  if (loja === "mercadolivre") {
    const m = urlStr.match(/(MLB-?\d{7,14})/i);
    if (m) return `mercadolivre:${m[1].replace("-", "").toUpperCase()}`;
  }

  // Shopee item ID
  if (loja === "shopee") {
    const m =
      urlStr.match(/-i\.(\d+)\.(\d+)/) ||
      urlStr.match(/\/product\/(\d+)\/(\d+)/);
    if (m) return `shopee:${m[2]}`;
  }

  // AliExpress item ID
  if (loja === "aliexpress") {
    const m = urlStr.match(/\/item\/(\d+)\.html/);
    if (m) return `aliexpress:${m[1]}`;
  }

  // Fallback por URL limpa (sem query) ou titulo normalizado
  try {
    const u = new URL(urlStr);
    const base = `${u.hostname}${u.pathname}`.toLowerCase().replace(/\/+$/, "");
    const digest = crypto.createHash("sha1").update(base).digest("hex").slice(0, 12);
    return `${loja}:${digest}`;
  } catch {
    const norm = tituloFallback
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .slice(0, 60);
    const digest = crypto.createHash("sha1").update(norm || urlStr).digest("hex").slice(0, 12);
    return `${loja}:${digest}`;
  }
}

const TAGS_PLACEHOLDER = new Set([
  "suatag-20",
  "sua_tag_ml",
  "seu_id_shopee",
  "seu_id_aliexpress",
  "seu_id_awin",
  "pegaoferta-20",
]);

export function tagValida(valor?: string | null): string {
  const limpa = (valor || "").trim();
  if (!limpa || TAGS_PLACEHOLDER.has(limpa.toLowerCase())) return "";
  return limpa;
}

/**
 * Tag do Mercado Livre. O link oficial do Gerador de Links leva DOIS parametros:
 * matt_word (seu usuario de afiliado) e matt_tool (o ID da ferramenta/conta).
 * So o matt_tool nao identifica a conta. Aceita:
 *  - "usuario:12345678" (formato salvo)
 *  - "matt:usuario:12345678"
 *  - o link longo inteiro gerado pelo ML (com matt_word= e matt_tool=)
 *  - so um dos dois (fica marcado como incompleto)
 */
export function lerTagMercadoLivre(valor?: string | null): {
  word: string;
  tool: string;
  completa: boolean;
} {
  const limpa = tagValida(valor);
  let word = "";
  let tool = "";
  if (/matt_(word|tool)=/i.test(limpa)) {
    try {
      const u = new URL(limpa.startsWith("http") ? limpa : `https://x.com/?${limpa.replace(/^.*\?/, "")}`);
      word = (u.searchParams.get("matt_word") || "").trim();
      tool = (u.searchParams.get("matt_tool") || "").trim();
    } catch {
      /* segue vazio */
    }
  } else if (limpa.includes(":")) {
    const partes = limpa.split(":").map((x) => x.trim()).filter(Boolean);
    if (partes[0]?.toLowerCase() === "matt") partes.shift();
    word = partes[0] || "";
    tool = partes[1] || "";
  } else if (/^\d+$/.test(limpa)) {
    tool = limpa;
  } else {
    word = limpa;
  }
  return { word, tool, completa: Boolean(word && tool) };
}

/** Formato salvo no banco: "usuario:id". */
export function normalizarTagMercadoLivre(valor?: string | null): string {
  const t = lerTagMercadoLivre(valor);
  if (t.word && t.tool) return `${t.word}:${t.tool}`;
  return t.word || t.tool;
}

function produtoMlDireto(u: URL): boolean {
  return normalizarProdutoMl(u.toString()) !== null;
}

export function converterLinkAfiliado(
  urlExpandida: string,
  marca: Pick<
    Marca,
    "amazon_tag" | "shopee_id" | "mercadolivre_tag" | "aliexpress_id" | "awin_id"
  >
): { urlAfiliado: string; loja: LojaDetectada; convertido: boolean } {
  const loja = detectarLoja(urlExpandida);

  try {
    const u = new URL(urlExpandida);

    // Limpa parametros de rastreio de terceiros
    const remover = [
      "tag",
      "ref",
      "ref_",
      "utm_source",
      "utm_medium",
      "utm_campaign",
      "utm_content",
      "utm_term",
      "fbclid",
      "gclid",
      "matt_tool",
      "matt_word",
      "af_siteid",
      "aff_fcid",
      "aff_fsk",
      "aff_platform",
      "sk",
      // Amazon (link de outro afiliado)
      "linkCode",
      "linkId",
      "ascsubtag",
      "btn_type",
      "btn_ref",
      "creative",
      "creativeASIN",
      "camp",
      // Shopee (link de outro afiliado)
      "mmp_pid",
      "uls_trackid",
      "sp_atk",
      "xptdk",
      "af_sub_siteid",
      "af_click_lookback",
      // Mercado Livre
      "forceInApp",
      "matt_event_ts",
      "matt_d2id",
    ];
    for (const p of remover) u.searchParams.delete(p);

    const amz = tagValida(marca.amazon_tag);
    const ml = tagValida(marca.mercadolivre_tag);
    const shp = tagValida(marca.shopee_id);
    const ali = tagValida(marca.aliexpress_id);
    const awin = tagValida(marca.awin_id);

    if (loja === "amazon" && amz) {
      const m = urlExpandida.match(/(?:\/dp\/|\/gp\/product\/)([A-Z0-9]{10})/i);
      const urlLimpa = m
        ? `https://www.amazon.com.br/dp/${m[1].toUpperCase()}?tag=${encodeURIComponent(amz)}`
        : (() => {
            u.searchParams.set("tag", amz);
            return u.toString();
          })();
      return { urlAfiliado: urlLimpa, loja, convertido: true };
    }

    if (loja === "mercadolivre" && ml && produtoMlDireto(u)) {
      const t = lerTagMercadoLivre(ml);
      // O link que vem de busca do ML carrega um fragmento gigante
      // (#polycard_client=search-desktop&be_origin=searchv2&tracking_id=...&sid=search)
      // e dezenas de parametros de SERP. Nada disso e necessario para creditar:
      // o ML olha matt_word + matt_tool. Reconstroi a URL do zero, sem hash.
      const limpa = new URL(u.origin + u.pathname);
      const anuncio = (u.searchParams.get("pdp_filters") || "").match(/^item_id:(MLB\d+)$/)?.[1];
      if (anuncio && /[/]up[/]MLBU\d+[/]?$/i.test(u.pathname)) limpa.searchParams.set("pdp_filters", `item_id:${anuncio}`);
      if (t.word) limpa.searchParams.set("matt_word", t.word);
      if (t.tool) limpa.searchParams.set("matt_tool", t.tool);
      return { urlAfiliado: limpa.toString(), loja, convertido: t.completa };
    }

    if (loja === "shopee" && shp) {
      // Rastreio de terceiro (veio de link de outro afiliado ou de campanha):
      // sai tudo, entra so a nossa assinatura. gads_t_sig/base64 e assinatura de
      // Google Ads de outra conta e nao deve viajar no nosso link.
      for (const p of [
        "__mobile__",
        "exp_group",
        "gads_t_sig",
        "sp_atk",
        "xptdk",
        "utm_term",
        "utm_campaign",
        "utm_content",
        "af_siteid",
        "af_click_lookback",
        "pid",
      ]) {
        u.searchParams.delete(p);
      }
      u.searchParams.set("utm_source", `an_${shp}`);
      u.searchParams.set("utm_medium", "affiliates");
      return { urlAfiliado: u.toString(), loja, convertido: true };
    }

    // AliExpress Portals: a chave da conta (aff_short_key) vai no deep link oficial
    // s.click.aliexpress.com/deep_link.htm apontando pro produto limpo.
    if (loja === "aliexpress" && ali) {
      const m = urlExpandida.match(/\/item\/(\d+)\.html/);
      const alvo = m ? `https://pt.aliexpress.com/item/${m[1]}.html` : `${u.origin}${u.pathname}`;
      return {
        urlAfiliado: `https://s.click.aliexpress.com/deep_link.htm?aff_short_key=${encodeURIComponent(
          ali
        )}&dl_target_url=${encodeURIComponent(alvo)}`,
        loja,
        convertido: true,
      };
    }

    // Awin: o link ja traz o ID da loja (awinmid). Mantem a loja e troca so o
    // afiliado (awinaffid) pelo seu Publisher ID.
    if (awin && loja === "awin") {
      const awinOriginal = new URL(urlExpandida);
      const mid = awinOriginal.searchParams.get("awinmid") || awinOriginal.searchParams.get("mid");
      const destino = awinOriginal.searchParams.get("ued") || awinOriginal.searchParams.get("p");
      if (mid && destino && /awin1\.com$/i.test(awinOriginal.hostname)) {
        return {
          urlAfiliado: `https://www.awin1.com/cread.php?awinmid=${encodeURIComponent(
            mid
          )}&awinaffid=${encodeURIComponent(awin)}&ued=${encodeURIComponent(destino)}`,
          loja,
          convertido: true,
        };
      }
      return { urlAfiliado: urlExpandida, loja, convertido: false };
    }

    return { urlAfiliado: u.toString(), loja, convertido: false };
  } catch {
    return { urlAfiliado: urlExpandida, loja, convertido: false };
  }
}

/** Links curtos da Shopee: a comissao vai para quem GEROU o link, e nao da pra saber quem foi so pelo endereco. */
export function linkCurtoShopee(url: string): boolean {
  try {
    return /(^|\.)(s\.shopee\.com\.br|shope\.ee|shp\.ee)$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * O link carrega a SUA tag? Confere o parametro de cada loja contra o que esta salvo na marca.
 * Link curto s.shopee.com.br so conta quando a API oficial da Shopee esta ligada e o link original
 * da oferta e o produto (expandido): ai foi a sua API que gerou o link curto, com a sua conta.
 */
/** Encurtador conhecido: o host carrega o destino, nao a tag. */
function ehEncurtador(url: string): boolean {
  try {
    const u = new URL(url.trim());
    const h = u.hostname.replace(/^www\./i, "");
    if (/^(meli\.la|shope\.ee|shp\.ee|s\.shopee\.com\.br|is\.gd|tinyurl\.com|bit\.ly|t\.co|encurtador\.com\.br)$/i.test(h)) return true;
    if (/^(meli\.la|shope\.ee|shp\.ee|s\.shopee\.com\.br|is\.gd|tinyurl\.com|bit\.ly|t\.co)$/i.test(h)) return true;
    // nosso proprio redirector: <dominio>/r/<codigo>
    if (/^\/r\/[a-z0-9]{4,12}\/?$/i.test(u.pathname)) return true;
    return /mercadoli[vb]re\.com(\.[a-z]{2})?\/sec\//i.test(u.pathname);
  } catch {
    return false;
  }
}

/** Curto oficial do Mercado Livre (o que o /convert do ml-affiliate devolve). */
function ehCurtoMercadoLivre(u: URL): boolean {
  return /^(www\.)?meli\.la$/i.test(u.hostname) || /mercadoli[vb]re\.com(\.[a-z]{2})?\/sec\//i.test(u.hostname + u.pathname);
}

export function linkComTagDoUsuario(
  url: string | null | undefined,
  marca: Pick<Marca, "amazon_tag" | "shopee_id" | "mercadolivre_tag" | "aliexpress_id"> | null | undefined,
  opcoes: {
    shopeeApiAtiva: boolean;
    urlOriginal?: string | null;
    /**
     * ofertas.link_proprio: 1 = o curto do ML saiu do /convert com a etiqueta da marca.
     * null/undefined = informacao indisponivel (oferta antiga): vale a regra anterior.
     */
    linkProprio?: number | boolean | null;
  }
): boolean {
  if (!url || !marca) return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  const loja = detectarLoja(url);

  // Encurtador: a tag fica escondida atras do curto (meli.la, is.gd), entao a
  // conferencia tem que ser pelo que a oferta ERA. Vale quando a URL original
  // e pagina de produto oficial -- e o nosso proprio conversor. Link curto
  // colado de terceiro traz a original curta tambem e continua barrado.
  if (ehEncurtador(url)) {
    const original = (opcoes.urlOriginal || "").trim();
    const origemOk = Boolean(original) && original !== url && linkDeLojaOficial(original) && !ehEncurtador(original);
    // Curto do Mercado Livre: quando a oferta sabe se ele veio do /convert com a etiqueta
    // da marca (link_proprio), exige a prova. Sem a informacao, segue a regra antiga.
    if (ehCurtoMercadoLivre(u) && opcoes.linkProprio !== undefined && opcoes.linkProprio !== null) {
      return origemOk && Number(opcoes.linkProprio) === 1;
    }
    return origemOk;
  }

  if (loja === "amazon") {
    const tag = tagValida(marca.amazon_tag);
    return Boolean(tag) && u.searchParams.get("tag") === tag;
  }
  if (loja === "mercadolivre") {
    const t = lerTagMercadoLivre(marca.mercadolivre_tag);
    return produtoMlDireto(u) && t.completa && u.searchParams.get("matt_word") === t.word && u.searchParams.get("matt_tool") === t.tool;
  }
  if (loja === "shopee") {
    if (linkCurtoShopee(url)) {
      // Aceito so se a API oficial esta ligada E o produto original foi aberto (nao e o link curto de terceiro)
      const original = (opcoes.urlOriginal || "").trim();
      return (
        opcoes.shopeeApiAtiva &&
        /^s\.shopee\.com\.br$/i.test(u.hostname) &&
        detectarLoja(original) === "shopee" &&
        !linkCurtoShopee(original)
      );
    }
    const id = tagValida(marca.shopee_id);
    return Boolean(id) && u.searchParams.get("utm_source") === `an_${id}`;
  }
  if (loja === "aliexpress") {
    const id = tagValida(marca.aliexpress_id);
    return (
      Boolean(id) &&
      u.hostname === "s.click.aliexpress.com" &&
      u.searchParams.get("aff_short_key") === id
    );
  }
  return false;
}

export function formatarMoeda(valor: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(valor);
}
