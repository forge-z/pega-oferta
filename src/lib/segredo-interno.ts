import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * Segredo aleatorio gerado na primeira execucao e guardado em dados/segredo-interno.
 * So os processos desta maquina (painel, coletor e servico do WhatsApp) leem esse arquivo,
 * entao ele autentica as chamadas entre eles. Nunca vai para o navegador.
 */
export const CABECALHO_INTERNO = "x-pega-segredo";

let cache: string | null = null;

function dirDados(): string {
  return process.env.PEGA_DADOS_DIR?.trim() || path.join(process.cwd(), "dados");
}

export function segredoInterno(): string {
  if (cache) return cache;
  const doEnv = (process.env.PEGA_SEGREDO_INTERNO || "").trim();
  if (doEnv) return (cache = doEnv);

  const dir = dirDados();
  fs.mkdirSync(dir, { recursive: true });
  const arquivo = path.join(dir, "segredo-interno");

  for (let tentativa = 0; tentativa < 5; tentativa++) {
    try {
      const lido = fs.readFileSync(arquivo, "utf8").trim();
      if (lido) return (cache = lido);
    } catch {
      /* ainda nao existe */
    }
    // Cria de forma atomica: escreve num temporario e "linka". Se outro processo criou antes, le o dele.
    const novo = crypto.randomBytes(32).toString("hex");
    const tmp = `${arquivo}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(tmp, novo, { mode: 0o600 });
      fs.linkSync(tmp, arquivo);
      return (cache = novo);
    } catch {
      /* outro processo ganhou a corrida: tenta ler de novo */
    } finally {
      try {
        fs.unlinkSync(tmp);
      } catch {
        /* ja removido */
      }
    }
  }
  throw new Error(`Nao foi possivel ler nem criar ${arquivo}.`);
}

/** Token do servico local do WhatsApp: WHATSAPP_TOKEN se definido, senao o segredo interno. */
export function tokenWhatsapp(): string {
  return (process.env.WHATSAPP_TOKEN || "").trim() || segredoInterno();
}

/** Cabecalhos para chamar o servico local do WhatsApp (porta 4320). */
export function cabecalhosWhatsapp(tokenConexao?: string | null): Record<string, string> {
  return { "x-whatsapp-token": (tokenConexao || "").trim() || tokenWhatsapp() };
}

export function iguaisSemVazarTempo(a: string, b: string): boolean {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb) && a.length === b.length;
}

export function ehChamadaInterna(headers: Headers): boolean {
  const recebido = headers.get(CABECALHO_INTERNO) || "";
  return Boolean(recebido) && iguaisSemVazarTempo(recebido, segredoInterno());
}

/**
 * Rotas /api/diag/*: segredo proprio (DIAG_SECRET), separado do ML_AFFILIATE_SECRET,
 * conferido em tempo constante. Vale alem do login exigido pelo middleware.
 */
export function conferirSegredoDiag(
  headers: Headers
): { ok: true } | { ok: false; status: number; erro: string } {
  const esperado = (process.env.DIAG_SECRET || "").trim();
  if (!esperado) return { ok: false, status: 503, erro: "DIAG_SECRET nao configurado" };
  const recebido = headers.get("x-diag-secret") || "";
  if (!recebido || !iguaisSemVazarTempo(recebido, esperado)) {
    return { ok: false, status: 401, erro: "nao autorizado" };
  }
  return { ok: true };
}

/** Prefixo dos segredos mascarados que a API devolve. Valor com esse prefixo = "nao mudou". */
export const PREFIXO_MASCARA = "••••";

/** Mostra so o final do segredo (ex.: ••••a1b2). Vazio continua vazio. */
export function mascararSegredo(valor: string | null | undefined): string {
  const v = (valor || "").trim();
  if (!v) return "";
  return `${PREFIXO_MASCARA}${v.length > 8 ? v.slice(-4) : ""}`;
}

export function ehMascara(valor: unknown): boolean {
  return typeof valor === "string" && valor.startsWith(PREFIXO_MASCARA);
}
