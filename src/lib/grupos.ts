import { gerarId, getConfigOperacao } from "./db";
import { getDbV4, salvarConfigAutomacao } from "./db-v4";
import { FONTES_GERAIS, NICHOS, NICHOS_POR_ID, classificarNichos, lerListaNichos } from "./nichos";
import { dispararOfertaEmGrupos } from "./disparador";
import { idDoProduto, motivoPrecoSuspeito, precoInstavel } from "./produto";
import { detectarLoja, ehLojaOficial, linkDeLojaOficial, type LojaOficial } from "./afiliado";
import { formatarMensagemOferta } from "./parser";

/** manual: a fila do grupo enche sozinha e voce manda. auto: manda sozinho no ritmo do grupo. */
export type ModoGrupo = "manual" | "auto";

export interface GrupoAuto {
  jid: string;
  nome: string;
  instancia: string;
  nichos: string[];
  modo: ModoGrupo;
  desconto_min: number;
  /** Quantas ofertas manda por vez. */
  por_ciclo: number;
  /** De quantos em quantos minutos manda. */
  intervalo_envio_min: number;
  /** Lojas aceitas (vazio = todas as oficiais). */
  lojas: LojaOficial[];
  preco_min: number;
  /** 0 = sem teto. */
  preco_max: number;
  ativo: boolean;
  ultimo_envio: string;
  criado_em: string;
}

interface LinhaGrupo {
  jid: string;
  nome: string;
  instancia: string;
  nichos: string;
  modo: string;
  desconto_min: number;
  por_ciclo: number;
  intervalo_envio_min: number;
  lojas: string;
  preco_min: number;
  preco_max: number;
  ativo: number;
  ultimo_envio: string;
  criado_em: string;
}

/** Status de uma oferta na esteira de UM grupo. */
export type StatusNaEsteira = "fila" | "enviada" | "descartada";

let pronto = false;

export function getDbGrupos() {
  const db = getDbV4();
  if (pronto) return db;
  db.exec(`
    CREATE TABLE IF NOT EXISTS grupos_auto (
      jid TEXT PRIMARY KEY,
      nome TEXT NOT NULL DEFAULT '',
      instancia TEXT NOT NULL DEFAULT '',
      nichos TEXT NOT NULL DEFAULT '',
      modo TEXT NOT NULL DEFAULT 'manual',
      desconto_min INTEGER NOT NULL DEFAULT 20,
      ativo INTEGER NOT NULL DEFAULT 1,
      criado_em TEXT NOT NULL
    );
  `);
  for (const sql of [
    "ALTER TABLE ofertas ADD COLUMN nichos TEXT",
    "ALTER TABLE fontes ADD COLUMN nicho TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE grupos_auto ADD COLUMN lojas TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE grupos_auto ADD COLUMN preco_min REAL NOT NULL DEFAULT 0",
    "ALTER TABLE grupos_auto ADD COLUMN preco_max REAL NOT NULL DEFAULT 0",
    "ALTER TABLE grupos_auto ADD COLUMN intervalo_envio_min INTEGER NOT NULL DEFAULT 5",
    "ALTER TABLE grupos_auto ADD COLUMN ultimo_envio TEXT NOT NULL DEFAULT ''",
  ]) {
    try {
      db.exec(sql);
    } catch {
      /* coluna ja existe */
    }
  }
  try {
    db.exec("ALTER TABLE grupos_auto ADD COLUMN por_ciclo INTEGER NOT NULL DEFAULT 1");
    // Grupos que ja existiam no "Total" continuam como estavam: 3 por ciclo, sem desconto minimo
    db.exec("UPDATE grupos_auto SET por_ciclo = 3, desconto_min = 0 WHERE modo = 'total'");
  } catch {
    /* coluna ja existe */
  }
  // Esteira propria de cada grupo: cada oferta entra na fila ou e descartada (com o motivo)
  db.exec(`
    CREATE TABLE IF NOT EXISTS grupo_esteira (
      jid TEXT NOT NULL,
      oferta_id TEXT NOT NULL,
      status TEXT NOT NULL,
      motivo TEXT NOT NULL DEFAULT '',
      manual INTEGER NOT NULL DEFAULT 0,
      criado_em TEXT NOT NULL,
      atualizado_em TEXT NOT NULL,
      PRIMARY KEY (jid, oferta_id)
    );
    CREATE INDEX IF NOT EXISTS idx_grupo_esteira_status ON grupo_esteira(jid, status);
  `);
  // Regra de link oficial ficou mais rigorosa: revisa uma vez o que estava na fila (o que voce mexeu na mao fica)
  if (!db.prepare("SELECT 1 FROM configuracoes WHERE chave = 'esteira_regra_link_v2'").get()) {
    db.exec("DELETE FROM grupo_esteira WHERE status = 'fila' AND manual = 0");
    db.prepare("INSERT OR IGNORE INTO configuracoes (chave, valor) VALUES ('esteira_regra_link_v2', 'true')").run();
  }
  // Modos antigos ("com seguranca" / "total") viram automatico, com os mesmos ajustes
  db.exec("UPDATE grupos_auto SET modo = 'auto' WHERE modo IN ('seguro', 'total')");
  migrarDestinosAntigos(db);
  pronto = true;
  ligarFontesDeNichoUmaVez(db);
  return db;
}

