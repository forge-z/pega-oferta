import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Diagnostico do caminho Mercado Livre -> meli.la.
 * Protegido pelo proprio ML_AFFILIATE_SECRET: so responde a quem ja tem o segredo.
 * Nao devolve segredo nem cookie, apenas o resultado de cada etapa.
 */
export async function GET(req: Request) {
  const segredo = process.env.ML_AFFILIATE_SECRET || "";
  if (!segredo) return NextResponse.json({ erro: "ML_AFFILIATE_SECRET ausente no container" }, { status: 500 });
  if (req.headers.get("x-diag-secret") !== segredo) return NextResponse.json({ erro: "nao autorizado" }, { status: 401 });

  const base = (process.env.ML_AFFILIATE_URL || "").trim().replace(/\/+$/, "");
  const produto = "https://www.mercadolivre.com.br/livros-infantis-kit-30-volumes-contos-classicos-fabulas-historias-coletanea/p/MLB19696092";
  const etapa: Record<string, unknown> = {
    env_url_presente: Boolean(base),
    env_secret_presente: Boolean(segredo),
  };

  if (!base) return NextResponse.json({ ...etapa, conclusao: "ML_AFFILIATE_URL nao chegou ao container" });

  try {
    const t0 = Date.now();
    const health = await fetch(`${base}/health`, { signal: AbortSignal.timeout(10000) });
    etapa.health_status = health.status;
    etapa.health_ms = Date.now() - t0;
  } catch (e) {
    return NextResponse.json({ ...etapa, conclusao: "o container do app nao alcanca o servico", erro: String(e).slice(0, 160) });
  }

  try {
    const t0 = Date.now();
    const res = await fetch(`${base}/convert?url=${encodeURIComponent(produto)}`, {
      headers: { "x-webhook-secret": segredo },
      signal: AbortSignal.timeout(40000),
    });
    const corpo = await res.text();
    etapa.convert_status = res.status;
    etapa.convert_ms = Date.now() - t0;
    etapa.convert_resposta = corpo.slice(0, 300);
  } catch (e) {
    etapa.convert_erro = String(e).slice(0, 160);
  }
  return NextResponse.json(etapa);
}
