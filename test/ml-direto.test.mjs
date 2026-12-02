import { expect, test, vi } from "vitest";
import { finalizarLinkAfiliado } from "../src/lib/shopee-api";
test("ML direto nao consulta o conversor", async () => {
  vi.stubEnv("ML_AFFILIATE_URL", "https://converter.invalid");
  const fetcher = vi.fn(async () => new Response(JSON.stringify({shortlink:"https://meli.la/abc"})));
  vi.stubGlobal("fetch", fetcher);
  try {
    const url = "https://www.mercadolivre.com.br/p/MLB123?matt_word=festaz&matt_tool=50958232";
    const result = await finalizarLinkAfiliado({urlAfiliado:url,loja:"mercadolivre",convertido:true},url,{mercadolivre_tag:"festaz:50958232"});
    expect(result.urlAfiliado).toBe(url);
    expect(fetcher).not.toHaveBeenCalled();
  } finally { vi.unstubAllEnvs(); vi.unstubAllGlobals(); }
});