/** Quem instala ou atualiza ja ganha as fontes de todos os nichos (so na primeira vez). */
function ligarFontesDeNichoUmaVez(db: ReturnType<typeof getDbV4>) {
  const marca = db.prepare("SELECT id FROM marcas ORDER BY criado_em ASC LIMIT 1").get() as { id: string } | undefined;
  if (!marca) return; // instalacao ainda sem marca: tenta de novo na proxima
  ligarFontesGeraisUmaVez(db, marca.id);
  desligarFontesDeNoticiaUmaVez(db);
  const feito = db.prepare("SELECT 1 FROM configuracoes WHERE chave = 'fontes_nichos_v1'").get();
  if (feito) return;
  ligarFontesDosNichos(NICHOS.map((n) => n.id));
  db.prepare("INSERT OR IGNORE INTO configuracoes (chave, valor) VALUES ('fontes_nichos_v1', 'true')").run();
}

/** Sites de noticia (sem link de loja) nao entregam oferta com link oficial: desliga uma vez. */
const FEEDS_DE_NOTICIA = [
  "canaltech.com.br",
  "adrenaline.com.br",
  "tudocelular.com",
  "tecnoblog.net",
  "olhardigital.com.br",
  "meiobit.com",
];

function desligarFontesDeNoticiaUmaVez(db: ReturnType<typeof getDbV4>) {
  const feito = db.prepare("SELECT 1 FROM configuracoes WHERE chave = 'fontes_noticia_off_v1'").get();
  if (feito) return;
  const upd = db.prepare("UPDATE fontes SET ativa = 0 WHERE url LIKE ?");
  for (const dominio of FEEDS_DE_NOTICIA) upd.run(`%${dominio}%`);
  db.prepare("INSERT OR IGNORE INTO configuracoes (chave, valor) VALUES ('fontes_noticia_off_v1', 'true')").run();
}

/** Fontes gerais (ex.: Pechinchou) entram uma vez; se a pessoa desligar, continua desligada. */
function ligarFontesGeraisUmaVez(db: ReturnType<typeof getDbV4>, marcaId: string) {
  const feito = db.prepare("SELECT 1 FROM configuracoes WHERE chave = 'fontes_gerais_v1'").get();
  if (feito) return;
  for (const f of FONTES_GERAIS) {
    const existe = db.prepare("SELECT 1 FROM fontes WHERE url = ?").get(f.url);
    if (existe) continue;
    db.prepare(
      `INSERT INTO fontes (id, nome, tipo, url, loja_padrao, marca_id, ativa, intervalo_min, ultima_coleta, total_coletadas, criado_em, nicho)
       VALUES (?, ?, 'rss', ?, 'outra', ?, 1, 15, NULL, 0, ?, '')`
    ).run(gerarId("fnt"), f.nome, f.url, marcaId, new Date().toISOString());
  }
  db.prepare("INSERT OR IGNORE INTO configuracoes (chave, valor) VALUES ('fontes_gerais_v1', 'true')").run();
}

/** Quem ja tinha grupos marcados na versao anterior nao perde nada. */
function migrarDestinosAntigos(db: ReturnType<typeof getDbV4>) {
  const feito = db.prepare("SELECT 1 FROM configuracoes WHERE chave = 'grupos_migrados'").get();
  if (feito) return;
  db.prepare("INSERT OR IGNORE INTO configuracoes (chave, valor) VALUES ('grupos_migrados', 'true')").run();
  const total = (db.prepare("SELECT COUNT(*) as n FROM grupos_auto").get() as { n: number }).n;
  if (total > 0) return;
  const ler = (chave: string) =>
    (db.prepare("SELECT valor FROM configuracoes WHERE chave = ?").get(chave) as { valor: string } | undefined)
      ?.valor;
  let destinos: string[] = [];
  try {
    destinos = JSON.parse(ler("auto_destinos") || "[]");
  } catch {
    destinos = [];
  }
  if (!Array.isArray(destinos) || destinos.length === 0) return;
  const automatico = ler("auto_aprovar") === "true" && ler("auto_disparar_aprovadas") === "true";
  const desconto = Number(ler("auto_aprovar_desconto_min") || "0") || 0;
  const modo: ModoGrupo = automatico ? "auto" : "manual";
  const ins = db.prepare(
    "INSERT OR IGNORE INTO grupos_auto (jid, nome, instancia, nichos, modo, desconto_min, ativo, criado_em) VALUES (?, '', ?, '', ?, ?, 1, ?)"
  );
  for (const jid of destinos) {
    if (typeof jid === "string" && jid) ins.run(jid, ler("auto_instancia") || "", modo, desconto || 20, new Date().toISOString());
  }
}

function paraGrupo(l: LinhaGrupo): GrupoAuto {
  return {
    jid: l.jid,
    nome: l.nome,
    instancia: l.instancia,
    nichos: lerListaNichos(l.nichos),
    modo: l.modo === "auto" ? "auto" : "manual",
    desconto_min: Number(l.desconto_min) || 0,
    por_ciclo: Math.max(1, Number(l.por_ciclo) || 1),
    intervalo_envio_min: Math.max(1, Number(l.intervalo_envio_min) || 5),
    lojas: (l.lojas || "").split(",").filter((x): x is LojaOficial => ehLojaOficial(x)),
    preco_min: Number(l.preco_min) || 0,
    preco_max: Number(l.preco_max) || 0,
    ativo: Boolean(l.ativo),
    ultimo_envio: l.ultimo_envio || "",
    criado_em: l.criado_em,
  };
}

export function listarGrupos(): GrupoAuto[] {
  const db = getDbGrupos();
  return (db.prepare("SELECT * FROM grupos_auto ORDER BY criado_em ASC").all() as unknown as LinhaGrupo[]).map(paraGrupo);
}

