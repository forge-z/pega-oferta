import { NextResponse } from "next/server";
import { conferirSegredoDiag } from "@/lib/segredo-interno";
import { executarCicloAutomacao } from "@/lib/automacao";
import { getConfigAutomacao, getDbV4, type AutomacaoLog } from "@/lib/db-v4";
import { listarGrupos, resumoDosGrupos, rodadaDeEnvios } from "@/lib/grupos";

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
  // Por que a fila nao anda: modo/ativo/ritmo de cada grupo e o que a rodada faria agora.
  const grupos = listarGrupos().map((g) => ({
    jid: g.jid,
    nome: g.nome,
    ativo: g.ativo,
    modo: g.modo,
    intervalo_envio_min: g.intervalo_envio_min,
    ultimo_envio: g.ultimo_envio,
    minutos_desde_o_ultimo: g.ultimo_envio
      ? Math.round((Date.now() - Date.parse(g.ultimo_envio)) / 60000)
      : null,
    elegivel_agora:
      Boolean(g.ativo) && g.modo === "auto" &&
      Date.now() - (g.ultimo_envio ? Date.parse(g.ultimo_envio) : 0) >= g.intervalo_envio_min * 60000,
  }));
  return NextResponse.json({
    config: getConfigAutomacao(),
    logs: logs.map((l) => ({ ...l })),
    grupos,
    resumo: resumoDosGrupos(),
  });
}

export async function POST(req: Request) {
  const auth = conferirSegredoDiag(req.headers);
  if (!auth.ok) return NextResponse.json({ erro: auth.erro }, { status: auth.status });
  const url = new URL(req.url);
  if (url.searchParams.get("acao") === "envios") {
    const r = await rodadaDeEnvios();
    return NextResponse.json({ ok: true, ...r });
  }
  const resultado = await executarCicloAutomacao(true);
  return NextResponse.json({ ok: true, ...resultado });
}
