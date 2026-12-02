/**
 * ml-affiliate — gera link curto oficial do Mercado Livre (meli.la).
 *
 * O ML nao tem API publica de afiliado: o botao "Gerar" do Linkbuilder chama um
 * endpoint interno. Aqui um Chromium mantem a sessao da conta (injetada por
 * cookies, nunca por senha) e chama esse mesmo endpoint de dentro da aba do
 * painel, com a mesma origem, cookies e CSRF.
 */
const express = require("express");
const axios = require("axios");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const PORT = Number(process.env.PORT) || 3200;
const SECRET = process.env.WEBHOOK_SECRET || "";
const USER_DATA = process.env.USER_DATA_DIR || "/app/user_data";
const MATT_TOOL = (process.env.ML_MATT_TOOL || "").trim();
const EXPECTED_TAG = (process.env.ML_EXPECTED_TAG || "").trim();
const EXTRA_TAGS = (process.env.ML_EXTRA_TAGS || "").split(",").map((s) => s.trim()).filter(Boolean);
const TAGS = [EXPECTED_TAG, ...EXTRA_TAGS].filter(Boolean);
const COLLAB_ROOT = (process.env.ML_COLLABORATOR_ROOT_ID || "").trim();
const VIA = (process.env.ML_CONVERT_VIA || "api").toLowerCase();

const PANEL_URL = "https://www.mercadolivre.com.br/afiliados/linkbuilder";
const CREATE_LINK_PATH = "/affiliate-program/api/v2/affiliates/createLink";
const SHORTLINK_RE = /https?:\/\/(?:meli\.la|mercadolivre\.com\/sec)\/[A-Za-z0-9]+/;

const PROFILES = {
  mac: {
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36",
    viewport: { width: 1280, height: 800 },
  },
  pi: {
    userAgent:
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36",
    viewport: { width: 1280, height: 800 },
  },
};
const BASE_ARGS = ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"];

let ctx = null;
let page = null;
let pageAbertaEm = 0;
let expiradaAte = 0; // quando > Date.now(), evita bater no painel de novo
const cache = new Map(); // urlLimpa -> { shortlink, em }
const CACHE_MS = 6 * 60 * 60 * 1000;

function plataforma() {
  try {
    const p = fs.readFileSync(path.join(USER_DATA, ".active-platform"), "utf8").trim();
    return PROFILES[p] ? p : "mac";
  } catch {
    return "mac";
  }
}

function launchOpts() {
  const perfis = PROFILES[plataforma()] || PROFILES.mac;
  return {
    headless: true,
    args: BASE_ARGS,
    userAgent: perfis.userAgent,
    viewport: perfis.viewport,
  };
}

async function abrirContexto() {
  fs.mkdirSync(USER_DATA, { recursive: true });
  if (!ctx) ctx = await chromium.launchPersistentContext(USER_DATA, launchOpts());
  return ctx;
}

async function fecharContexto() {
  if (ctx) {
    await ctx.close().catch(() => {});
    ctx = null;
    page = null;
  }
}