function grupoPorJid(jid: string): GrupoAuto | null {
  const l = getDbGrupos().prepare("SELECT * FROM grupos_auto WHERE jid = ?").get(jid) as unknown as LinhaGrupo | undefined;
  return l ? paraGrupo(l) : null;
}

export function adicionarGrupo(jid: string, nome: string, instancia: string): GrupoAuto {
  const db = getDbGrupos();
  db.prepare(
    `INSERT INTO grupos_auto (jid, nome, instancia, nichos, modo, desconto_min, ativo, criado_em)
     VALUES (?, ?, ?, '', 'manual', 0, 1, ?)
     ON CONFLICT(jid) DO UPDATE SET nome = excluded.nome, instancia = excluded.instancia, ativo = 1`
  ).run(jid, nome.slice(0, 120), instancia.slice(0, 80), new Date().toISOString());
  // Grupo conectado = a busca automatica precisa estar ligada para a esteira dele encher
  salvarConfigAutomacao({ ativo: true, coletar_rss: true });
  triarGrupo(jid);
  return grupoPorJid(jid)!;
}

export function atualizarGrupo(
  jid: string,
  parcial: Partial<
    Pick<
      GrupoAuto,
      | "nome"
      | "instancia"
      | "nichos"
      | "modo"
      | "desconto_min"
      | "por_ciclo"
      | "intervalo_envio_min"
      | "lojas"
      | "preco_min"
      | "preco_max"
      | "ativo"
    >
  >
): GrupoAuto | null {
  const db = getDbGrupos();
  const atual = grupoPorJid(jid);
  if (!atual) return null;
  const num = (v: unknown, padrao: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : padrao;
  };
  const novo: GrupoAuto = {
    ...atual,
    nome: (parcial.nome ?? atual.nome).slice(0, 120),
    instancia: (parcial.instancia ?? atual.instancia).slice(0, 80),
    nichos: parcial.nichos !== undefined ? parcial.nichos.filter((n) => NICHOS_POR_ID.has(n)) : atual.nichos,
    modo: parcial.modo === "auto" || parcial.modo === "manual" ? parcial.modo : atual.modo,
    desconto_min: Math.round(num(parcial.desconto_min ?? atual.desconto_min, atual.desconto_min)),
    por_ciclo: Math.max(1, Math.round(num(parcial.por_ciclo ?? atual.por_ciclo, atual.por_ciclo))),
    intervalo_envio_min: Math.max(
      1,
      Math.round(num(parcial.intervalo_envio_min ?? atual.intervalo_envio_min, atual.intervalo_envio_min))
    ),
    lojas: parcial.lojas !== undefined ? parcial.lojas.filter((x) => ehLojaOficial(x)) : atual.lojas,
    preco_min: num(parcial.preco_min ?? atual.preco_min, atual.preco_min),
    preco_max: num(parcial.preco_max ?? atual.preco_max, atual.preco_max),
    ativo: parcial.ativo !== undefined ? parcial.ativo : atual.ativo,
  };
  db.prepare(
    `UPDATE grupos_auto SET nome = ?, instancia = ?, nichos = ?, modo = ?, desconto_min = ?, por_ciclo = ?,
       intervalo_envio_min = ?, lojas = ?, preco_min = ?, preco_max = ?, ativo = ? WHERE jid = ?`
  ).run(
    novo.nome,
    novo.instancia,
    novo.nichos.join(","),
    novo.modo,
    novo.desconto_min,
    novo.por_ciclo,
    novo.intervalo_envio_min,
    novo.lojas.join(","),
    novo.preco_min,
    novo.preco_max,
    Number(novo.ativo),
    jid
  );
  if (parcial.nichos !== undefined) ligarFontesDosNichos(novo.nichos);
  // Mudou o filtro: a esteira do grupo e refeita na hora (o que voce mexeu na mao fica)
  const mudouFiltro = ["nichos", "desconto_min", "lojas", "preco_min", "preco_max"].some(
    (k) => (parcial as Record<string, unknown>)[k] !== undefined
  );
  if (mudouFiltro) {
    db.prepare("DELETE FROM grupo_esteira WHERE jid = ? AND status IN ('fila', 'descartada') AND manual = 0").run(jid);
  }
  if (novo.modo === "auto") salvarConfigAutomacao({ ativo: true, coletar_rss: true });
  triarGrupo(jid);
  return grupoPorJid(jid);
}

export function removerGrupo(jid: string) {
  const db = getDbGrupos();
  db.prepare("DELETE FROM grupos_auto WHERE jid = ?").run(jid);
  db.prepare("DELETE FROM grupo_esteira WHERE jid = ?").run(jid);
}

/** Escolheu o nicho, as fontes dele ja passam a garimpar. */
export function ligarFontesDosNichos(nichos: string[]): number {
  const db = getDbGrupos();
  const marca = db.prepare("SELECT id FROM marcas ORDER BY criado_em ASC LIMIT 1").get() as { id: string } | undefined;
  if (!marca) return 0;
  let ligadas = 0;
  for (const id of nichos) {
    const nicho = NICHOS_POR_ID.get(id);
    if (!nicho) continue;
    for (const f of nicho.fontes) {
      const existe = db.prepare("SELECT id, ativa FROM fontes WHERE url = ?").get(f.url) as
        | { id: string; ativa: number }
        | undefined;
      if (existe) {
        db.prepare("UPDATE fontes SET ativa = 1, nicho = ? WHERE id = ?").run(id, existe.id);
        if (!existe.ativa) ligadas++;
      } else {
        db.prepare(
          `INSERT INTO fontes (id, nome, tipo, url, loja_padrao, marca_id, ativa, intervalo_min, ultima_coleta, total_coletadas, criado_em, nicho)
           VALUES (?, ?, 'rss', ?, 'outra', ?, 1, 15, NULL, 0, ?, ?)`
        ).run(gerarId("fnt"), f.nome, f.url, marca.id, new Date().toISOString(), id);
        ligadas++;
      }
    }
  }
  return ligadas;
}

