import { NextResponse } from "next/server";
import { converterLinkAfiliado, detectarLoja } from "@/lib/afiliado";
import { finalizarLinkAfiliado } from "@/lib/shopee-api";
import { getDbV4 } from "@/lib/db-v4";
import { conferirSegredoDiag } from "@/lib/segredo-interno";

export const dynamic = "force-dynamic";

/** Produto fixo de teste. Nao aceita URL do cliente (evita usar o diag como proxy/SSRF). */
const PRODUTO_TESTE =
  "https://www.mercadolivre.com.br/eu-duvido-voce-terminar-este-livro-mafra-giuliana-editora-planeta-capa-mole/p/MLB74135784";

/**
 * Diagnostico do caminho Mercado Livre -> meli.la.
 * Roda o MESMO codigo que uma oferta real atravessa, nao um fetch solto.
 * Exige login + x-diag-secret (DIAG_SECRET); nunca devolve segredo.
 */
export async function GET(req: Request) {
  const auth = conferirSegredoDiag(req.headers);
  if (!auth.ok) return NextResponse.json({ erro: auth.erro }, { status: auth.status });

  const base = (process.env.ML_AFFILIATE_URL || "").trim().replace(/\/+$/, "");
  const etapa: Record<string, unknown> = {
    env_url: base || "(vazia)",
    env_secret_presente: Boolean(process.env.ML_AFFILIATE_SECRET),
  };

  const db = getDbV4();
  const marca = db.prepare("SELECT * FROM marcas ORDER BY criado_em ASC LIMIT 1").get() as Record<string, unknown> | undefined;
  if (!marca) return NextResponse.json({ ...etapa, conclusao: "sem marca cadastrada" });
  etapa.marca_ml_tag = String(marca.mercadolivre_tag || "");

  const produto = PRODUTO_TESTE;

  etapa.loja_detectada = detectarLoja(produto);
  const conv = converterLinkAfiliado(produto, marca as never);
  etapa.apos_converter = { loja: conv.loja, convertido: conv.convertido, url: conv.urlAfiliado.slice(0, 160) };

  const t0 = Date.now();
  try {
    const fim = await finalizarLinkAfiliado(conv, produto, marca as never);
    etapa.finalizar_ms = Date.now() - t0;
    etapa.final = {
      url: fim.urlAfiliado.slice(0, 160),
      virou_meli_la: /meli\.la/i.test(fim.urlAfiliado),
      convertido: fim.convertido,
      link_proprio: fim.linkProprio,
    };
    etapa.conclusao = /meli\.la/i.test(fim.urlAfiliado) ? "OK: caminho real converte" : "FALHOU: voltou link limpo";
  } catch (e) {
    etapa.finalizar_erro = String(e).slice(0, 200);
    etapa.conclusao = "excecao no caminho real";
  }
  return NextResponse.json(etapa);
}
