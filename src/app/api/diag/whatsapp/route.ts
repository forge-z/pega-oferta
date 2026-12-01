import { NextResponse } from "next/server";
import { conferirSegredoDiag } from "@/lib/segredo-interno";
import { cabecalhosWhatsapp } from "@/lib/segredo-interno";
import { enviarWhatsApp, openwaConfigurado, openwaConf } from "@/lib/zap";

export const dynamic = "force-dynamic";

/**
 * Ponte para o servico de WhatsApp do app (Baileys interno).
 * GET  ?acao=status              -> estado real da sessao
 * POST ?acao=conectar            -> inicia o socket e devolve o QR (data URL)
 * POST ?acao=desconectar         -> encerra a sessao
 *
 * Existe porque o QR nao aparece sozinho: a sessao precisa receber /conectar.
 */
async function chamar(acao: string, metodo: "GET" | "POST") {
  const base = (process.env.WHATSAPP_URL || "http://127.0.0.1:4320").replace(/\/+$/, "");
  const rota = acao === "status" ? "/status" : acao === "conectar" ? "/conectar" : "/desconectar";
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 30000);
  try {
    const r = await fetch(`${base}${rota}`, {
      method: metodo,
      headers: { ...cabecalhosWhatsapp(), "Content-Type": "application/json" },
      body: metodo === "POST" ? "{}" : undefined,
      signal: ctrl.signal,
    });
    const texto = await r.text();
    let corpo: unknown = texto;
    try {
      corpo = JSON.parse(texto);
    } catch {}
    return { http: r.status, corpo };
  } catch (e) {
    return { http: 0, erro: String(e).slice(0, 160) };
  } finally {
    clearTimeout(t);
  }
}

/** Resolve o nome e tenta conectar, com prazo maior: separa DNS de firewall. */
async function dns(url: URL) {
  const nome = url.searchParams.get("nome") || "openwa.forgez.me";
  const saida: Record<string, unknown> = { nome };
  try {
    const dnsMod = await import("node:dns/promises");
    saida.enderecos = (await dnsMod.lookup(nome, { all: true })).map((a) => `${a.address}/${a.family}`);
  } catch (e) {
    saida.erro_dns = String(e).slice(0, 120);
  }
  for (const alvo of [`https://${nome}`, `http://${nome}`]) {
    const t0 = Date.now();
    try {
      const r = await fetch(`${alvo}/api/health`, { signal: AbortSignal.timeout(30_000) });
      saida[alvo] = `HTTP ${r.status} em ${Date.now() - t0}ms`;
    } catch (e) {
      const c = (e as { cause?: { code?: string; message?: string } }).cause;
      saida[alvo] = `falhou em ${Date.now() - t0}ms: ${c?.code || c?.message || String(e).slice(0, 80)}`;
    }
  }
  return saida;
}

/** Testa candidatos de endereco interno do OpenWA (a rede do app). */
async function probe(url: URL) {
  const alvos =
    url.searchParams.get("urls")?.split(",") ||
    [
      "http://openwa:3000",
      "http://openwa:3001",
      "http://openwa:8000",
      "http://openwa:8080",
      "http://openwa:4320",
      "http://100.122.165.37:3000",
      "https://openwa.forgez.me",
    ];
  const saida: Array<{ alvo: string; status: number | string; causa?: string }> = [];
  for (const alvo of alvos) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 5000);
      const r = await fetch(`${alvo.replace(/\/+$/, "")}/api/health`, { signal: ctrl.signal });
      clearTimeout(t);
      saida.push({ alvo, status: r.status });
    } catch (e) {
      const causa = (e as { cause?: { message?: string; code?: string } }).cause;
      saida.push({ alvo, status: "erro", causa: causa?.code || causa?.message || String(e).slice(0, 80) });
    }
  }
  return { alvos: saida };
}

/** Prova o caminho de envio de verdade (usa o mesmo adaptador do disparo). */
async function teste(url: URL) {
  const destino = url.searchParams.get("destino") || "554792441061@c.us";
  const texto = url.searchParams.get("texto") || "teste interno do canal de envio (ignore)";
  const env = await enviarWhatsApp({ destino, texto });
  return {
    openwa_configurado: openwaConfigurado(),
    openwa_sessao: openwaConf()?.sessao ?? null,
    destino,
    ...env,
  };
}

export async function GET(req: Request) {
  const auth = conferirSegredoDiag(req.headers);
  if (!auth.ok) return NextResponse.json({ erro: auth.erro }, { status: auth.status });
  const url = new URL(req.url);
  const acao = url.searchParams.get("acao") || "status";
  if (acao === "dns") return NextResponse.json(await dns(url));
  if (acao === "probe") return NextResponse.json(await probe(url));
  if (acao === "teste") return NextResponse.json(await teste(url));
  const r = await chamar(acao, "GET");
  return NextResponse.json(r);
}

export async function POST(req: Request) {
  const auth = conferirSegredoDiag(req.headers);
  if (!auth.ok) return NextResponse.json({ erro: auth.erro }, { status: auth.status });
  const acao = new URL(req.url).searchParams.get("acao") || "conectar";
  const r = await chamar(acao, "POST");
  return NextResponse.json(r);
}