/** Da nicho para as ofertas que ainda nao tem (titulo + nicho da fonte de onde vieram). */
export function classificarOfertasPendentes(): number {
  const db = getDbGrupos();
  const pendentes = db
    .prepare(
      `SELECT o.id, o.titulo, COALESCE(o.texto_original, '') AS texto_original,
              COALESCE(o.url_original, '') AS url_original,
              COALESCE(f.nicho, '') AS nicho_fonte
       FROM ofertas o LEFT JOIN fontes f ON f.id = o.fonte_id
       WHERE o.nichos IS NULL OR TRIM(COALESCE(o.nichos, '')) = '' LIMIT 2000`
    )
    .all() as Array<{ id: string; titulo: string; texto_original: string; url_original: string; nicho_fonte: string }>;
  const upd = db.prepare("UPDATE ofertas SET nichos = ? WHERE id = ?");
  for (const p of pendentes) upd.run(nichosDaOferta(p), p.id);
  return pendentes.length;
}

/** Regra unica de nicho de uma oferta (titulo + texto + ISBN da Amazon + nicho da fonte). */
export function nichosDaOferta(p: {
  titulo: string;
  texto_original: string;
  url_original: string;
  nicho_fonte: string;
}): string {
  // Titulo sozinho engana em livros: "Ferreiro do Bosque Maior" nao diz o que e.
  // A mensagem original costuma trazer o sinal ("livro", "editora", "capa dura").
  const nichos = new Set(classificarNichos(`${p.titulo || ""} ${p.texto_original || ""}`.slice(0, 600)));
  // ASIN de livro na Amazon e o ISBN-10: comeca com digito. O titulo pode ser
  // so o nome da obra ("Voce troca?", "Detetive Sansao") e nao dizer nada.
  const asin = (p.url_original || "").match(/\/dp\/([A-Z0-9]{10})/i);
  if (asin && /^\d{9}[\dX]$/i.test(asin[1])) nichos.add("livros");
  if (p.nicho_fonte) nichos.add(p.nicho_fonte);
  return Array.from(nichos).join(",");
}

// ---------- Esteira de cada grupo ----------

interface OfertaTriagem {
  id: string;
  preco: number;
  desconto_pct: number | null;
  cupom: string;
  url_afiliado: string;
  url_original: string | null;
  nichos: string | null;
  titulo?: string | null;
}

/** Motivo de quando o link nao leva a tag do usuario (ver religar-links). */
export const MOTIVO_SEM_TAG = "Link sem a sua tag de afiliado";

const NOME_LOJA: Record<string, string> = {
  amazon: "Amazon",
  mercadolivre: "Mercado Livre",
  shopee: "Shopee",
  aliexpress: "AliExpress",
};

/** null = serve para o grupo. Texto = motivo do descarte. */
/**
 * Titulo que nao descreve produto: pagina de promocao, cupom ou categoria do
 * agregador ("Amazon liberou", "Novo", "20% off acima", "Cupons Cyber Monday").
 * Essas ofertas nao tem o que postar e nao devem ocupar a fila.
 */
const TITULO_SEM_PRODUTO =
  /^(novo|amazon liberou|\d+\s*%\s*off|cupons?\b|cyber monday|black friday|oferta do dia|promo[cç][aã]o|oferta sem titulo|confira|aproveite)\b/i;

/** Titulo que e SO o nome da loja: nao descreve produto nenhum. */
const TITULO_SO_LOJA =
  /^(mercado\s*li[vb]re|amazon|shopee|magalu|magazine luiza|netshoes|aliexpress|americanas|casas bahia)\b[\s!.]*$/i;

export function tituloSemProduto(titulo: string | null | undefined): boolean {
  const t = String(titulo || "").trim();
  if (!t) return true;
  if (TITULO_SO_LOJA.test(t)) return true;
  if (TITULO_SEM_PRODUTO.test(t)) return true;
  // Titulo curto sem nenhuma palavra de produto tambem nao serve.
  // Titulo curto NAO e sinal de nada: "Voce troca?" e um livro real.
  return false;
}

export const MOTIVO_PRODUTO_REPETIDO = "Mesmo produto ja foi enviado (72h)";
export const MOTIVO_PRECO_INSTAVEL = "Preco instavel para o mesmo produto";

/** Id do produto desta oferta (ASIN/MLB/Shopee), nunca a URL. */
function idDaOferta(o: { url_afiliado?: string | null; url_original?: string | null }): string | null {
  return idDoProduto(o.url_afiliado || "") || idDoProduto(o.url_original || "");
}

/** Ofertas do mesmo produto nas ultimas N horas (para dedupe e preco). */
function ofertasDoMesmoProduto(id: string, horas: number) {
  const db = getDbGrupos();
  const desde = new Date(Date.now() - horas * 3600 * 1000).toISOString();
  const linhas = db
    .prepare("SELECT id, preco, url_afiliado, url_original, criado_em FROM ofertas WHERE criado_em > ?")
    .all(desde) as Array<{ id: string; preco: number; url_afiliado: string; url_original: string; criado_em: string }>;
  return linhas.filter((l) => idDaOferta(l) === id);
}

