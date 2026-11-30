import {
  converterLinkAfiliado,
  desencurtarUrl,
  extrairHashDedup,
  formatarMoeda,
  chegouNaLoja,
  NOMES_LOJAS,
  type LojaDetectada,
} from "./afiliado";
import type { Marca } from "./db";
import { extrairMetadadosUrl } from "./scraper-og";
import { finalizarLinkAfiliado } from "./shopee-api";
import { metadadosMercadoLivre } from "./ml-meta";

export interface OfertaParseada {
  titulo: string;
  loja: LojaDetectada;
  preco: number;
  preco_antigo: number | null;
  desconto_pct: number | null;
  cupom: string;
  url_original: string;
  url_afiliado: string;
  /** 1 = curto do ML saiu do /convert com a etiqueta da marca (ofertas.link_proprio). */
  link_proprio: number;
  imagem_url: string;
  convertido: boolean;
  hash_dedup: string;
  preview_mensagem: string;
}

function parseNumeroBR(str: string): number {
  const limpo = str.replace(/\./g, "").replace(",", ".").replace(/[^\d.]/g, "");
  const n = Number(limpo);
  return Number.isFinite(n) ? n : 0;
}

export function extrairPrecos(texto: string): {
  preco: number;
  precoAntigo: number | null;
  descontoPct: number | null;
} {
  const regex = /R\$\s*(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?|\d+(?:,\d{1,2})?)/gi;
  const encontrados: number[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(texto)) !== null) {
    const val = parseNumeroBR(match[1]);
    if (val > 0) encontrados.push(val);
  }

  if (encontrados.length === 0) {
    return { preco: 0, precoAntigo: null, descontoPct: null };
  }

  if (encontrados.length === 1) {
    return { preco: encontrados[0], precoAntigo: null, descontoPct: null };
  }

  // Se houver "de R$ X por R$ Y", o maior normalmente e o antigo e o menor o atual
  const sorted = [...encontrados].sort((a, b) => a - b);
  const preco = sorted[0];
  const precoAntigo = sorted[sorted.length - 1];
  const descontoPct =
    precoAntigo > preco
      ? Math.round(((precoAntigo - preco) / precoAntigo) * 100)
      : null;

  return {
    preco,
    precoAntigo: precoAntigo > preco ? precoAntigo : null,
    descontoPct,
  };
}