async function abaDoPainel() {
  const context = await abrirContexto();
  const velha = !page || page.isClosed() || Date.now() - pageAbertaEm > 10 * 60 * 1000;
  if (velha) {
    if (page && !page.isClosed()) await page.close().catch(() => {});
    page = await context.newPage();
    await page.goto(PANEL_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
    pageAbertaEm = Date.now();
    if (/\/login|\/registration|account-verification/i.test(page.url())) {
      throw new Error("sessao_expirada");
    }
  }
  return page;
}

function chaveResp(item) {
  if (item.error_code != null || !item.short_url) {
    const code = Number(item.error_code);
    const kind = code === 109 ? "tag_nao_associada" : code === 111 ? "fora_do_programa" : code === 100 ? "url_invalida" : "item_error";
    return { ok: false, kind, detail: item.message || "" };
  }
  const m = String(item.short_url).match(SHORTLINK_RE);
  if (!m) return { ok: false, kind: "resposta_invalida" };
  if (EXPECTED_TAG && item.tag && item.tag !== EXPECTED_TAG && !TAGS.includes(item.tag)) {
    return { ok: false, kind: "conta_errada", detail: `tag ${item.tag}` };
  }
  if (MATT_TOOL && item.long_url) {
    try {
      const mt = new URL(item.long_url).searchParams.get("matt_tool");
      if (mt && mt !== MATT_TOOL) return { ok: false, kind: "conta_errada", detail: `matt_tool ${mt}` };
    } catch {}
  }
  return { ok: true, shortlink: m[0] };
}

async function criarLink(produtoUrl, tag) {
  const p = await abaDoPainel();
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    const r = await p.evaluate(
      async ({ caminho, url, etiqueta }) => {
        const meta = document.querySelector('meta[name="csrf-token"]');
        const headers = { "Content-Type": "application/json", Accept: "application/json, text/plain, */*" };
        if (meta && meta.content) headers["x-csrf-token"] = meta.content;
        const res = await fetch(caminho, {
          method: "POST",
          headers,
          credentials: "same-origin",
          body: JSON.stringify({ urls: [url], tag: etiqueta }),
        });
        return { status: res.status, texto: await res.text() };
      },
      { caminho: CREATE_LINK_PATH, url: produtoUrl, etiqueta: tag }
    );
    if (r.status === 401 || r.status === 403) {
      // CSRF velho: fecha a aba e tenta de novo uma vez
      if (page) await page.close().catch(() => {});
      page = null;
      if (tentativa === 0) continue;
      return { ok: false, kind: "sessao_expirada" };
    }
    if (r.status !== 200) return { ok: false, kind: "http", detail: `HTTP ${r.status}` };
    try {
      const j = JSON.parse(r.texto);
      const item = j && j.urls && j.urls[0];
      if (!item) return { ok: false, kind: "resposta_invalida" };
      return chaveResp(item);
    } catch (e) {
      return { ok: false, kind: "resposta_invalida", detail: String(e.message).slice(0, 80) };
    }
  }
  return { ok: false, kind: "desconhecido" };
}

function isCleanProductUrl(u) {
  return /\/p\/MLB\d+/i.test(u) || /\/MLB-?\d{6,}/i.test(u);
}

async function resolverAteProduto(rawUrl, maxHops = 4) {
  let atual = rawUrl;
  for (let i = 0; i < maxHops; i++) {
    if (isCleanProductUrl(atual)) return atual.split("#")[0];
    let res;
    try {
      res = await axios.get(atual, {
        maxRedirects: 0,
        timeout: 10000,
        validateStatus: (s) => s >= 200 && s < 400,
        headers: { "User-Agent": (PROFILES[plataforma()] || PROFILES.mac).userAgent },
      });
    } catch {
      return null;
    }
    const loc = res.headers && res.headers.location;
    if (!loc) return null;
    atual = new URL(loc, atual).toString();
    if (isCleanProductUrl(atual)) return atual.split("#")[0];
    if (/(?:\/captcha\/wall|gz\/account-verification)/i.test(atual)) return null;
  }
  return null;
}

const app = express();
app.use(express.json({ limit: "2mb" }));
// aceita tambem corpo texto puro (JSON colado ou header string do Cookie-Editor)
app.use(express.text({ type: ["text/*"], limit: "2mb" }));

function requireSecret(req, res, next) {
  if (!SECRET) return res.status(500).json({ error: "WEBHOOK_SECRET nao configurado" });
  if (req.get("x-webhook-secret") !== SECRET) return res.status(401).json({ error: "secret invalido" });
  next();
}

app.get("/health", (_req, res) => res.json({ ok: true, via: VIA, tags: TAGS.length, cache: cache.size }));