/** Ja saiu para este grupo nos ultimos 3 dias? */
function jaSaiuEsseProduto(jid: string, ofertaId: string): boolean {
  const db = getDbGrupos();
  const alvo = db.prepare("SELECT url_afiliado, url_original FROM ofertas WHERE id = ?").get(ofertaId) as
    | { url_afiliado: string; url_original: string }
    | undefined;
  if (!alvo) return false;
  const id = idDaOferta(alvo);
  if (!id) return false;
  const desde = new Date(Date.now() - 72 * 3600 * 1000).toISOString();
  const enviadas = db
    .prepare(
      `SELECT o.url_afiliado, o.url_original FROM grupo_esteira ge JOIN ofertas o ON o.id = ge.oferta_id
       WHERE ge.jid = ? AND ge.status = 'enviada' AND ge.atualizado_em > ?`
    )
    .all(jid, desde) as Array<{ url_afiliado: string; url_original: string }>;
  return enviadas.some((e) => idDaOferta(e) === id);
}

export function motivoDescarte(g: GrupoAuto, o: OfertaTriagem): string | null {
  const loja = detectarLoja(o.url_afiliado || "");
  if (tituloSemProduto(o.titulo)) return "Sem produto identificado (titulo de promocao)";
  // Link curto de terceiro (is.gd/TinyURL) nao parece loja, mas a URL original
  // sim: aceita se qualquer um dos dois aponta para a loja oficial.
  if (!linkDeLojaOficial(o.url_afiliado) && !linkDeLojaOficial(o.url_original)) return "Sem link oficial de loja";
  if (g.lojas.length && !(g.lojas as string[]).includes(loja)) return `${NOME_LOJA[loja] || loja} desmarcada no grupo`;
  if (g.nichos.length) {
    const daOferta = (o.nichos || "").split(",").filter(Boolean);
    if (!daOferta.some((n) => g.nichos.includes(n))) return "Fora do nicho do grupo";
  }
  // Oferta COLETADA sem preco nao sai: mensagem sem valor nao serve para quem
  // compra (foi o que aconteceu com o Pequeno Principe no grupo de livros).
  // Link colado a mao (cupom) continua passando, porque ali o preco raramente
  // vem no texto e a mensagem sai sem o bloco.
  if (!(o.preco > 0) && !o.cupom) return "Sem preço";
  const desconto = Number(o.desconto_pct) || 0;
  if (g.desconto_min > 0 && desconto < g.desconto_min) return `Desconto ${desconto}% (mínimo ${g.desconto_min}%)`;
  if (g.preco_min > 0 && o.preco < g.preco_min) return `Abaixo de R$ ${g.preco_min}`;
  if (g.preco_max > 0 && o.preco > g.preco_max) return `Acima de R$ ${g.preco_max}`;
  // Coleta errada de preco e produto repetido sao os dois defeitos que ja
  // vazaram para o grupo: 7,86 num pack de 50 e a mesma fralda duas vezes.
  const precoRuim = motivoPrecoSuspeito(Number(o.preco) || 0, Number(o.desconto_pct) || 0);
  if (precoRuim) return precoRuim;
  const id = idDaOferta(o);
  if (id) {
    if (precoInstavel(ofertasDoMesmoProduto(id, 24).map((l) => Number(l.preco) || 0))) return MOTIVO_PRECO_INSTAVEL;
    if (jaSaiuEsseProduto(g.jid, o.id)) return MOTIVO_PRODUTO_REPETIDO;
  }
  return null;
}

/** Toda oferta nova passa pela esteira do grupo: vai pra fila ou e descartada com o motivo. Rapido (so banco). */
export function triarGrupo(jid: string): { fila: number; descartadas: number } {
  const db = getDbGrupos();
  const g = grupoPorJid(jid);
  if (!g) return { fila: 0, descartadas: 0 };
  classificarOfertasPendentes();
  const novas = db
    .prepare(
      `SELECT o.id, o.titulo, o.preco, o.desconto_pct, o.cupom, o.url_afiliado, o.url_original, o.nichos FROM ofertas o
       WHERE o.exemplo = 0 AND o.status != 'descartada'
         AND NOT EXISTS (SELECT 1 FROM grupo_esteira x WHERE x.jid = ? AND x.oferta_id = o.id)`
    )
    .all(jid) as unknown as OfertaTriagem[];
  const jaEnviada = db.prepare(
    "SELECT 1 FROM envios WHERE oferta_id = ? AND destino = ? AND status IN ('enviado', 'simulado') LIMIT 1"
  );
  const ins = db.prepare(
    "INSERT OR IGNORE INTO grupo_esteira (jid, oferta_id, status, motivo, manual, criado_em, atualizado_em) VALUES (?, ?, ?, ?, 0, ?, ?)"
  );
  const agora = new Date().toISOString();
  let fila = 0;
  let descartadas = 0;
  for (const o of novas) {
    if (jaEnviada.get(o.id, jid)) {
      ins.run(jid, o.id, "enviada", "", agora, agora);
      continue;
    }
    const motivo = motivoDescarte(g, o);
    ins.run(jid, o.id, motivo ? "descartada" : "fila", motivo || "", agora, agora);
    if (motivo) descartadas++;
    else fila++;
  }
  return { fila, descartadas };
}

