import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-expect-error: o Node 24 resolve .ts direto; o tsc do Next nao aceita a extensao sem flag
import { idDoProduto, motivoPrecoSuspeito, precoInstavel } from "./produto.ts";

test("extrai o id do produto de URLs diferentes do mesmo item", () => {
  assert.equal(idDoProduto("https://www.amazon.com.br/dp/B0GT2CBBBR?tag=festaz08-20"), "amz:B0GT2CBBBR");
  assert.equal(idDoProduto("https://www.amazon.com.br/gp/product/B0GT2CBBBR?th=1&psc=1"), "amz:B0GT2CBBBR");
  assert.equal(idDoProduto("https://produto.mercadolivre.com.br/MLB-2643561298-beb-reborn-_JM"), "mlb:2643561298");
  assert.equal(idDoProduto("https://www.mercadolivre.com.br/p/MLB1234567"), "mlb:1234567");
  assert.equal(idDoProduto("https://shopee.com.br/product/943292360/41071101631"), "shp:943292360:41071101631");
});

test("url sem produto nao gera id", () => {
  assert.equal(idDoProduto("https://www.promobit.com.br/oferta/123"), null);
  assert.equal(idDoProduto(""), null);
});

test("preco irrisorio e desconto absurdo sao suspeitos", () => {
  assert.match(String(motivoPrecoSuspeito(7.86, -82)), /suspeito/);   // o caso real da fralda
  assert.match(String(motivoPrecoSuspeito(2.5, 0)), /preco suspeito/);
  assert.equal(motivoPrecoSuspeito(44.63, -10), null);
  assert.equal(motivoPrecoSuspeito(0, 0), null);
});

test("duas leituras muito diferentes do mesmo produto = instavel", () => {
  assert.equal(precoInstavel([7.86, 44.63]), true);
  assert.equal(precoInstavel([44.63, 42.9]), false);
  assert.equal(precoInstavel([44.63]), false);
});
