// Rode com: npx vitest run src/lib/preco-portao.test.ts
import { describe, it, expect } from "vitest";
import { motivoDescarte } from "./grupos";

const grupo = (extra: Record<string, unknown> = {}) =>
  ({ jid: "g@g.us", nome: "Contos e historias", nichos: [], lojas: [], desconto_min: 0, preco_min: 0, preco_max: 0, ativo: 1, ...extra }) as never;

const oferta = (extra: Record<string, unknown> = {}) =>
  ({
    id: "ofr_teste",
    preco: 0,
    desconto_pct: null,
    cupom: "",
    url_afiliado: "https://www.amazon.com.br/dp/B0GT2CBBBR?tag=festaz08-20",
    url_original: "https://www.amazon.com.br/dp/B0GT2CBBBR",
    nichos: "livros",
    titulo: "O Pequeno Principe - Edicao de luxo",
    ...extra,
  }) as never;

describe("portao de preco", () => {
  it("oferta coletada sem preco nao sai, mesmo em grupo sem faixa", () => {
    expect(motivoDescarte(grupo(), oferta())).toBe("Sem preço");
  });

  it("link colado a mao (cupom) sem preco continua passando", () => {
    expect(motivoDescarte(grupo({ nichos: ["livros"] }), oferta({ cupom: "CUPOM10" }))).toBeNull();
  });

  it("oferta com preco passa", () => {
    expect(motivoDescarte(grupo({ nichos: ["livros"] }), oferta({ preco: 13.57 }))).toBeNull();
  });
});