export function triarTodos() {
  for (const g of listarGrupos()) triarGrupo(g.jid);
}

export interface ItemEsteira {
  oferta_id: string;
  status: StatusNaEsteira;
  motivo: string;
  manual: boolean;
  atualizado_em: string;
  titulo: string;
  loja: string;
  preco: number;
  preco_antigo: number | null;
  desconto_pct: number | null;
  cupom: string;
  imagem_url: string;
  url_afiliado: string;
  nichos: string | null;
  criado_em: string;
  /** Texto exatamente como vai (ou foi) para o grupo. */
  mensagem: string;
}

/** A esteira de um grupo, pronta pra tela. */
export function esteiraDoGrupo(jid: string, limite = 200) {
  const db = getDbGrupos();
  triarGrupo(jid);
  const marca = db.prepare("SELECT template_mensagem FROM marcas ORDER BY criado_em ASC LIMIT 1").get() as
    | { template_mensagem: string }
    | undefined;
  const ultimaMensagem = db.prepare(
    "SELECT mensagem FROM envios WHERE oferta_id = ? AND destino = ? AND status IN ('enviado', 'simulado') ORDER BY criado_em DESC LIMIT 1"
  );
  const listar = (status: StatusNaEsteira, ordem: string) =>
    (
      db
        .prepare(
          `SELECT x.oferta_id, x.status, x.motivo, x.manual, x.atualizado_em, o.*
           FROM grupo_esteira x JOIN ofertas o ON o.id = x.oferta_id
           WHERE x.jid = ? AND x.status = ? ${status === "fila" ? "AND o.status != 'descartada'" : ""}
           ORDER BY ${ordem} LIMIT ?`
        )
        .all(jid, status, limite) as unknown as Array<Record<string, unknown>>
    ).map((r) => {
      let mensagem = "";
      if (status === "enviada") {
        mensagem = (ultimaMensagem.get(r.oferta_id as string, jid) as { mensagem: string } | undefined)?.mensagem || "";
      }
      if (!mensagem) {
        try {
          mensagem = formatarMensagemOferta(r as never, marca?.template_mensagem || "");
        } catch {
          mensagem = String(r.titulo || "");
        }
      }
      return {
        oferta_id: r.oferta_id as string,
        // o.* tambem tem "status" (o da oferta): aqui vale o status na esteira deste grupo
        status,
        motivo: String(r.motivo || ""),
        manual: Boolean(r.manual),
        atualizado_em: String(r.atualizado_em || ""),
        titulo: String(r.titulo || ""),
        loja: String(r.loja || ""),
        preco: Number(r.preco) || 0,
        preco_antigo: r.preco_antigo == null ? null : Number(r.preco_antigo),
        desconto_pct: r.desconto_pct == null ? null : Number(r.desconto_pct),
        cupom: String(r.cupom || ""),
        imagem_url: String(r.imagem_url || ""),
        url_afiliado: String(r.url_afiliado || ""),
        nichos: (r.nichos as string | null) ?? null,
        criado_em: String(r.criado_em || ""),
        mensagem,
      } satisfies ItemEsteira;
    });
  const contar = (status: StatusNaEsteira) =>
    (
      db
        .prepare(
          `SELECT COUNT(*) as n FROM grupo_esteira x JOIN ofertas o ON o.id = x.oferta_id
           WHERE x.jid = ? AND x.status = ? ${status === "fila" ? "AND o.status != 'descartada'" : ""}`
        )
        .get(jid, status) as { n: number }
    ).n;
  return {
    fila: listar("fila", "o.criado_em DESC"),
    enviadas: listar("enviada", "x.atualizado_em DESC"),
    descartadas: listar("descartada", "x.atualizado_em DESC"),
    total: { fila: contar("fila"), enviadas: contar("enviada"), descartadas: contar("descartada") },
  };
}

/** Voce mexeu na mao: descartar ou devolver pra fila. Isso fica, mesmo se mudar o filtro. */
export function moverNaEsteira(jid: string, ofertaId: string, para: "fila" | "descartada") {
  getDbGrupos()
    .prepare(
      `INSERT INTO grupo_esteira (jid, oferta_id, status, motivo, manual, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 1, ?, ?)
       ON CONFLICT(jid, oferta_id) DO UPDATE SET status = excluded.status, motivo = excluded.motivo,
         manual = 1, atualizado_em = excluded.atualizado_em`
    )
    .run(jid, ofertaId, para, para === "descartada" ? "Descartada por você" : "", new Date().toISOString(), new Date().toISOString());
}

