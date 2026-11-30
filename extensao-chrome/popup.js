const SERVIDOR_PADRAO = "https://ofertas.forgez.me";

let urlAtual = "";
let imagemAtual = "";

/**
 * Roda dentro da pagina da loja. Autocontida de proposito: o Chrome serializa
 * esta funcao e injeta na aba, entao ela nao enxerga nada do popup.
 *
 * Ordem de confianca: JSON-LD (dado estruturado que a loja publica) -> seletor
 * da loja -> meta tag -> primeiro preco plausivel no texto.
 */
function extrairNaPagina() {
  const out = { url: location.href, titulo: null, preco: null, fonte: null, imagem: "", candidatos: [] };

  let jsonld = null;
  const lds = Array.prototype.slice.call(document.querySelectorAll('script[type="application/ld+json"]'));
  for (let i = 0; i < lds.length; i++) {
    try {
      const d = JSON.parse(lds[i].textContent);
      const arr = Array.isArray(d) ? d : d["@graph"] || [d];
      for (let j = 0; j < arr.length; j++) {
        const it = arr[j];
        if (!it || !it["@type"]) continue;
        const types = Array.isArray(it["@type"]) ? it["@type"] : [it["@type"]];
        if (!types.some((x) => /Product/i.test(String(x)))) continue;
        const off = it.offers ? (Array.isArray(it.offers) ? it.offers[0] : it.offers) : null;
        jsonld = {
          name: it.name || null,
          price: off ? off.price || off.lowPrice || null : null,
          image: Array.isArray(it.image) ? it.image[0] : it.image || "",
        };
        break;
      }
    } catch (e) {}
    if (jsonld) break;
  }

  const meta = (sel) => {
    const el = document.querySelector(sel);
    return el ? el.getAttribute("content") || "" : "";
  };
  const txt = (sel) => {
    const el = document.querySelector(sel);
    return el ? (el.textContent || "").trim() : "";
  };

  const host = location.hostname;
  let selTitulo = "";
  let selPreco = "";
  if (/mercadolivre|mercadolibre/.test(host)) {
    selTitulo = txt("h1.ui-pdp-title") || txt("h1");
    const frac = txt(".ui-pdp-price__second-line .andes-money-amount__fraction");
    const cents = txt(".ui-pdp-price__second-line .andes-money-amount__cents");
    selPreco = frac ? frac + (cents ? "," + cents : "") : "";
  } else if (/amazon\./.test(host)) {
    selTitulo = txt("#productTitle");
    selPreco =
      txt("#corePrice_feature_div .a-offscreen") ||
      txt("#corePriceDisplay_desktop_feature_div .a-offscreen") ||
      txt("#priceblock_ourprice") ||
      txt("#price_inside_buybox");
    if (!selPreco) {
      const w = txt(".a-price-whole");
      const f = txt(".a-price-fraction");
      if (w) selPreco = w.replace(/[.,]$/, "") + (f ? "," + f : "");
    }
  } else if (/shopee/.test(host)) {
    selTitulo = txt("h1") || txt("[class*=product-name]");
    selPreco = txt("[class*=pqTWkA]") || txt("[class*=product-price]");
  } else if (/aliexpress/.test(host)) {
    selTitulo = txt("h1");
    selPreco = txt("[class*=product-price-value]") || txt("[class*=price--current]") || txt("[class*=es--wrap]") && txt("[class*=product-price-value]");
  } else {
    selTitulo = txt("h1");
  }

  const linhas = (document.body.innerText || "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const lixo = /mes|frete|cupom|economize|juros|parcel|assinatura|a partir de/i;
  for (let k = 0; k < Math.min(linhas.length, 400); k++) {
    const mm = linhas[k].match(/R\$\s*([\d.]{1,12},\d{2})/);
    if (!mm) continue;
    if (lixo.test(linhas[k])) continue;
    out.candidatos.push(mm[1]);
    if (out.candidatos.length >= 3) break;
  }

  const metaAmount =
    meta('meta[property="product:price:amount"]') ||
    meta('meta[property="og:price:amount"]') ||
    meta('meta[itemprop="price"]');

  out.titulo = (jsonld && jsonld.name) || selTitulo || meta('meta[property="og:title"]') || null;
  out.imagem =
    (jsonld && jsonld.image) ||
    meta('meta[property="og:image"]') ||
    (document.querySelector("#landingImage") || {}).src ||
    (document.querySelector("img.ui-pdp-image") || {}).src ||
    "";

  if (jsonld && jsonld.price) {
    out.preco = String(jsonld.price);
    out.fonte = "jsonld";
  } else if (selPreco) {
    out.preco = selPreco.replace(/[^\d.,]/g, "");
    out.fonte = "seletor";
  } else if (metaAmount) {
    out.preco = metaAmount;
    out.fonte = "meta";
  } else if (out.candidatos.length) {
    out.preco = out.candidatos[0];
    out.fonte = "texto";
  }
  return out;
}

function esperarAba(tabId, limiteMs = 30000) {
  return new Promise((resolve) => {
    const comeco = Date.now();
    const ouvinte = (id, info) => {
      if (id !== tabId) return;
      if (info.status === "complete") {
        chrome.tabs.onUpdated.removeListener(ouvinte);
        // lojas montam preco depois do load; da um respiro
        setTimeout(resolve, 1800);
      } else if (Date.now() - comeco > limiteMs) {
        chrome.tabs.onUpdated.removeListener(ouvinte);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(ouvinte);
    setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(ouvinte);
      resolve();
    }, limiteMs);
  });
}

async function extrairDaAba(tabId) {
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func: extrairNaPagina });
  return result;
}