function extrairListaDeCookies(corpo) {
  if (Array.isArray(corpo)) return corpo;
  if (corpo && Array.isArray(corpo.cookies)) return corpo.cookies;
  if (typeof corpo === "string") {
    const texto = corpo.trim();
    try {
      const j = JSON.parse(texto);
      if (Array.isArray(j)) return j;
      if (j && Array.isArray(j.cookies)) return j.cookies;
    } catch {}
    // formato "Header String": a=1; b=2
    const pares = texto.split(";").map((p) => p.trim()).filter((p) => p.includes("="));
    if (pares.length) {
      return pares.map((p) => {
        const i = p.indexOf("=");
        return { name: p.slice(0, i).trim(), value: p.slice(i + 1).trim(), domain: ".mercadolivre.com.br", path: "/" };
      });
    }
  }
  return null;
}

async function injetarCookies(bruto, plataformaPedida) {
  const lista = extrairListaDeCookies(bruto);
  if (!lista || !lista.length) {
    return { ok: false, status: 400, corpo: { error: "nao entendi o corpo", dica: "mande o array JSON do Cookie-Editor (Export -> JSON)" } };
  }
  const cookies = lista
    .map((c) => {
      const out = { name: c.name, value: c.value, domain: c.domain, path: c.path || "/", httpOnly: !!c.httpOnly, secure: !!c.secure };
      const exp = c.expires > 0 ? c.expires : c.expirationDate > 0 ? c.expirationDate : 0;
      if (exp) out.expires = Math.floor(exp);
      const ss = String(c.sameSite || "").toLowerCase();
      if (ss === "strict") out.sameSite = "Strict";
      else if (ss === "lax") out.sameSite = "Lax";
      else if (ss === "no_restriction" || ss === "none") out.sameSite = "None";
      return out;
    })
    .filter((c) => c.name && c.value && c.domain);

  const plat = String(plataformaPedida || "").toLowerCase();
  if (PROFILES[plat]) fs.writeFileSync(path.join(USER_DATA, ".active-platform"), plat);

  await fecharContexto();
  const context = await chromium.launchPersistentContext(USER_DATA, launchOpts());
  await context.addCookies(cookies);
  let switchFeito = { switched: false, skipped: true };
  if (COLLAB_ROOT) {
    const pg = await context.newPage();
    try {
      await pg.goto(
        `https://www.mercadolivre.com.br/accounts-widget/switch/user/collaborator?root_user_id=${encodeURIComponent(COLLAB_ROOT)}`,
        { waitUntil: "domcontentloaded", timeout: 30000 }
      );
      switchFeito = { switched: true };
    } catch (e) {
      switchFeito = { switched: false, error: String(e.message).slice(0, 120) };
    } finally {
      await pg.close().catch(() => {});
    }
  }
  await context.close();
  ctx = null;
  page = null;
  expiradaAte = 0;
  try {
    fs.writeFileSync(
      path.join(USER_DATA, ".ultima-injecao"),
      JSON.stringify({ em: new Date().toISOString(), total: cookies.length, dominios: [...new Set(cookies.map((c) => c.domain))], plataforma: plataforma() })
    );
  } catch {}
  return { ok: true, status: 200, corpo: { status: "ok", total_recebidos: cookies.length, platform: plataforma(), collaboratorSwitch: switchFeito } };
}

app.post("/login/cookies", requireSecret, async (req, res) => {
  const r = await injetarCookies(req.body, req.query.platform);
  return res.status(r.status).json(r.corpo);
});

// ---- pagina de colagem (sem terminal) ----
const tokensUpload = new Map(); // token -> expira em ms

app.post("/upload-token", requireSecret, (_req, res) => {
  const t = require("node:crypto").randomBytes(18).toString("hex");
  tokensUpload.set(t, Date.now() + 15 * 60 * 1000);
  res.json({ url: `https://ml.forgez.me/upload?t=${t}`, validade_min: 15 });
});