async function enviarUma(g: GrupoAuto, ofertaId: string): Promise<{ ok: boolean; parar: boolean; detalhe: string }> {
  const db = getDbGrupos();
  const agora = new Date().toISOString();
  const marcar = (status: StatusNaEsteira, motivo = "") =>
    db
      .prepare(
        `INSERT INTO grupo_esteira (jid, oferta_id, status, motivo, manual, criado_em, atualizado_em)
         VALUES (?, ?, ?, ?, 0, ?, ?)
         ON CONFLICT(jid, oferta_id) DO UPDATE SET status = excluded.status, motivo = excluded.motivo,
           atualizado_em = excluded.atualizado_em`
      )
      .run(g.jid, ofertaId, status, motivo, agora, agora);

  // Guarda final: a triagem pode ter rodado antes da outra oferta sair.
  if (jaSaiuEsseProduto(g.jid, ofertaId)) {
    marcar("descartada", MOTIVO_PRODUTO_REPETIDO);
    return { ok: false, parar: false, detalhe: MOTIVO_PRODUTO_REPETIDO };
  }

  if (getConfigOperacao().modo_teste) {
    const oferta = db.prepare("SELECT * FROM ofertas WHERE id = ?").get(ofertaId) as never;
    const marca = db.prepare("SELECT template_mensagem FROM marcas LIMIT 1").get() as { template_mensagem: string };
    db.prepare(
      "INSERT INTO envios (id, oferta_id, conexao_id, canal, destino, status, detalhe, mensagem, criado_em) VALUES (?, ?, NULL, 'whatsapp_baileys', ?, 'simulado', ?, ?, ?)"
    ).run(
      gerarId("env"),
      ofertaId,
      g.jid,
      "Modo simulacao: nada foi enviado de verdade.",
      formatarMensagemOferta(oferta, marca?.template_mensagem || ""),
      agora
    );
    db.prepare("UPDATE ofertas SET status = 'enviada', enviada_em = ? WHERE id = ?").run(agora, ofertaId);
    marcar("enviada");
    return { ok: true, parar: false, detalhe: "Simulado" };
  }

  const r = await dispararOfertaEmGrupos(ofertaId, [g.jid], { instancia: g.instancia || undefined });
  if (r?.enviados) {
    marcar("enviada");
    return { ok: true, parar: false, detalhe: r.detalhe };
  }
  if (r?.status === "erro" && /link oficial/i.test(r.detalhe)) {
    marcar("descartada", "Sem link oficial de loja");
    return { ok: false, parar: false, detalhe: r.detalhe };
  }
  // Link sem a tag do usuario: tira da fila e segue com as proximas (antes travava o grupo inteiro).
  // Quando ele salvar/corrigir a tag, o religar-links devolve a oferta pra fila.
  if (r?.status === "erro" && /SUA tag/i.test(r.detalhe)) {
    marcar("descartada", MOTIVO_SEM_TAG);
    return { ok: false, parar: false, detalhe: r.detalhe };
  }
  // Horario, limite do dia ou WhatsApp fora: a oferta fica na fila e tenta depois
  return { ok: false, parar: true, detalhe: r?.detalhe || "Falha no envio" };
}

/** Manda agora: uma oferta especifica ou as proximas N da fila do grupo. */
export async function enviarDoGrupo(
  jid: string,
  opcoes: { ofertaId?: string; quantidade?: number } = {}
): Promise<{ enviadas: number; detalhe: string }> {
  const db = getDbGrupos();
  const g = grupoPorJid(jid);
  if (!g) return { enviadas: 0, detalhe: "Grupo nao encontrado." };
  triarGrupo(jid);
  const ids = opcoes.ofertaId
    ? [opcoes.ofertaId]
    : (
        db
          .prepare(
            `SELECT x.oferta_id FROM grupo_esteira x JOIN ofertas o ON o.id = x.oferta_id
             WHERE x.jid = ? AND x.status = 'fila' AND o.status != 'descartada'
             ORDER BY o.criado_em DESC LIMIT ?`
          )
          .all(jid, Math.max(1, opcoes.quantidade ?? g.por_ciclo)) as Array<{ oferta_id: string }>
      ).map((r) => r.oferta_id);
  let enviadas = 0;
  let detalhe = ids.length ? "" : "A fila desse grupo está vazia.";
  for (const id of ids) {
    const r = await enviarUma(g, id);
    if (r.ok) enviadas++;
    detalhe = r.detalhe;
    if (r.parar) break;
  }
  db.prepare("UPDATE grupos_auto SET ultimo_envio = ? WHERE jid = ?").run(new Date().toISOString(), jid);
  return { enviadas, detalhe };
}

let rodadaIniciadaEm = 0;

/** Roda sozinho no servidor: tria todos os grupos e manda nos automaticos quando der a hora de cada um. */
export async function rodadaDeEnvios(): Promise<{ postadas: number; notas: string[] }> {
  // Trava com prazo: uma rodada que pendura (fetch sem resposta) nao pode congelar
  // a fila para sempre. Passados RODADA_MAX_MS, a proxima assume.
  const RODADA_MAX_MS = 4 * 60_000;
  if (rodadaIniciadaEm && Date.now() - rodadaIniciadaEm < RODADA_MAX_MS) {
    return { postadas: 0, notas: ["rodada anterior em andamento"] };
  }
  rodadaIniciadaEm = Date.now();
  let postadas = 0;
  const notas: string[] = [];
  try {
    triarTodos();
    for (const g of listarGrupos()) {
      if (!g.ativo || g.modo !== "auto") continue;
      const ultimo = g.ultimo_envio ? Date.parse(g.ultimo_envio) : 0;
      if (Date.now() - ultimo < g.intervalo_envio_min * 60_000) continue;
      const r = await enviarDoGrupo(g.jid);
      postadas += r.enviadas;
      if (r.enviadas || r.detalhe) notas.push(`${g.nome || "grupo"}: ${r.enviadas}${r.enviadas ? "" : ` (${r.detalhe})`}`);
    }
  } finally {
    rodadaIniciadaEm = 0;
  }
  return { postadas, notas };
}

export interface ResumoGrupo {
  jid: string;
  postadas_hoje: number;
  na_fila: number;
  descartadas: number;
}

