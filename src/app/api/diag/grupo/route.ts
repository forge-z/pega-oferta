import { NextResponse } from "next/server";
import { atualizarGrupo, listarGrupos } from "@/lib/grupos";
import { conferirSegredoDiag } from "@/lib/segredo-interno";

export const dynamic = "force-dynamic";

/** Estado do(s) grupo(s). Exige o segredo de diagnostico. */
export async function GET(req: Request) {
  const auth = conferirSegredoDiag(req.headers);
  if (!auth.ok) return NextResponse.json({ erro: auth.erro }, { status: auth.status });
  const jid = new URL(req.url).searchParams.get("jid") || "";
  const grupos = listarGrupos();
  return NextResponse.json({
    ok: true,
    grupos: grupos
      .filter((g) => !jid || String(g.jid) === jid)
      .map((g) => ({ jid: g.jid, nome: g.nome, ativo: g.ativo, nichos: (g as { nichos?: unknown }).nichos })),
  });
}

/** Liga/desliga um grupo sem depender do login do painel. */
export async function POST(req: Request) {
  const auth = conferirSegredoDiag(req.headers);
  if (!auth.ok) return NextResponse.json({ erro: auth.erro }, { status: auth.status });
  const body = (await req.json().catch(() => null)) as { jid?: string; ativo?: boolean } | null;
  if (!body?.jid || typeof body.ativo !== "boolean") {
    return NextResponse.json({ erro: "informe jid e ativo" }, { status: 400 });
  }
  const grupo = atualizarGrupo(String(body.jid), { ativo: body.ativo });
  if (!grupo) return NextResponse.json({ ok: false, erro: "grupo nao encontrado" }, { status: 404 });
  return NextResponse.json({ ok: true, jid: body.jid, ativo: body.ativo });
}