const PAGINA = (t) => `<!doctype html><html lang="pt-BR"><meta charset="utf-8">
<title>Injetar sessao do Mercado Livre</title>
<style>body{font:15px system-ui;background:#141317;color:#eee;margin:0;padding:24px;max-width:760px}
textarea{width:100%;height:220px;background:#0d0c0f;color:#9ef;border:1px solid #333;border-radius:8px;padding:10px;font:12px ui-monospace}
button{margin-top:10px;background:#f95c1f;color:#fff;border:0;border-radius:8px;padding:12px 20px;font-weight:600;cursor:pointer}
pre{background:#0d0c0f;border:1px solid #333;border-radius:8px;padding:10px;white-space:pre-wrap}</style>
<h2>Injetar sessao do Mercado Livre</h2>
<p>No Chrome logado: <b>Cookie-Editor</b> &rarr; <b>Export &rarr; JSON</b>. Cole abaixo e envie.</p>
<form method="POST" action="/upload">
<input type="hidden" name="t" value="${t}">
<textarea name="cookies" placeholder='[ { "name": "...", "value": "...", "domain": ".mercadolivre.com.br" } ]'></textarea>
<button type="submit">Enviar cookies</button>
</form>
<p style="color:#888;font-size:12px">O JSON so vai para o seu container, por HTTPS. Nao passa por terceiros.</p>`;

app.get("/upload", (req, res) => {
  const t = String(req.query.t || "");
  const exp = tokensUpload.get(t);
  if (!exp || exp < Date.now()) return res.status(401).send("link expirado: gere outro com POST /upload-token");
  res.type("html").send(PAGINA(t));
});

app.post("/upload", express.urlencoded({ extended: false, limit: "2mb" }), async (req, res) => {
  const t = String((req.body && req.body.t) || "");
  const exp = tokensUpload.get(t);
  if (!exp || exp < Date.now()) return res.status(401).send("link expirado: gere outro com POST /upload-token");
  tokensUpload.delete(t); // uso unico
  const r = await injetarCookies(String((req.body && req.body.cookies) || ""), "mac");
  const corpo = r.ok
    ? `Sessao injetada: ${r.corpo.total_recebidos} cookies. Confira com GET /session-check-status e o header x-webhook-secret`
    : `Falhou: ${JSON.stringify(r.corpo)}`;
  res.type("html").send(`<body style="font:15px system-ui;background:#141317;color:#eee;padding:24px"><pre>${corpo}</pre></body>`);
});

app.get("/session-check-status", requireSecret, async (_req, res) => {
  try {
    const p = await abaDoPainel();
    const logado = !/\/login|\/registration|account-verification/i.test(p.url());
    return res.json({ logado, url: p.url() });
  } catch (e) {
    return res.status(401).json({ logado: false, erro: String(e.message).slice(0, 120) });
  }
});

const CACHE_META = new Map();
const TTL_META = 10 * 60 * 1000;

/** "Lego Minecraft ... - R$ 135" -> { titulo: "Lego Minecraft ...", preco: "135" } */
function separarTituloPreco(bruto) {
  const texto = String(bruto || "").trim();
  const m = texto.match(/^(.*?)\s*[-–]\s*R\$\s*([\d.]+)(?:,(\d{2}))?\s*$/);
  if (!m) return { titulo: texto, preco: "" };
  const inteiro = m[2].replace(/\./g, "");
  return { titulo: m[1].trim(), preco: m[3] ? `${inteiro},${m[3]}` : inteiro };
}