export function resumoDosGrupos(): ResumoGrupo[] {
  const db = getDbGrupos();
  triarTodos();
  const inicioHoje = new Date();
  inicioHoje.setHours(0, 0, 0, 0);
  return listarGrupos().map((g) => ({
    jid: g.jid,
    postadas_hoje: (
      db
        .prepare("SELECT COUNT(*) as n FROM envios WHERE destino = ? AND status IN ('enviado', 'simulado') AND criado_em >= ?")
        .get(g.jid, inicioHoje.toISOString()) as { n: number }
    ).n,
    na_fila: (
      db
        .prepare(
          "SELECT COUNT(*) as n FROM grupo_esteira x JOIN ofertas o ON o.id = x.oferta_id WHERE x.jid = ? AND x.status = 'fila' AND o.status != 'descartada'"
        )
        .get(g.jid) as { n: number }
    ).n,
    descartadas: (
      db.prepare("SELECT COUNT(*) as n FROM grupo_esteira WHERE jid = ? AND status = 'descartada'").get(g.jid) as {
        n: number;
      }
    ).n,
  }));
}

// ---------- Esteira unica (todas as etapas, todos os grupos ou um so) ----------

export interface CartaoEsteira {
  oferta_id: string;
  titulo: string;
  loja: string;
  preco: number;
  desconto_pct: number | null;
  cupom: string;
  imagem_url: string;
  url_afiliado: string;
  criado_em: string;
  /** Grupo desta etapa (vazio em "Chegaram"). */
  jid: string;
  grupo: string;
  motivo: string;
  atualizado_em: string;
  /** Em "Chegaram": para onde a oferta foi em cada grupo. */
  destinos: Array<{ jid: string; grupo: string; status: StatusNaEsteira }>;
}

export function esteiraUnica(filtroJid?: string | null, limite = 150) {
  const db = getDbGrupos();
  triarTodos();
  const grupos = listarGrupos().filter((g) => !filtroJid || g.jid === filtroJid);
  const nomes = new Map(grupos.map((g) => [g.jid, g.nome || "Grupo"]));
  const jids = grupos.map((g) => g.jid);
  const marcadores = jids.map(() => "?").join(",") || "''";

  const base = (r: Record<string, unknown>): CartaoEsteira => ({
    oferta_id: String(r.oferta_id ?? r.id),
    titulo: String(r.titulo || ""),
    loja: String(r.loja || ""),
    preco: Number(r.preco) || 0,
    desconto_pct: r.desconto_pct == null ? null : Number(r.desconto_pct),
    cupom: String(r.cupom || ""),
    imagem_url: String(r.imagem_url || ""),
    url_afiliado: String(r.url_afiliado || ""),
    criado_em: String(r.criado_em || ""),
    jid: String(r.jid || ""),
    grupo: nomes.get(String(r.jid || "")) || "",
    motivo: String(r.motivo || ""),
    atualizado_em: String(r.atualizado_em || ""),
    destinos: [],
  });

  const etapa = (status: StatusNaEsteira, ordem: string) =>
    (
      db
        .prepare(
          `SELECT x.jid, x.oferta_id, x.motivo, x.atualizado_em, o.titulo, o.loja, o.preco, o.desconto_pct, o.cupom,
                  o.imagem_url, o.url_afiliado, o.criado_em
           FROM grupo_esteira x JOIN ofertas o ON o.id = x.oferta_id
           WHERE x.jid IN (${marcadores}) AND x.status = ? ${status === "fila" ? "AND o.status != 'descartada'" : ""}
           ORDER BY ${ordem} LIMIT ?`
        )
        .all(...jids, status, limite) as Array<Record<string, unknown>>
    ).map(base);

  const contar = (status: StatusNaEsteira) =>
    (
      db
        .prepare(
          `SELECT COUNT(*) as n FROM grupo_esteira x JOIN ofertas o ON o.id = x.oferta_id
           WHERE x.jid IN (${marcadores}) AND x.status = ? ${status === "fila" ? "AND o.status != 'descartada'" : ""}`
        )
        .get(...jids, status) as { n: number }
    ).n;

  // Chegaram: as ofertas mais recentes, com o destino de cada uma em cada grupo
  const chegaram = (
    db
      .prepare(
        `SELECT o.id, o.titulo, o.loja, o.preco, o.desconto_pct, o.cupom, o.imagem_url, o.url_afiliado, o.criado_em
         FROM ofertas o WHERE o.exemplo = 0 AND o.status != 'descartada'
         ORDER BY o.criado_em DESC LIMIT ?`
      )
      .all(Math.min(limite, 80)) as Array<Record<string, unknown>>
  ).map(base);
  const destinosDe = db.prepare(
    `SELECT jid, status FROM grupo_esteira WHERE oferta_id = ? AND jid IN (${marcadores})`
  );
  for (const c of chegaram) {
    c.destinos = (destinosDe.all(c.oferta_id, ...jids) as Array<{ jid: string; status: StatusNaEsteira }>).map((d) => ({
      jid: d.jid,
      grupo: nomes.get(d.jid) || "Grupo",
      status: d.status,
    }));
  }
  const totalChegaram = (
    db.prepare("SELECT COUNT(*) as n FROM ofertas WHERE exemplo = 0 AND status != 'descartada'").get() as { n: number }
  ).n;

  return {
    chegaram,
    fila: etapa("fila", "o.criado_em DESC"),
    enviadas: etapa("enviada", "x.atualizado_em DESC"),
    descartadas: etapa("descartada", "x.atualizado_em DESC"),
    total: {
      chegaram: totalChegaram,
      fila: contar("fila"),
      enviadas: contar("enviada"),
      descartadas: contar("descartada"),
    },
  };
}