export function extrairCupom(texto: string): string {
  const padroes = [
    /\b(?:cupom|código|codigo|use\s+o\s+cupom|aplicar)\s*[:\-]?\s*[`"']?([A-Z0-9]{4,20})[`"']?/i,
    /🏷️?\s*([A-Z0-9]{5,18})\b/,
  ];
  for (const r of padroes) {
    const m = texto.match(r);
    if (m && m[1] && !/^(DE|POR|PARA|COM|LINK|LOJA|OFERTA|GRATIS)$/i.test(m[1])) {
      return m[1].toUpperCase();
    }
  }
  return "";
}

/** Links que nunca sao da oferta: convite de grupo, rede social, etc. */
const HOST_NAO_E_OFERTA =
  /(^|\.)(chat\.whatsapp\.com|wa\.me|whatsapp\.com|t\.me|telegram\.me|instagram\.com|facebook\.com|fb\.me|youtube\.com|youtu\.be|tiktok\.com|twitter\.com|x\.com|linktr\.ee|discord\.gg)$/i;

function limparFimDoLink(u: string): string {
  return u.replace(/[.,;:!?*_~'"”’)\]]+$/, "");
}

/** Todos os links da mensagem, na ordem, sem convite de grupo/rede social. Aceita link sem "https://". */
export function extrairUrls(texto: string): string[] {
  const achados: Array<{ pos: number; url: string }> = [];
  for (const m of texto.matchAll(/https?:\/\/[^\s<>()]+/gi)) {
    achados.push({ pos: m.index ?? 0, url: limparFimDoLink(m[0]) });
  }
  // Grupo de WhatsApp costuma mandar o link sem "https://" (ex.: amzn.to/xyz, link.amazon/abc, meli.la/abc)
  const semEsquema =
    /(?:^|[\s(*_~])((?:[a-z0-9-]+\.)*(?:amzn\.[a-z]{2,3}|a\.co|[a-z0-9-]+\.amazon|amazon\.com(?:\.br)?|meli\.la|mercadoli[vb]re\.com(?:\.br)?|shopee\.com\.br|shope\.ee|shp\.ee|aliexpress\.com|bit\.ly|tinyurl\.com|cutt\.ly|tidd\.ly)\/[^\s<>()]+)/gi;
  for (const m of texto.matchAll(semEsquema)) {
    if (/https?:\/\/$/i.test(texto.slice(0, (m.index ?? 0) + m[0].indexOf(m[1])))) continue;
    achados.push({ pos: m.index ?? 0, url: `https://${limparFimDoLink(m[1])}` });
  }
  const vistos = new Set<string>();
  return achados
    .sort((a, b) => a.pos - b.pos)
    .map((a) => a.url)
    .filter((u) => {
      let host = "";
      try {
        host = new URL(u).hostname;
      } catch {
        return false;
      }
      if (HOST_NAO_E_OFERTA.test(host) || vistos.has(u)) return false;
      vistos.add(u);
      return true;
    });
}

export function extrairUrl(texto: string): string {
  return extrairUrls(texto)[0] || "";
}

/** Abre os links da mensagem (ate 4) e fica com o primeiro que chega numa loja oficial. */
export async function urlDaLojaNaMensagem(texto: string): Promise<{ encontrada: string; expandida: string }> {
  const urls = extrairUrls(texto).slice(0, 4);
  let primeiro = { encontrada: urls[0] || "", expandida: "" };
  for (const u of urls) {
    const exp = await desencurtarUrl(u);
    if (!primeiro.expandida) primeiro = { encontrada: u, expandida: exp };
    if (chegouNaLoja(exp)) return { encontrada: u, expandida: exp };
  }
  return primeiro;
}

export function limparTituloOferta(raw: string): string {
  return (raw || "")
    .replace(/[\uFE0F\u200D]/g, "")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
    .replace(/[*_~`]/g, "")
    .replace(/^[\s•\-–—|\]>]+|[\s•\-–—|\[]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function limparUrlPlaceholder(urlStr: string): string {
  if (!urlStr) return "";
  try {
    const u = new URL(urlStr);
    const placeholders = new Set([
      "suatag-20",
      "sua_tag_ml",
      "an_seu_id_shopee",
      "seu_id_shopee",
      "seu_id_aliexpress",
      "seu_id_awin",
      "pegaoferta-20",
    ]);
    for (const [k, v] of Array.from(u.searchParams.entries())) {
      if (placeholders.has(v.toLowerCase())) {
        u.searchParams.delete(k);
      }
    }
    return u.toString();
  } catch {
    return urlStr;
  }
}

export function extrairTitulo(texto: string): string {
  const linhas = texto
    .split(/\r?\n/)
    .map((l) => limparTituloOferta(l.replace(/https?:\/\/\S+/gi, "")))
    .filter((l) => l.length >= 6);

  const candidata =
    linhas.find(
      (l) =>
        !/^(de\s+r\$|por\s+r\$|r\$|cupom|use\s+o\s+cupom|compre\s+aqui|link|loja)/i.test(
          l
        )
    ) ||
    linhas[0] ||
    "Oferta sem titulo";

  // Remove trechos de preco colados no fim da linha
  const limpa = candidata
    .replace(/\s*(?:de\s+)?R\$\s*[\d.,]+.*$/i, "")
    .replace(/\s*cupom\s*:?.*$/i, "")
    .trim();

  const finalStr = limpa.length >= 4 ? limpa : candidata;
  // Se estiver tudo em caixa alta, normaliza capitalizacao
  if (finalStr === finalStr.toUpperCase() && finalStr.length > 10) {
    return finalStr.charAt(0).toUpperCase() + finalStr.slice(1).toLowerCase();
  }
  return finalStr.slice(0, 140);
}

export function formatarMensagemOferta(
  oferta: {
    titulo: string;
    loja: string;
    preco: number;
    preco_antigo: number | null;
    desconto_pct: number | null;
    cupom: string;
    url_afiliado: string;
    imagem_url: string;
  },
  template: string,
  extras?: { marca?: string; vitrine?: string }
): string {
  const nomeLoja =
    NOMES_LOJAS[(oferta.loja as LojaDetectada) || "outra"] || oferta.loja;

  const temAntigo = Boolean(
    oferta.preco > 0 && oferta.preco_antigo && oferta.preco_antigo > oferta.preco
  );
  const economiaVal = temAntigo && oferta.preco_antigo ? oferta.preco_antigo - oferta.preco : 0;
  const economiaFmt = economiaVal > 0 ? formatarMoeda(economiaVal) : "";
  const parcelasFmt =
    oferta.preco >= 100 ? `10x de ${formatarMoeda(oferta.preco / 10)} sem juros` : "";

  let blocoPreco = "";
  if (temAntigo && oferta.preco_antigo) {
    const desc = oferta.desconto_pct ? ` (-${oferta.desconto_pct}%)` : "";
    blocoPreco = `De ~${formatarMoeda(oferta.preco_antigo)}~ por *${formatarMoeda(
      oferta.preco
    )}*${desc}`;
  } else if (oferta.preco > 0) {
    blocoPreco = `Por *${formatarMoeda(oferta.preco)}*`;
  }

  const blocoCupom = oferta.cupom ? `🏷️ Cupom: \`${oferta.cupom}\`` : "";
  const tituloLimpo = limparTituloOferta(oferta.titulo) || oferta.titulo;
  const linkLimpo = limparUrlPlaceholder(oferta.url_afiliado);

  const mapa: Record<string, string> = {
    "{{titulo}}": tituloLimpo,
    "{{preco}}": oferta.preco > 0 ? formatarMoeda(oferta.preco) : "",
    "{{preco_antigo}}": temAntigo && oferta.preco_antigo ? formatarMoeda(oferta.preco_antigo) : "",
    "{{desconto}}": oferta.desconto_pct ? `${oferta.desconto_pct}%` : "",
    "{{economia}}": economiaFmt,
    "{{parcelas}}": parcelasFmt,
    "{{cupom}}": oferta.cupom || "",
    "{{loja}}": nomeLoja,
    "{{link}}": linkLimpo,
    "{{bloco_preco}}": blocoPreco,
    "{{bloco_cupom}}": blocoCupom,
    "{{marca}}": extras?.marca || "",
    "{{vitrine}}": extras?.vitrine || "",
  };

  // Processa linha por linha: se uma linha continha variaveis opcionais que ficaram vazias, remove a linha inteira para nao deixar lixo visual
  const linhas = template.split(/\r?\n/);
  const saida: string[] = [];
  for (const linha of linhas) {
    const varsNaLinha = linha.match(/\{\{[a-z_]+\}\}/g) || [];
    let substituida = linha;
    for (const [k, v] of Object.entries(mapa)) {
      substituida = substituida.replaceAll(k, v);
    }
    if (varsNaLinha.length > 0) {
      const algumaPreenchida = varsNaLinha.some((v) => Boolean(mapa[v]));
      if (!algumaPreenchida) continue;
    }
    saida.push(substituida.replace(/[ \t]+$/g, ""));
  }

  return saida.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Titulos que nao dizem nada: nome da loja ou ausencia de titulo. */
function tituloGenerico(t: string): boolean {
  const limpo = (t || "").trim().toLowerCase();
  if (!limpo || limpo === "oferta sem titulo") return true;
  return /^(mercado\s*li[vb]re|mercado\s*libre|amazon|shopee|aliexpress|produto)$/.test(limpo);
}

/**
 * Titulo tirado da propria URL. O Mercado Livre serve uma pagina sem metadados
 * para quem nao e navegador, mas o endereco do produto carrega o nome:
 * /sylvanian-families-conjunto-sala-de-estar.../p/MLB19731737
 */
export function tituloDoSlug(url: string): string {
  try {
    const u = new URL(url);
    const pedacos = u.pathname
      .split("/")
      .filter((p) => /[a-z]{3,}/i.test(p) && !/^(dp|p|produto|social|itens?|MLB-?\d+|[a-z]\d[a-z0-9]{8,})$/i.test(p));
    const maior = pedacos.sort((a, b) => b.length - a.length)[0] || "";
    const limpo = maior
      .replace(/[-_]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (limpo.length < 8) return "";
    const palavras = limpo
    .split(" ")
    .filter((w) => !/\d{3,}/.test(w) && !/^[a-z]{1,3}\d/i.test(w) && w.length > 1);
  if (palavras.join(" ").length < 8) return "";
  return palavras
      .map((w, i) =>
        i > 0 && /^(de|da|do|das|dos|e|com|para|em|a|o)$/i.test(w)
          ? w.toLowerCase()
          : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()
      )
      .join(" ");
  } catch {
    return "";
  }
}

export async function parsearTextoOferta(
  textoBruto: string,
  marca: Marca
): Promise<OfertaParseada> {
  const { encontrada: urlEncontrada, expandida: urlExpandida } = await urlDaLojaNaMensagem(textoBruto);
  const meta = urlExpandida
    ? await extrairMetadadosUrl(urlExpandida)
    : { imagemUrl: "", tituloPagina: "", precoAtual: 0, precoAntigo: 0 };
  let { preco, precoAntigo, descontoPct } = extrairPrecos(textoBruto);
  // Link pelado nao traz preco no texto; as vezes a pagina entrega o metadado.
  if (!(preco > 0) && meta.precoAtual > 0) {
    preco = meta.precoAtual;
    if (meta.precoAntigo > preco) {
      precoAntigo = meta.precoAntigo;
      descontoPct = Math.round((1 - preco / meta.precoAntigo) * 100);
    }
  }
  const cupom = extrairCupom(textoBruto);
  const tituloExtraido = extrairTitulo(textoBruto);
  let titulo = (() => {
    if (!tituloGenerico(tituloExtraido)) return tituloExtraido;
    if (meta.tituloPagina && !tituloGenerico(meta.tituloPagina)) return meta.tituloPagina.slice(0, 140);
    const doSlug = tituloDoSlug(urlExpandida || urlEncontrada || "");
    if (doSlug) return doSlug.slice(0, 140);
    return tituloExtraido;
  })();

  const conv = urlExpandida
    ? await finalizarLinkAfiliado(converterLinkAfiliado(urlExpandida, marca), urlExpandida, marca)
    : { urlAfiliado: "", loja: "outra" as LojaDetectada, convertido: false, linkProprio: false };

  // Mercado Livre: quando chegou so o link, a pagina do produto da captcha mas o
  // meli.la abre a vitrine do afiliado, e de la o servico le titulo, preco e imagem.
  let imagemUrl = meta.imagemUrl;
  if (
    conv.loja === "mercadolivre" &&
    /meli\.la/i.test(conv.urlAfiliado) &&
    (tituloGenerico(titulo) || !(preco > 0))
  ) {
    const dados = await metadadosMercadoLivre(conv.urlAfiliado);
    if (dados.titulo && tituloGenerico(titulo)) titulo = dados.titulo.slice(0, 140);
    if (!(preco > 0) && dados.preco > 0) preco = dados.preco;
    if (!imagemUrl && dados.imagem) imagemUrl = dados.imagem;
  }

  const hashDedup = extrairHashDedup(urlExpandida || titulo, titulo);

  const preview = formatarMensagemOferta(
    {
      titulo,
      loja: conv.loja,
      preco,
      preco_antigo: precoAntigo,
      desconto_pct: descontoPct,
      cupom,
      url_afiliado: conv.urlAfiliado || urlEncontrada,
    imagem_url: imagemUrl,
    },
    marca.template_mensagem
  );

  return {
    titulo,
    loja: conv.loja,
    preco,
    preco_antigo: precoAntigo,
    desconto_pct: descontoPct,
    cupom,
    url_original: urlExpandida || urlEncontrada,
    url_afiliado: conv.urlAfiliado || urlEncontrada,
    link_proprio: conv.urlAfiliado && conv.linkProprio ? 1 : 0,
    imagem_url: meta.imagemUrl,
    convertido: conv.convertido,
    hash_dedup: hashDedup,
    preview_mensagem: preview,
  };
}
