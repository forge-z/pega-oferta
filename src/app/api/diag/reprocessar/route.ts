import { NextResponse } from "next/server";
import { getDbV4 } from "@/lib/db-v4";
import { classificarNichos } from "@/lib/nichos";
import { converterLinkAfiliado } from "@/lib/afiliado";
import { finalizarLinkAfiliado } from "@/lib/shopee-api";
import { listarGrupos, motivoDescarte } from "@/lib/grupos";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Reprocessa as ofertas descartadas com as regras ATUAIS:
 * reclassifica nicho, reconverte o link e reavalia o motivo de cada grupo.
 * Sem isso, toda mudanca de regra deixa card preso com o veredito antigo.
 */
export async function POST(req: Request) {
  const segredo = process.env.ML_AFFILIATE_SECRET || "";
  if (!segredo || req.headers.get("x-diag-secret") !== segredo) {
    return NextResponse.json({ erro: "nao autorizado" }, { status: 401 });
  }

  const db = getDbV4();
  const grupos = listarGrupos();
  const marcaPadrao = db.prepare("SELECT * FROM marcas ORDER BY criado_em ASC LIMIT 1").get() as Record<string, unknown>;
  // Sweep de tag: oferta de Shopee/Amazon gravada com utm/tag de OUTRO afiliado
  // (link que veio colado de canal de ofertas) e reescrita com a tag da marca.
  let tagsCorrigidas = 0;
  const marcaSweep = marcaPadrao as Record<string, unknown> | undefined;
  if (marcaSweep) {
    const candidatas = db
      .prepare(
        "SELECT id, url_original, url_afiliado FROM ofertas WHERE loja IN ('shopee','amazon') AND url_original IS NOT NULL AND url_original <> ''"
      )
      .all() as Array<{ id: string; url_original: string; url_afiliado: string }>;
    for (const c of candidatas) {
      try {
        const novo = converterLinkAfiliado(c.url_original, marcaSweep as never).urlAfiliado;
        if (novo && novo !== c.url_afiliado) {
          db.prepare("UPDATE ofertas SET url_afiliado = ? WHERE id = ?").run(novo, c.id);
          tagsCorrigidas++;
        }
      } catch {
        /* deixa como esta */
      }
    }
  }

  // Ofertas gravadas com encurtador de terceiro (is.gd/TinyURL): religa a partir
  // da URL original para nao sobrepor o nosso curto em cima de um alheio.
  let terceirosLimpos = 0;
  const comTerceiro = db
    .prepare("SELECT id, url_original FROM ofertas WHERE url_afiliado LIKE '%is.gd%' OR url_afiliado LIKE '%tinyurl%' OR url_afiliado LIKE '%bit.ly%'")
    .all() as Array<{ id: string; url_original: string | null }>;
  for (const t of comTerceiro) {
    if (!t.url_original) continue;
    try {
      const marcaT = (marcaPadrao as Record<string, unknown>) || undefined;
      if (!marcaT) break;
      const conv = converterLinkAfiliado(t.url_original, marcaT as never);
      const fim = await finalizarLinkAfiliado(conv, t.url_original);
      if (fim.urlAfiliado && !/is\.gd|tinyurl|bit\.ly/i.test(fim.urlAfiliado)) {
        db.prepare("UPDATE ofertas SET url_afiliado = ? WHERE id = ?").run(fim.urlAfiliado, t.id);
        terceirosLimpos++;
      }
    } catch {
      /* deixa como esta */
    }
  }

  const linhas = db
    .prepare("SELECT jid, oferta_id FROM grupo_esteira WHERE status = 'descartada' AND manual = 0")
    .all() as Array<{ jid: string; oferta_id: string }>;

  let tentadas = 0;
  let reclassificadas = 0;
  let reconvertidas = 0;
  let religadas = 0;
  const religadasIds: string[] = [];

  for (const l of linhas) {
    const o = db.prepare("SELECT * FROM ofertas WHERE id = ?").get(l.oferta_id) as Record<string, unknown> | undefined;
    if (!o) continue;
    tentadas++;
    const ofertaId = String(o.id);

    const nichos = new Set(classificarNichos(`${String(o.titulo || "")} ${String(o.texto_original || "")}`.slice(0, 600)));
    const asin = String(o.url_original || "").match(/\/dp\/([A-Z0-9]{10})/i);
    if (asin && /^\d{9}[\dX]$/i.test(asin[1])) nichos.add("livros");
    const nichosStr = Array.from(nichos).join(",");
    if (nichosStr !== String(o.nichos || "")) {
      db.prepare("UPDATE ofertas SET nichos = ? WHERE id = ?").run(nichosStr, ofertaId);
      reclassificadas++;
    }

    let urlFinal = String(o.url_afiliado || "");
    const origem = String(o.url_original || o.url_afiliado || "");
    if (origem) {
      const marca = (db.prepare("SELECT * FROM marcas WHERE id = ?").get(String(o.marca_id || "")) as Record<string, unknown>) || marcaPadrao;
      try {
        const conv = converterLinkAfiliado(origem, marca as never);
        const fim = await finalizarLinkAfiliado(conv, origem);
        if (fim.urlAfiliado && fim.urlAfiliado !== urlFinal) {
          db.prepare("UPDATE ofertas SET url_afiliado = ? WHERE id = ?").run(fim.urlAfiliado, ofertaId);
          urlFinal = fim.urlAfiliado;
          reconvertidas++;
        }
      } catch {
        /* segue com o link atual */
      }
    }

    const g = grupos.find((x) => x.jid === l.jid);
    if (!g) continue;
    const motivo = motivoDescarte(g, {
      id: ofertaId,
      preco: Number(o.preco) || 0,
      desconto_pct: (o.desconto_pct as number | null) ?? null,
      cupom: String(o.cupom || ""),
      url_afiliado: urlFinal,
      url_original: String(o.url_original || ""),
      nichos: nichosStr,
    });
    const agora = new Date().toISOString();
    if (!motivo) {
      db.prepare("UPDATE grupo_esteira SET status = 'fila', motivo = '', atualizado_em = ? WHERE jid = ? AND oferta_id = ?").run(agora, l.jid, ofertaId);
      religadas++;
      religadasIds.push(`${l.oferta_id} -> ${g.nome}`);
    } else {
      db.prepare("UPDATE grupo_esteira SET motivo = ?, atualizado_em = ? WHERE jid = ? AND oferta_id = ?").run(motivo, agora, l.jid, ofertaId);
    }
  }

  return NextResponse.json({ tags_corrigidas: tagsCorrigidas, terceiros_limpos: terceirosLimpos, tentadas, reclassificadas, reconvertidas, religadas, religadasIds: religadasIds.slice(0, 30) });
}