app.get("/meta", requireSecret, async (req, res) => {
  const alvo = String(req.query.url || "").trim();
  if (!/^https?:\/\//i.test(alvo)) return res.status(400).json({ error: "url invalida" });
  try {
    const context = await abrirContexto();
    const pg = await context.newPage();
    try {
      const emCache = CACHE_META.get(alvo);
      if (emCache && Date.now() - emCache.em < TTL_META) return res.json(emCache.dados);
      await pg.goto(alvo, { waitUntil: "domcontentloaded", timeout: 35000 });
      await pg.waitForTimeout(1500);
      const dados = await pg.evaluate(() => {
        const meta = (sel) => {
          const el = document.querySelector(sel);
          return el ? el.getAttribute("content") || "" : "";
        };
        let titulo = meta('meta[property="og:title"]');
        let preco = meta('meta[property="product:price:amount"]') || meta('meta[property="og:price:amount"]') || "";
        let imagem = meta('meta[property="og:image"]');
        if (!titulo) {
          const h1 = document.querySelector("h1.ui-pdp-title") || document.querySelector("h1");
          titulo = h1 ? h1.textContent.trim() : "";
        }
        if (!preco) {
          const frac = document.querySelector(".ui-pdp-price__second-line .andes-money-amount__fraction");
          const cents = document.querySelector(".ui-pdp-price__second-line .andes-money-amount__cents");
          if (frac) preco = frac.textContent.trim() + (cents ? "," + cents.textContent.trim() : "");
        }
        if (!imagem) {
          const img = document.querySelector("img.ui-pdp-image") || document.querySelector("#landingImage");
          imagem = img ? img.getAttribute("src") || "" : "";
        }
        return { titulo, preco, imagem, url: location.href };
      });
      // A vitrine do afiliado entrega titulo e preco juntos no og:title.
      const separado = separarTituloPreco(dados.titulo);
      const final = { ...dados, titulo: separado.titulo, preco: dados.preco || separado.preco };
      CACHE_META.set(alvo, { em: Date.now(), dados: final });
      return res.json(final);
    } finally {
      await pg.close().catch(() => {});
    }
  } catch (e) {
    return res.status(500).json({ error: String(e.message).slice(0, 160) });
  }
});

app.get("/session-check", requireSecret, async (_req, res) => {
  try {
    const p = await abaDoPainel();
    const logado = !/\/login|\/registration|account-verification/i.test(p.url());
    const texto = await p.evaluate(() => document.body.innerText.slice(0, 4000));
    const tag = (texto.match(/Etiqueta em uso:\s*\n?\s*(\S+)/) || [])[1] || "";
    return res.status(logado ? 200 : 401).json({ logado, tag, url: p.url() });
  } catch (e) {
    expiradaAte = Date.now() + 2 * 60 * 1000;
    return res.status(401).json({ logado: false, erro: String(e.message).slice(0, 120) });
  }
});

/**
 * Alguns links do Linkbuilder abrem a pagina de LISTAS do afiliado
 * (/social/<perfil>/lists) em vez do produto -- o visitante nao ve o item e a
 * oferta perde o sentido. Aqui o curto e aberto para conferir o destino.
 *
 * IMPORTANTE: a conferencia roda num navegador ANONIMO, sem os cookies da conta
 * de afiliado. Abrir o proprio link curto com a conta logada pode ser lido pelo
 * Mercado Livre como clique fraudulento (autoclique) e inflar o relatorio.
 */
let ctxAnonimo = null;
async function contextoAnonimo() {
  if (ctxAnonimo && !ctxAnonimo.browser()?.isConnected?.()) ctxAnonimo = null;
  if (!ctxAnonimo) {
    const browser = await chromium.launch({ args: BASE_ARGS });
    ctxAnonimo = await browser.newContext({
      userAgent: CFG[plataforma()].userAgent,
      viewport: CFG[plataforma()].viewport,
    });
    ctxAnonimo.__browser = browser;
  }
  return ctxAnonimo;
}

async function destinoDoCurto(curto) {
  const context = await contextoAnonimo();
  const pg = await context.newPage();
  try {
    await pg.goto(curto, { waitUntil: "domcontentloaded", timeout: 25000 });
    await pg.waitForTimeout(700);
    return pg.url();
  } finally {
    await pg.close().catch(() => {});
  }
}

// --- dono do link curto -----------------------------------------------------
// /social/<slug> identifica a conta de afiliado dona do link curto. Nao basta
// o dominio: meli.la de agregador (Pechinchou e afins) tambem e' meli.la, e
// repostar isso entrega a comissao ao dono do link, nao a nos.
function nossoSlug() {
  return String(process.env.ML_PROFILE_SLUG || "alex_brgs").trim().toLowerCase();
}

async function donoDoLinkCurto(curto) {
  try {
    const r = await fetch(curto, {
      redirect: "manual",
      signal: AbortSignal.timeout(12000),
      headers: { "user-agent": (PROFILES[plataforma()] || PROFILES.mac).userAgent },
    });
    const loc = String(r.headers.get("location") || "");
    const m = loc.match(/\/social\/([A-Za-z0-9_.-]+)/i);
    if (!m) return null;
    return m[1].toLowerCase() === nossoSlug() ? "nosso" : "terceiro";
  } catch {
    return null;
  }
}

// A pagina /social/ de terceiro traz o JSON do card com action_links:
// id=show_product e a url do produto. Marcador e' confiavel; casar titulo com
// slug pegava o produto errado (recomendacoes da propria pagina).
async function produtoDoLinkDeTerceiro(curto) {
  try {
    const r = await fetch(curto, {
      redirect: "follow",
      signal: AbortSignal.timeout(20000),
      headers: {
        "user-agent": (PROFILES[plataforma()] || PROFILES.mac).userAgent,
        "accept-language": "pt-BR",
      },
    });
    let html = String(await r.text());
    html = html.split("\\u002F").join("/").split("\\/").join("/");
    const marcador = html.indexOf("show_product");
    if (marcador < 0) return produtoPorTitulo(html);
    const trecho = html.slice(marcador, marcador + 900);
    const posUrl = trecho.indexOf("url");
    if (posUrl < 0) return null;
    const abre = trecho.indexOf("\"", trecho.indexOf(":", posUrl));
    const fecha = trecho.indexOf("\"", abre + 1);
    if (abre < 0 || fecha < 0) return null;
    let limpo = trecho.slice(abre + 1, fecha).split("#")[0].replace(/&amp;/g, "&");
    const lixo = ["matt_event_ts", "matt_d2id", "matt_tracing_id", "matt_tool_id", "matt_word", "matt_tool", "reco_id", "tracking_id", "c_id", "c_uid", "source", "polycard_client"];
    for (const chave of lixo) limpo = limpo.replace(new RegExp("[?&]" + chave + "=[^&]*", "gi"), "");
    limpo = limpo.replace(/[?&]+$/, "");
    if (!/^https?:\/\//i.test(limpo)) return null;
    return limpo;
  } catch {
    return null;
  }
}


// Fallback para paginas sem o marcador: usa o og:title e os links de produto,
// exigindo que TODOS os termos do slug aparecam no titulo (evita pegar
// recomendacao parecida).
function produtoPorTitulo(html) {
  const semAcento = (x) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const bruto = (html.match(/<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']+)/i) || [])[1] || "";
  const titulo = bruto.replace(/\s*-\s*R\$.*$/i, "");
  const palavras = new Set(semAcento(titulo).split(/[^a-z0-9]+/).filter((w) => w.length > 2));
  if (!palavras.size) return null;
  const links = [...new Set(html.match(/https:\/\/[a-z.]*mercadolivre\.com\.br\/[A-Za-z0-9/_.-]*MLB[A-Za-z0-9-]{6,}[A-Za-z0-9/_.-]*/gi) || [])];
  let melhor = null;
  let melhorNota = 0;
  for (const link of links) {
    const partes = semAcento(link).split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !/^mlb/.test(w));
    if (partes.length < 3) continue;
    const casam = partes.filter((w) => palavras.has(w)).length;
    const nota = casam / partes.length;
    if (nota > melhorNota) {
      melhor = link;
      melhorNota = nota;
    }
  }
  return melhorNota >= 0.9 ? melhor.split("#")[0] : null;
}

// Etiqueta da nossa conta no link: e' ela que atribui a comissao.
function comEtiqueta(url, tag) {
  const q = "matt_word=" + encodeURIComponent(tag) + "&matt_tool=" + encodeURIComponent(String(process.env.ML_MATT_TOOL || "50958232"));
  const base = url.replace(/[?&](matt_word|matt_tool)=[^&]*/gi, "").replace(/[?&]+$/, "");
  return base + (base.includes("?") ? "&" : "?") + q;
}

app.get("/convert", requireSecret, async (req, res) => {
  const alvo = String(req.query.url || "").trim();
  const tag = String(req.query.tag || EXPECTED_TAG || "").trim();
  if (!/^https?:\/\//i.test(alvo)) return res.status(400).json({ error: "url invalida" });
  if (TAGS.length && !TAGS.includes(tag)) return res.status(400).json({ error: `tag nao permitida: ${tag}` });
  if (Date.now() < expiradaAte) return res.status(401).json({ error: "sessao expirada", kind: "sessao_expirada" });

  const emCache = cache.get(alvo);
  if (emCache && Date.now() - emCache.em < CACHE_MS) {
    return res.json({ shortlink: emCache.shortlink, via: "cache" });
  }
  // Curto circuito so quando a URL JA e um link curto oficial. Testar pelo
  // matt_tool dava falso positivo: o painel monta a URL do produto com a tag
  // antes de pedir a conversao, entao isso devolvia o link longo como se
  // fosse curto e o app caia no fallback sem converter nada.
  let alvoFinal = alvo;
  // Link curto so passa direto quando o perfil dono e' o nosso.
  if (/meli\.la|mercadolivre\.com\/sec/i.test(alvo)) {
    const dono = await donoDoLinkCurto(alvo);
    if (dono === "nosso") return res.json({ shortlink: alvo, via: "ja_era_minha" });
    if (dono === "terceiro") {
      const doOutro = await produtoDoLinkDeTerceiro(alvo);
      if (!doOutro) {
        return res.status(422).json({
          error: "link curto de outro afiliado e produto nao identificado",
          kind: "link_de_terceiro",
        });
      }
      // Nao repostamos o curto dele: devolvemos o produto com a NOSSA etiqueta.
      return res.json({ shortlink: comEtiqueta(doOutro, tag), via: "produto_do_terceiro_com_etiqueta" });
    }
  }

  const produto = await resolverAteProduto(alvoFinal);
  if (!produto) return res.status(400).json({ error: "nao consegui resolver a URL ate um produto do ML" });
  const chave = produto.replace(/[?#].*$/, "");
  const doCache = cache.get(chave);
  if (doCache && Date.now() - doCache.em < CACHE_MS) return res.json({ shortlink: doCache.shortlink, via: "cache" });

  try {
    const r = await criarLink(chave, tag);
    if (!r.ok) {
      if (r.kind === "sessao_expirada") expiradaAte = Date.now() + 2 * 60 * 1000;
      return res.status(r.kind === "sessao_expirada" ? 401 : 400).json({ error: r.detail || r.kind, kind: r.kind });
    }
    // Confere o destino antes de cachear: link de lista nao serve como oferta.
    const destino = await destinoDoCurto(r.shortlink).catch(() => "");
    if (/\/lists(\?|$)/i.test(destino)) {
      return res.status(422).json({
        error: "linkbuilder devolveu lista, nao produto",
        kind: "lista",
        destino: destino.slice(0, 120),
      });
    }
    cache.set(chave, { shortlink: r.shortlink, em: Date.now() });
    return res.json({ shortlink: r.shortlink, via: "api", produto: chave });
  } catch (e) {
    if (String(e.message) === "sessao_expirada") expiradaAte = Date.now() + 2 * 60 * 1000;
    return res.status(401).json({ error: "sessao expirada", kind: "sessao_expirada" });
  }
});

if (process.env.ML_NO_LISTEN !== "1") app.listen(PORT, "0.0.0.0", () => {
  console.log(`[ml-affiliate] ouvindo em 0.0.0.0:${PORT} | via=${VIA} | tags=${TAGS.join(",") || "(nenhuma)"}`);
});

if (process.env.ML_EXPORT_HELPERS === "1") module.exports = { donoDoLinkCurto, produtoDoLinkDeTerceiro, nossoSlug, comEtiqueta };

process.on("SIGTERM", async () => {
  await fecharContexto();
  process.exit(0);
});