function preencher(r) {
  if (!r) return;
  if (r.url) urlAtual = r.url;
  imagemAtual = r.imagem || "";
  document.getElementById("titulo").value = r.titulo || "";
  // Normaliza o preco: jsonld manda "35.22", a loja mostra "1.299,90"
  let v = String(r.preco || "").replace(/^R\$\s*/i, "").replace(/\s/g, "");
  if (v.includes(",")) v = v.replace(/\./g, "");
  else if (/^\d+\.\d{2}$/.test(v)) v = v.replace(".", ",");
  document.getElementById("preco").value = v;
  document.getElementById("tituloPreview").textContent = r.titulo || urlAtual;
  document.getElementById("precoPreview").textContent = r.preco ? `R$ ${r.preco}` : "Preco nao detectado";
  if (imagemAtual) document.getElementById("foto").src = imagemAtual;
  const nota = document.getElementById("origem");
  if (nota) nota.textContent = r.fonte ? `extraido de: ${r.fonte}` : "";
}

async function abrirEExtrair(url) {
  const permitido = await chrome.permissions.request({ origins: ["https://*/*"] });
  if (!permitido) throw new Error("Sem permissao para abrir paginas de loja.");
  const aba = await chrome.tabs.create({ url, active: false });
  await esperarAba(aba.id);
  try {
    return await extrairDaAba(aba.id);
  } finally {
    chrome.tabs.remove(aba.id).catch(() => {});
  }
}

async function iniciar() {
  const salvo = await chrome.storage.local.get(["servidor", "token"]);
  document.getElementById("servidor").value = salvo.servidor || SERVIDOR_PADRAO;
  if (salvo.token) document.getElementById("token").value = salvo.token;

  const [aba] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (aba && aba.id && /^https?:/i.test(aba.url || "")) {
    urlAtual = aba.url;
    try {
      preencher(await extrairDaAba(aba.id));
      return;
    } catch (e) {}
  }
  document.getElementById("tituloPreview").textContent = "Cole um link e clique em Abrir e extrair";
}

async function acaoAbrir() {
  const status = document.getElementById("status");
  const campo = document.getElementById("link").value.trim() || urlAtual;
  if (!/^https?:\/\//i.test(campo)) {
    status.className = "status err";
    status.textContent = "Cole um link completo (https://...).";
    return;
  }
  status.className = "status";
  status.textContent = "Abrindo a pagina e lendo nome e preco...";
  try {
    const r = await abrirEExtrair(campo);
    preencher(r);
    status.className = r && r.titulo ? "status ok" : "status err";
    status.textContent = r && r.titulo ? "Li a pagina. Confira e envie." : "Abriu, mas nao achei os dados.";
  } catch (e) {
    status.className = "status err";
    status.textContent = e.message || "Nao consegui ler a pagina.";
  }
}

async function pedirPermissaoServidor(servidor) {
  let origem;
  try {
    origem = new URL(servidor).origin;
  } catch {
    return false;
  }
  if (/^https:\/\/ofertas\.forgez\.me$/.test(origem)) return true;
  if (/^http:\/\/(localhost|127\.0\.0\.1):3000$/.test(origem)) return true;
  return chrome.permissions.request({ origins: [origem + "/*"] });
}

async function enviar(disparar) {
  const status = document.getElementById("status");
  const servidor = document.getElementById("servidor").value.trim().replace(/\/+$/, "");
  const token = document.getElementById("token").value.trim();
  const permitido = await pedirPermissaoServidor(servidor);
  await chrome.storage.local.set({ servidor, token });
  if (!permitido) {
    status.className = "status err";
    status.textContent = "Sem permissao para acessar esse servidor.";
    return;
  }
  if (!token) {
    status.className = "status err";
    status.textContent = "Cole o token de API do painel (Conexoes > Gerar token).";
    return;
  }
  const titulo = document.getElementById("titulo").value.trim();
  const preco = document.getElementById("preco").value.trim();
  const cupom = document.getElementById("cupom").value.trim().toUpperCase();
  const link = document.getElementById("link").value.trim() || urlAtual;
  if (!link) {
    status.className = "status err";
    status.textContent = "Sem link: cole o endereco do produto.";
    return;
  }
  const partes = [];
  if (titulo) partes.push(titulo);
  if (preco) partes.push(`Por R$ ${preco}`);
  if (cupom) partes.push(`Cupom: ${cupom}`);
  partes.push(link);
  status.className = "status";
  status.textContent = "Enviando pro pega-oferta...";
  try {
    const res = await fetch(`${servidor}/api/v1/ofertas`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ texto: partes.join("\n"), disparar, imagem_url: imagemAtual, origem_label: "Extensao" }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 409) {
      status.className = "status err";
      status.textContent = "Essa oferta ja esta no catalogo (duplicada).";
      return;
    }
    if (!res.ok) {
      status.className = "status err";
      status.textContent = data.erro || `Erro HTTP ${res.status}`;
      return;
    }
    status.className = "status ok";
    status.textContent = disparar ? "Salvo e disparado com sua tag." : "Salvo no catalogo com sua tag.";
  } catch (e) {
    status.className = "status err";
    status.textContent = "Nao alcancou o servidor. Ele esta no ar?"
  }
}

document.getElementById("btnAbrir").addEventListener("click", acaoAbrir);
document.getElementById("btnSalvar").addEventListener("click", () => enviar(false));
document.getElementById("btnDisparar").addEventListener("click", () => enviar(true));
iniciar();
