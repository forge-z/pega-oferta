import { NextResponse } from "next/server";
import { getDbV4 } from "@/lib/db-v4";
import { cabecalhosWhatsapp } from "@/lib/segredo-interno";
import { motivoBloqueioLink } from "@/lib/disparador";
import { conferirSegredoDiag } from "@/lib/segredo-interno";

export const dynamic = "force-dynamic";

/** Ultimas ofertas e o que cada grupo decidiu. Exige login + x-diag-secret (DIAG_SECRET). */
export async function GET(req: Request) {
  const auth = conferirSegredoDiag(req.headers);
  if (!auth.ok) return NextResponse.json({ erro: auth.erro }, { status: auth.status });

  const db = getDbV4();
  const marca = db.prepare("SELECT * FROM marcas ORDER BY criado_em ASC LIMIT 1").get();
  const ofertas = db
    .prepare(
      `SELECT id, titulo, loja, status, nichos, exemplo, fonte_id, url_afiliado, url_original, link_proprio, preco, desconto_pct, cupom, criado_em
       FROM ofertas ORDER BY criado_em DESC LIMIT 15`
    )
    .all() as Array<Record<string, unknown>>;

  let esteira: Array<Record<string, unknown>> = [];
  try {
    esteira = db
      .prepare(
        `SELECT x.oferta_id, g.nome AS grupo, x.status, x.motivo
         FROM grupo_esteira x LEFT JOIN grupos_auto g ON g.jid = x.jid
         ORDER BY x.atualizado_em DESC LIMIT 40`
      )
      .all() as Array<Record<string, unknown>>;
  } catch {}

  const url = new URL(req.url);
  const busca = url.searchParams.get("q") || "";
  const ofertaId = url.searchParams.get("oferta") || "";
  const semNicho = url.searchParams.get("sem_nicho") === "1";
  let semNichoLista: Array<Record<string, unknown>> = [];
  if (semNicho) {
    try {
      semNichoLista = db
        .prepare(
          `SELECT id, titulo, loja, preco, criado_em FROM ofertas
           WHERE nichos IS NULL OR nichos = '' ORDER BY criado_em DESC LIMIT 60`
        )
        .all() as Array<Record<string, unknown>>;
    } catch {}
  }
  let esteiraDaOferta: Array<Record<string, unknown>> = [];
  if (ofertaId) {
    try {
      esteiraDaOferta = db
        .prepare(
          `SELECT x.jid, g.nome AS grupo, g.nichos AS nichos_grupo, x.status, x.motivo, x.atualizado_em
           FROM grupo_esteira x LEFT JOIN grupos_auto g ON g.jid = x.jid
           WHERE x.oferta_id = ? ORDER BY x.atualizado_em DESC`
        )
        .all(ofertaId) as Array<Record<string, unknown>>;
    } catch {}
  }
  const filtradas = busca
    ? (db.prepare(`SELECT id, titulo, status, nichos, preco, url_afiliado, criado_em FROM ofertas WHERE titulo LIKE ? OR url_original LIKE ? ORDER BY criado_em DESC LIMIT 10`).all(`%${busca}%`, `%${busca}%`) as Array<Record<string, unknown>>)
    : [];

  let enviosDaOferta: Array<Record<string, unknown>> = [];
  if (ofertaId) {
    try {
      enviosDaOferta = db
        .prepare(
          `SELECT destino, canal, status, detalhe, substr(mensagem, 1, 220) AS mensagem, criado_em FROM envios
           WHERE oferta_id = ? ORDER BY criado_em DESC LIMIT 20`
        )
        .all(ofertaId) as Array<Record<string, unknown>>;
    } catch {}
  }

  let curtos: Array<Record<string, unknown>> = [];
  try {
    curtos = db
      .prepare("SELECT codigo, oferta_id, destino, cliques, criado_em FROM links_curtos ORDER BY criado_em DESC LIMIT 10")
      .all() as Array<Record<string, unknown>>;
  } catch {}

  const mascara = (v: unknown) => {
    const t = String(v || "");
    if (!t) return "(vazio)";
    return `${t.slice(0, 4)}...${t.length} chars`;
  };
  const marcasCfg = (db.prepare("SELECT id, nome, amazon_tag, mercadolivre_tag, shopee_id, aliexpress_id FROM marcas").all() as Array<Record<string, unknown>>).map(
    (m) => ({
      nome: String(m.nome || ""),
      amazon_tag: String(m.amazon_tag || "(vazio)"),
      mercadolivre_tag: String(m.mercadolivre_tag || "(vazio)"),
      shopee_id: mascara(m.shopee_id),
      aliexpress_id: mascara(m.aliexpress_id),
    })
  );

  // O canal do app e o servico Baileys interno (WHATSAPP_URL), nao o OpenWA.
  let whatsapp: Record<string, unknown> = { erro: "nao consultado" };
  try {
    const waUrl = (process.env.WHATSAPP_URL || "http://127.0.0.1:4320").replace(/\/+$/, "");
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 6000);
    const r = await fetch(`${waUrl}/status`, { signal: ctrl.signal, headers: cabecalhosWhatsapp() });
    clearTimeout(t);
    whatsapp = { http: r.status, ...((await r.json()) as Record<string, unknown>) };
  } catch (e) {
    whatsapp = { erro: String(e).slice(0, 120) };
  }

  let nichosContagem: Array<{ nichos: string; total: number; ultima: string }> = [];
  let fontesStats: Array<Record<string, unknown>> = [];
  try {
    nichosContagem = db
      .prepare("SELECT COALESCE(NULLIF(nichos, ''), '(vazio)') AS nichos, COUNT(*) AS total, MAX(criado_em) AS ultima FROM ofertas GROUP BY 1 ORDER BY total DESC")
      .all() as Array<{ nichos: string; total: number; ultima: string }>;
  } catch {}
  try {
    fontesStats = db
      .prepare("SELECT nome, ativa, total_coletadas, ultima_coleta FROM fontes ORDER BY nome LIMIT 40")
      .all() as Array<Record<string, unknown>>;
  } catch {}

  return NextResponse.json({
    sem_nicho: semNichoLista,
    whatsapp,
    nichos_contagem: nichosContagem,
    fontes: fontesStats,
    terceiros_liberados: (() => { try { const r = db.prepare("SELECT valor FROM configuracoes WHERE chave = 'fontes_terceiros_liberadas'").get() as {valor:string}|undefined; return r?.valor ?? "(nao definido)"; } catch { return "(erro)"; } })(),
    marcas: marcasCfg,
    base_link_curto: (process.env.PEGA_LINK_CURTO_BASE || "(nao configurado)"),
    links_curtos: curtos.map((c) => ({ ...c, destino: String(c.destino || "").slice(0, 80) })),
    total_ofertas: (db.prepare("SELECT COUNT(*) c FROM ofertas").get() as { c: number }).c,
    ultimas: ofertas.map((o) => ({
      ...o,
      titulo: String(o.titulo || "").slice(0, 55),
      url_afiliado: String(o.url_afiliado || "").slice(0, 70),
      meli_la: /meli\.la/i.test(String(o.url_afiliado || "")),
      bloqueio: motivoBloqueioLink(o as never, marca as never) || "",
    })),
    esteira,
    busca: busca ? filtradas : undefined,
    oferta: ofertaId
      ? (db.prepare("SELECT id, titulo, loja, status, nichos, preco, url_afiliado, link_proprio FROM ofertas WHERE id = ?").get(ofertaId) as Record<string, unknown>) || null
      : null,
    esteira_da_oferta: esteiraDaOferta,
    envios_da_oferta: enviosDaOferta,
  });
}
