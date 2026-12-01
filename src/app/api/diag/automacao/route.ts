import { NextResponse } from "next/server";
import { conferirSegredoDiag } from "@/lib/segredo-interno";
import { executarCicloAutomacao } from "@/lib/automacao";
import { getConfigAutomacao, getDbV4, type AutomacaoLog } from "@/lib/db-v4";

export const dynamic = "force-dynamic";

/**
 * Roda um ciclo da automacao sem depender do login do painel.
 * GET  -> configuracao e os ultimos logs (o que o worker anda fazendo)
 * POST -> executa um ciclo agora (mesmo caminho do worker, forcar=true)
 */
export async function GET(req: Request) {
  const auth = conferirSegredoDiag(req.headers);
  if (!auth.ok) return NextResponse.json({ erro: auth.erro }, { status: auth.status });
  const db = getDbV4();
  const logs = db
    .prepare("SELECT * FROM automacao_log ORDER BY criado_em DESC LIMIT 12")
    .all() as unknown as AutomacaoLog[];
  return NextResponse.json({ config: getConfigAutomacao(), logs: logs.map((l) => ({ ...l })) });
}

export async function POST(req: Request) {
  const auth = conferirSegredoDiag(req.headers);
  if (!auth.ok) return NextResponse.json({ erro: auth.erro }, { status: auth.status });
  const resultado = await executarCicloAutomacao(true);
  return NextResponse.json({ ok: true, ...resultado });
}
