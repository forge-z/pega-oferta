/**
 * Identidade do PRODUTO, nao da URL. A mesma fralda chega com URLs diferentes
 * (parametros de rastreio, variacao de slug) e a dedupe por URL deixava passar
 * duas ofertas do mesmo item -- foi o que duplicou a Fralda Turma da Monica no
 * grupo em 01/12.
 */
export function idDoProduto(url: string): string | null {
  const u = String(url || "");
  // Amazon: /dp/ASIN, /gp/product/ASIN, ou ?asin=
  const asin = u.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})(?:[/?#]|$)/i) || u.match(/[?&]asin=([A-Z0-9]{10})/i);
  if (asin) return `amz:${asin[1].toUpperCase()}`;
  // Mercado Livre: MLB-1234567, /p/MLB123, ou MLB123 no slug
  const mlb = u.match(/MLB-?(\d{6,})/i);
  if (mlb) return `mlb:${mlb[1]}`;
  // Shopee: /product/<shop>/<item>
  const sh = u.match(/\/product\/(\d+)\/(\d+)/);
  if (sh) return `shp:${sh[1]}:${sh[2]}`;
  // AliExpress: /item/<id>.html
  const ali = u.match(/\/item\/(\d{6,})\.html/);
  if (ali) return `ali:${ali[1]}`;
  return null;
}

/**
 * Motivo para nao postar quando o preco nao faz sentido.
 *
 * O caso real: fralda pack de 50 anunciada a R$ 7,86 com -82%. Preco baixo
 * assim nao e promocao, e leitura errada da coleta (preco por unidade, preco
 * de variacao, campo trocado). Desconto acima de 80% tem a mesma cara.
 */
export function motivoPrecoSuspeito(preco: number, descontoPct = 0): string | null {
  if (Number.isFinite(preco) && preco > 0 && preco < 3) return `preco suspeito: R$ ${preco.toFixed(2)}`;
  const desc = Math.abs(Number(descontoPct) || 0);
  if (desc >= 80) return `desconto suspeito: ${desc}%`;
  return null;
}

/**
 * Duas leituras de preco do MESMO produto na mesma janela com diferenca grande
 * significa coleta errada -- nao da para saber qual esta certa, entao nao vai
 * nenhuma.
 */
export function precoInstavel(leituras: number[]): boolean {
  const validos = leituras.filter((p) => Number.isFinite(p) && p > 0);
  if (validos.length < 2) return false;
  const min = Math.min(...validos);
  const max = Math.max(...validos);
  return max > 0 && min / max < 0.5;
}
