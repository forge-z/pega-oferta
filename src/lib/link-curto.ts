import { getDbV4 } from "./db-v4";

/**
 * Encurtador proprio: link.festaz.com.br/<codigo>.
 *
 * Substitui o is.gd/TinyURL, que era terceiro, escondia o destino e nao dava
 * numero de cliques. Aqui o link e nosso: guarda o destino real com a tag da
 * marca, conta o clique e responde 302 -- um salto so, sem pagina intermediaria.
 */

const ALFABETO = "abcdefghijkmnpqrstuvwxyz23456789";

export function baseDoLinkCurto(): string {
  const base = (process.env.PEGA_LINK_CURTO_BASE || "").trim().replace(/\/+$/, "");
  return /^https?:\/\//i.test(base) ? base : "";
}

function tabela(): void {
  const db = getDbV4();
  db.exec(
    `CREATE TABLE IF NOT EXISTS links_curtos (
       codigo TEXT PRIMARY KEY,
       oferta_id TEXT,
       destino TEXT NOT NULL,
       cliques INTEGER NOT NULL DEFAULT 0,
       criado_em TEXT NOT NULL
     )`
  );
  db.exec("CREATE INDEX IF NOT EXISTS idx_links_curtos_oferta ON links_curtos(oferta_id)");
}

function novoCodigo(): string {
  let c = "";
  for (let i = 0; i < 7; i++) c += ALFABETO[Math.floor(Math.random() * ALFABETO.length)];
  return c;
}

/** Codigo curto da oferta, criando na primeira vez e reaproveitando depois. */
export function codigoDaOferta(ofertaId: string, destino: string): string | null {
  const base = baseDoLinkCurto();
  if (!base || !destino) return null;
  tabela();
  const db = getDbV4();
  const existente = db
    .prepare("SELECT codigo FROM links_curtos WHERE oferta_id = ? ORDER BY criado_em ASC LIMIT 1")
    .get(ofertaId) as { codigo: string } | undefined;
  if (existente) {
    db.prepare("UPDATE links_curtos SET destino = ? WHERE codigo = ?").run(destino, existente.codigo);
    return existente.codigo;
  }
  for (let tentativa = 0; tentativa < 8; tentativa++) {
    const codigo = novoCodigo();
    try {
      db.prepare("INSERT INTO links_curtos (codigo, oferta_id, destino, criado_em) VALUES (?, ?, ?, ?)").run(
        codigo,
        ofertaId,
        destino,
        new Date().toISOString()
      );
      return codigo;
    } catch {
      /* colisao: tenta outro */
    }
  }
  return null;
}

/** URL curta pronta para a mensagem, ou o proprio destino se nao houver base. */
export function linkCurto(ofertaId: string, destino: string): string {
  const codigo = codigoDaOferta(ofertaId, destino);
  return codigo ? `${baseDoLinkCurto()}/${codigo}` : destino;
}

/** Destino do codigo, contando o clique. */
export function abrirLinkCurto(codigo: string): string | null {
  tabela();
  const db = getDbV4();
  const linha = db.prepare("SELECT destino FROM links_curtos WHERE codigo = ?").get(codigo) as
    | { destino: string }
    | undefined;
  if (!linha) return null;
  try {
    db.prepare("UPDATE links_curtos SET cliques = cliques + 1 WHERE codigo = ?").run(codigo);
  } catch {
    /* contagem nao pode derrubar o redirect */
  }
  return linha.destino;
}

export function cliquesDoLink(codigo: string): number {
  tabela();
  const row = getDbV4().prepare("SELECT cliques FROM links_curtos WHERE codigo = ?").get(codigo) as
    | { cliques: number }
    | undefined;
  return row?.cliques ?? 0;
}
