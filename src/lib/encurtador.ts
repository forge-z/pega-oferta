/**
 * Encurtador de reserva.
 *
 * A Shopee só devolve link curto oficial (s.shopee.com.br) quando a conta tem
 * acesso à Open API, que a Shopee libera manualmente. Sem isso, a oferta sai com
 * a URL crua da loja mais o utm_source -- dezenas de caracteres quebrando a
 * mensagem no grupo. Aqui a URL final passa por um encurtador público, que
 * redireciona preservando os parâmetros de rastreio.
 *
 * Desligue com PEGA_ENCURTADOR=0 se o encurtador começar a atrapalhar.
 */

export const LIMITE_ENcurtamento = 70;

export function encurtadorAtivo(): boolean {
  const v = (process.env.PEGA_ENCURTADOR || "").trim();
  return !/^(0|off|false|nao|não)$/i.test(v);
}

export async function encurtarUrl(url: string, limite = LIMITE_ENcurtamento): Promise<string> {
  if (!encurtadorAtivo()) return url;
  if (!/^https?:\/\//i.test(url.trim())) return url;
  if (url.length <= limite) return url;

  const alvo = encodeURIComponent(url.trim());
  const servicos = [
    `https://is.gd/create.php?format=simple&url=${alvo}`,
    `https://tinyurl.com/api-create.php?url=${alvo}`,
  ];

  for (const servico of servicos) {
    try {
      const controle = new AbortController();
      const timer = setTimeout(() => controle.abort(), 6000);
      const resposta = await fetch(servico, { signal: controle.signal });
      clearTimeout(timer);
      if (!resposta.ok) continue;
      const curto = (await resposta.text()).trim();
      if (/^https?:\/\/\S+$/i.test(curto) && curto.length < url.length) return curto;
    } catch {
      /* tenta o proximo servico */
    }
  }
  return url;
}
