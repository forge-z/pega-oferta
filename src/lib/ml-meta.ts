/**
 * Titulo, preco e imagem de produto do Mercado Livre.
 *
 * A pagina do produto responde captcha para requisicao de servidor. O link curto
 * meli.la, porem, abre a vitrine do afiliado (mercadolivre.com.br/social/...), e
 * essa pagina o Chromium logado do servico le sem bloqueio -- o og:title vem com
 * "<produto> - R$ <preco>". E daqui que sai o dado quando a oferta chega so com
 * o link (caso tipico do modo rataria e da extensao).
 */

export interface MetaMercadoLivre {
  titulo: string;
  preco: number;
  imagem: string;
}

function numeroDoPreco(bruto: string): number {
  // "1.234,56" -> 1234.56 ; "135" -> 135
  const t = String(bruto || "").trim();
  if (!t) return 0;
  const limpo = /,\d{1,2}$/.test(t) ? t.replace(/\./g, "").replace(",", ".") : t.replace(/\./g, "");
  const n = Number(limpo);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export async function metadadosMercadoLivre(urlCurto: string): Promise<MetaMercadoLivre> {
  const vazio: MetaMercadoLivre = { titulo: "", preco: 0, imagem: "" };
  const base = (process.env.ML_AFFILIATE_URL || "").trim().replace(/\/+$/, "");
  if (!base || !urlCurto) return vazio;
  try {
    const controle = new AbortController();
    const timer = setTimeout(() => controle.abort(), 40000);
    const res = await fetch(`${base}/meta?url=${encodeURIComponent(urlCurto)}`, {
      headers: { "x-webhook-secret": process.env.ML_AFFILIATE_SECRET || "" },
      signal: controle.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return vazio;
    const dados = (await res.json()) as { titulo?: string; preco?: string; imagem?: string; url?: string };
    const titulo = String(dados.titulo || "").trim();
    if (/verifica[çc][aã]o de seguran[çc]a/i.test(titulo)) return vazio; // captcha
    return { titulo, preco: numeroDoPreco(String(dados.preco || "")), imagem: String(dados.imagem || "") };
  } catch {
    return vazio;
  }
}
