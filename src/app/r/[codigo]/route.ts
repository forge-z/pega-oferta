import { NextResponse } from "next/server";
import { abrirLinkCurto } from "@/lib/link-curto";

export const dynamic = "force-dynamic";

/** Link curto proprio: 302 direto para a loja, contando o clique. */
export async function GET(request: Request, ctx: { params: Promise<{ codigo: string }> }) {
  const { codigo } = await ctx.params;
  const destino = abrirLinkCurto(codigo);
  if (!destino) {
    const inicio = (process.env.NEXT_PUBLIC_APP_URL || "").trim();
    if (inicio) return NextResponse.redirect(inicio, 302);
    return new NextResponse("link nao encontrado", { status: 404 });
  }
  if (new URL(request.url).searchParams.get("d") === "1") return NextResponse.json({ destino });
  return NextResponse.redirect(destino, 302);
}
