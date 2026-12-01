import { NextResponse } from "next/server";
import type { Marca } from "@/lib/db";
import { converterLinkAfiliado, linkComTagDoUsuario } from "@/lib/afiliado";
import { credenciaisShopee, finalizarLinkAfiliado } from "@/lib/shopee-api";
import { getDbGrupos, listarGrupos, motivoDescarte, nichosDaOferta } from "@/lib/grupos";
import { metadadosMercadoLivre } from "@/lib/ml-meta";
import { conferirSegredoDiag } from "@/lib/segredo-interno";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

interface Mudanca {
  oferta_id: string;
  etapa: "tag" | "terceiro" | "nicho" | "link" | "esteira" | "dados";
  campo: string;
  de: string;
  para: string;
  grupo?: string;
}

const LIMITE_MUDANCAS = 300;

/**
 * Reprocessa as ofertas descartadas com as regras ATUAIS:
 * reclassifica nicho, reconverte o link e reavalia o motivo de cada grupo.
 * Sem isso, toda mudanca de regra deixa card preso com o veredito antigo.
 *
 * Padrao e DRY-RUN: devolve o que MUDARIA e nao grava nada. So aplica com ?aplicar=1.
 * Cada oferta usa a SUA marca (oferta.marca_id). Oferta com status 'enviada' nunca e alterada.
 */
