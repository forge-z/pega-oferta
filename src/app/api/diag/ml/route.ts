import { NextResponse } from "next/server";
import { converterLinkAfiliado, detectarLoja } from "@/lib/afiliado";
import { finalizarLinkAfiliado } from "@/lib/shopee-api";
import { getDbV4 } from "@/lib/db-v4";

export const dynamic = "force-dynamic";

/**
 * Diagnostico do caminho Mercado Livre -> meli.la.
 * Roda o MESMO codigo que uma oferta real atravessa, nao um fetch solto.
 * Protegido pelo proprio ML_AFFILIATE_SECRET; nunca devolve segredo.
 */
export async function GET(req: Request) {
  const segredo = process.env.ML_AFFILIATE_SECRET || "";
  if (!segredo) return NextResponse.json({ erro: "ML_AFFILIATE_SECRET ausente no container" }, { status: 500 });
  if (req.headers.get("x-diag-secret") !== segredo) return NextResponse.json({ erro: "nao autorizado" }, { status: 401 });

  const base = (process.env.ML_AFFILIATE_URL || "").trim().replace(/\/+$/, "");
  const etapa: Record<string, unknown> = { env_url: base || "(vazia)", env_secret_presente: Boolean(segredo) };

  const db = getDbV4();
  const marca = db.prepare("SELECT * FROM marcas ORDER BY criado_em ASC LIMIT 1").get() as Record<string, unknown> | undefined;
  if (!marca) return NextResponse.json({ ...etapa, conclusao: "sem marca cadastrada" });
  etapa.marca_ml_tag = String(marca.mercadolivre_tag || "");

  const produto = String(req.headers.get("x-produto") || "") ||
    "https://www.mercadolivre.com.br/eu-duvido-voce-terminar-este-livro-mafra-giuliana-editora-planeta-capa-mole/p/MLB74135784";

  etapa.loja_detectada = detectarLoja(produto);
  const conv = converterLinkAfiliado(produto, marca as never);
  etapa.apos_converter = { loja: conv.loja, convertido: conv.convertido, url: conv.urlAfiliado.slice(0, 160) };

  const t0 = Date.now();
  try {
    const fim = await finalizarLinkAfiliado(conv, produto);
    etapa.finalizar_ms = Date.now() - t0;
    etapa.final = { url: fim.urlAfiliado.slice(0, 160), virou_meli_la: /meli\.la/i.test(fim.urlAfiliado), convertido: fim.convertido };
    etapa.conclusao = /meli\.la/i.test(fim.urlAfiliado) ? "OK: caminho real converte" : "FALHOU: voltou link limpo";
  } catch (e) {
    etapa.finalizar_erro = String(e).slice(0, 200);
    etapa.conclusao = "excecao no caminho real";
  }
  return NextResponse.json(etapa);
}