export async function POST(req: Request) {
  const auth = conferirSegredoDiag(req.headers);
  if (!auth.ok) return NextResponse.json({ erro: auth.erro }, { status: auth.status });
  const aplicar = new URL(req.url).searchParams.get("aplicar") === "1";

  const db = getDbGrupos();
  const grupos = listarGrupos();
  const shopeeApiAtiva = Boolean(credenciaisShopee());
  const marcaPorId = db.prepare("SELECT * FROM marcas WHERE id = ?");
  const marcaDa = (id: unknown) => marcaPorId.get(String(id || "")) as unknown as Marca | undefined;
  // Trava extra no proprio UPDATE: oferta enviada nao muda nem se escapar do filtro.
  const gravarLink = db.prepare(
    "UPDATE ofertas SET url_afiliado = ?, link_proprio = ? WHERE id = ? AND status <> 'enviada'"
  );
  const gravarNichos = db.prepare("UPDATE ofertas SET nichos = ? WHERE id = ? AND status <> 'enviada'");

  const mudancas: Mudanca[] = [];
  const registrar = (m: Mudanca) => {
    if (mudancas.length < LIMITE_MUDANCAS) mudancas.push({ ...m, de: m.de.slice(0, 160), para: m.para.slice(0, 160) });
  };
  let semMarca = 0;

  /** Link final pelo MESMO caminho do coletor; null se nao sair com a tag da marca. */
  async function linkComTag(origem: string, marca: Marca): Promise<{ url: string; proprio: number } | null> {
    const fim = await finalizarLinkAfiliado(converterLinkAfiliado(origem, marca), origem, marca);
    const proprio = fim.linkProprio ? 1 : 0;
    if (!fim.urlAfiliado) return null;
    if (!linkComTagDoUsuario(fim.urlAfiliado, marca, { shopeeApiAtiva, urlOriginal: origem, linkProprio: proprio })) {
      return null;
    }
    return { url: fim.urlAfiliado, proprio };
  }

  // 0. Ofertas do Mercado Livre que entraram so com o link (rataria, extensao,
  //    API): sem titulo ou sem preco. A vitrine do afiliado, aberta pelo meli.la,
  //    entrega os dois, e a pagina do produto nao (captcha).
  let preenchidas = 0;
  const semDados = db
    .prepare(
      `SELECT id, titulo, preco, url_afiliado FROM ofertas
       WHERE loja = 'mercadolivre' AND status <> 'enviada'
         AND (titulo IS NULL OR titulo = '' OR titulo = 'Oferta sem titulo' OR preco IS NULL OR preco <= 0)`
    )
    .all() as Array<{ id: string; titulo: string | null; preco: number | null; url_afiliado: string }>;
  for (const o of semDados) {
    if (!/meli\.la/i.test(o.url_afiliado || "")) continue;
    const dados = await metadadosMercadoLivre(o.url_afiliado);
    if (!dados.titulo && !(dados.preco > 0)) continue;
    const tituloAtual = String(o.titulo || "").trim();
    const tituloSemProduto = !tituloAtual || /^oferta sem titulo$/i.test(tituloAtual);
    const titulo = tituloSemProduto && dados.titulo ? dados.titulo.slice(0, 140) : tituloAtual;
    const preco = Number(o.preco) > 0 ? Number(o.preco) : dados.preco;
    if (titulo === tituloAtual && preco === Number(o.preco)) continue;
    registrar({
      oferta_id: o.id,
      etapa: "dados",
      campo: "titulo/preco",
      de: `${tituloAtual || "(vazio)"} / ${Number(o.preco) || 0}`,
      para: `${titulo || "(vazio)"} / ${preco}`,
    });
    if (aplicar) {
      db.prepare("UPDATE ofertas SET titulo = ?, preco = ? WHERE id = ? AND status <> 'enviada'").run(titulo, preco, o.id);
    }
    preenchidas++;
  }

  // 1. Sweep de tag: oferta de Shopee/Amazon gravada com utm/tag de OUTRO afiliado
  //    (link que veio colado de canal de ofertas) e reescrita com a tag da marca da oferta.
  let tagsCorrigidas = 0;
  const candidatas = db
    .prepare(
      `SELECT id, marca_id, url_original, url_afiliado, link_proprio FROM ofertas
       WHERE loja IN ('shopee','amazon') AND status <> 'enviada' AND url_original IS NOT NULL AND url_original <> ''`
    )
    .all() as Array<{ id: string; marca_id: string; url_original: string; url_afiliado: string; link_proprio: number | null }>;
  for (const c of candidatas) {
    const marca = marcaDa(c.marca_id);
    if (!marca) {
      semMarca++;
      continue;
    }
    // Ja sai com a tag da marca: nao mexe (evita gerar link curto novo a cada rodada)
    if (linkComTagDoUsuario(c.url_afiliado, marca, { shopeeApiAtiva, urlOriginal: c.url_original, linkProprio: c.link_proprio })) {
      continue;
    }
    try {
      const novo = await linkComTag(c.url_original, marca);
      if (novo && novo.url !== c.url_afiliado) {
        registrar({ oferta_id: c.id, etapa: "tag", campo: "url_afiliado", de: c.url_afiliado, para: novo.url });
        if (aplicar) gravarLink.run(novo.url, novo.proprio, c.id);
        tagsCorrigidas++;
      }
    } catch {
      /* deixa como esta */
    }
  }

  // 2. Ofertas gravadas com encurtador de terceiro (is.gd/TinyURL): religa a partir
  //    da URL original para nao sobrepor o nosso curto em cima de um alheio.
  let terceirosLimpos = 0;
  const comTerceiro = db
    .prepare(
      `SELECT id, marca_id, url_original, url_afiliado FROM ofertas
       WHERE status <> 'enviada'
         AND (url_afiliado LIKE '%is.gd%' OR url_afiliado LIKE '%tinyurl%' OR url_afiliado LIKE '%bit.ly%')`
    )
    .all() as Array<{ id: string; marca_id: string; url_original: string | null; url_afiliado: string }>;
  for (const t of comTerceiro) {
    if (!t.url_original) continue;
    const marca = marcaDa(t.marca_id);
    if (!marca) {
      semMarca++;
      continue;
    }
    try {
      const novo = await linkComTag(t.url_original, marca);
      if (novo && !/is\.gd|tinyurl|bit\.ly/i.test(novo.url)) {
        registrar({ oferta_id: t.id, etapa: "terceiro", campo: "url_afiliado", de: t.url_afiliado, para: novo.url });
        if (aplicar) gravarLink.run(novo.url, novo.proprio, t.id);
        terceirosLimpos++;
      }
    } catch {
      /* deixa como esta */
    }
  }

  // 3. Descartadas da esteira: nicho + link + motivo de cada grupo.
  const linhas = db
    .prepare("SELECT jid, oferta_id, motivo FROM grupo_esteira WHERE status = 'descartada' AND manual = 0")
    .all() as Array<{ jid: string; oferta_id: string; motivo: string }>;
  const ofertaPorId = db.prepare(
    `SELECT o.*, COALESCE(f.nicho, '') AS nicho_fonte
     FROM ofertas o LEFT JOIN fontes f ON f.id = o.fonte_id WHERE o.id = ?`
  );

  let tentadas = 0;
  let reclassificadas = 0;
  let reconvertidas = 0;
  let religadas = 0;
  const religadasIds: string[] = [];
  // A mesma oferta aparece em varios grupos: reavalia uma vez so.
  const reavaliadas = new Map<string, { o: Record<string, unknown>; nichos: string; url: string } | null>();

  for (const l of linhas) {
    let r = reavaliadas.get(l.oferta_id);
    if (r === undefined) {
      const o = ofertaPorId.get(l.oferta_id) as Record<string, unknown> | undefined;
      r = o ? await reavaliar(o) : null;
      reavaliadas.set(l.oferta_id, r);
    }
    if (!r) continue;
    tentadas++;

    const g = grupos.find((x) => x.jid === l.jid);
    if (!g) continue;
    const motivo = motivoDescarte(g, {
      id: l.oferta_id,
      preco: Number(r.o.preco) || 0,
      desconto_pct: (r.o.desconto_pct as number | null) ?? null,
      cupom: String(r.o.cupom || ""),
      url_afiliado: r.url,
      url_original: String(r.o.url_original || ""),
      nichos: r.nichos,
      titulo: String(r.o.titulo || ""),
    });
    const agora = new Date().toISOString();
    if (!motivo) {
      registrar({ oferta_id: l.oferta_id, etapa: "esteira", campo: "status", de: `descartada (${l.motivo})`, para: "fila", grupo: g.nome });
      if (aplicar) {
        db.prepare("UPDATE grupo_esteira SET status = 'fila', motivo = '', atualizado_em = ? WHERE jid = ? AND oferta_id = ?").run(agora, l.jid, l.oferta_id);
      }
      religadas++;
      religadasIds.push(`${l.oferta_id} -> ${g.nome}`);
    } else if (motivo !== l.motivo) {
      registrar({ oferta_id: l.oferta_id, etapa: "esteira", campo: "motivo", de: l.motivo, para: motivo, grupo: g.nome });
      if (aplicar) {
        db.prepare("UPDATE grupo_esteira SET motivo = ?, atualizado_em = ? WHERE jid = ? AND oferta_id = ?").run(motivo, agora, l.jid, l.oferta_id);
      }
    }
  }

  async function reavaliar(o: Record<string, unknown>) {
    const ofertaId = String(o.id);
    const enviada = String(o.status || "") === "enviada";

    // Mesma regra de grupos.ts: titulo + texto + ISBN + nicho da fonte (o da fonte nunca se perde).
    const atuais = String(o.nichos || "");
    const nichos = nichosDaOferta({
      titulo: String(o.titulo || ""),
      texto_original: String(o.texto_original || ""),
      url_original: String(o.url_original || ""),
      nicho_fonte: String(o.nicho_fonte || ""),
    });
    if (nichos !== atuais && !enviada) {
      registrar({ oferta_id: ofertaId, etapa: "nicho", campo: "nichos", de: atuais, para: nichos });
      if (aplicar) gravarNichos.run(nichos, ofertaId);
      reclassificadas++;
    }

    let url = String(o.url_afiliado || "");
    const origem = String(o.url_original || o.url_afiliado || "");
    const marca = marcaDa(o.marca_id);
    if (!marca) semMarca++;
    if (origem && marca && !enviada) {
      try {
        const novo = await linkComTag(origem, marca);
        const ganhouProva = novo?.proprio === 1 && Number(o.link_proprio) !== 1;
        if (novo && (novo.url !== url || ganhouProva)) {
          registrar({ oferta_id: ofertaId, etapa: "link", campo: "url_afiliado", de: url, para: novo.url });
          if (aplicar) gravarLink.run(novo.url, novo.proprio, ofertaId);
          url = novo.url;
          reconvertidas++;
        }
      } catch {
        /* segue com o link atual */
      }
    }
    return { o, nichos: enviada ? atuais : nichos, url };
  }

  return NextResponse.json({
    modo: aplicar ? "aplicado" : "dry-run (nada gravado; use ?aplicar=1 para aplicar)",
    tags_corrigidas: tagsCorrigidas,
    terceiros_limpos: terceirosLimpos,
    tentadas,
    reclassificadas,
    reconvertidas,
    religadas,
    sem_marca: semMarca,
    religadasIds: religadasIds.slice(0, 30),
    preenchidas,
    mudancas,
    mudancas_truncadas: mudancas.length >= LIMITE_MUDANCAS,
  });
}
