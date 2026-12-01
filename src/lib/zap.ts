import { cabecalhosWhatsapp } from "./segredo-interno";

/**
 * Canal de envio do WhatsApp. O app tem dois caminhos:
 *
 * - **OpenWA** (preferido quando configurado): servico externo, sessao ja
 *   pareada, API REST propria. Basta OPENWA_URL, OPENWA_API_KEY e
 *   OPENWA_SESSION no ambiente.
 * - **Baileys interno**: o servico em WHATSAPP_URL, que depende de pareamento
 *   por QR dentro do proprio app.
 *
 * O adaptador existe para que a esteira nao saiba de qual motor se trata: o
 * disparador pede um envio e recebe ok/erro, igual nos dois casos.
 */
export interface EnvioZap {
  ok: boolean;
  erro?: string;
  canal: "openwa" | "whatsapp_baileys";
  detalhe: string;
}

export function openwaConf() {
  const url = (process.env.OPENWA_URL || "").replace(/\/+$/, "");
  const chave = process.env.OPENWA_API_KEY || "";
  const sessao = process.env.OPENWA_SESSION || "";
  return url && chave && sessao ? { url, chave, sessao } : null;
}

export function openwaConfigurado() {
  return openwaConf() !== null;
}

async function enviarOpenWA(
  ow: { url: string; chave: string; sessao: string },
  p: { destino: string; texto: string; imagemUrl?: string | null },
): Promise<EnvioZap> {
  const rota = p.imagemUrl ? "send-image" : "send-text";
  const corpo = p.imagemUrl
    ? { chatId: p.destino, url: p.imagemUrl, caption: p.texto }
    : { chatId: p.destino, text: p.texto, linkPreview: true };
  try {
    const res = await fetch(`${ow.url}/api/sessions/${ow.sessao}/messages/${rota}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${ow.chave}`, "Content-Type": "application/json" },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(45_000),
    });
    const txt = await res.text();
    let d: { messageId?: string; message?: string } = {};
    try {
      d = JSON.parse(txt) as typeof d;
    } catch {
      /* resposta nao-JSON: o status ja diz o suficiente */
    }
    if (!res.ok || !d.messageId) {
      return {
        ok: false,
        canal: "openwa",
        erro: d.message || `HTTP ${res.status}`,
        detalhe: `OpenWA HTTP ${res.status}: ${(d.message || txt).slice(0, 120)}`,
      };
    }
    return { ok: true, canal: "openwa", detalhe: "Enviado via OpenWA." };
  } catch (e) {
    const causa = (e as { cause?: { message?: string; code?: string } }).cause;
    const motivo = causa?.code || causa?.message || String(e).slice(0, 120);
    return { ok: false, canal: "openwa", erro: motivo, detalhe: `OpenWA inacessivel: ${motivo}` };
  }
}

async function enviarBaileys(p: {
  destino: string;
  texto: string;
  imagemUrl?: string | null;
  endpoint?: string | null;
  token?: string | null;
}): Promise<EnvioZap> {
  const base = (p.endpoint || process.env.WHATSAPP_URL || "http://127.0.0.1:4320").replace(/\/+$/, "");
  try {
    const res = await fetch(`${base}/enviar`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...cabecalhosWhatsapp(p.token) },
      body: JSON.stringify({ destino: p.destino, texto: p.texto, imagem_url: p.imagemUrl || undefined }),
      signal: AbortSignal.timeout(45_000),
    });
    const d = (await res.json().catch(() => ({}))) as { ok?: boolean; erro?: string };
    const ok = Boolean(res.ok && d.ok);
    return {
      ok,
      canal: "whatsapp_baileys",
      erro: ok ? undefined : d.erro || `HTTP ${res.status}`,
      detalhe: ok ? "Enviado via WhatsApp QR (Baileys)." : d.erro || `Falha no envio (HTTP ${res.status}).`,
    };
  } catch (e) {
    const causa = (e as { cause?: { message?: string; code?: string } }).cause;
    const motivo = causa?.code || causa?.message || String(e).slice(0, 120);
    return { ok: false, canal: "whatsapp_baileys", erro: motivo, detalhe: `Servico Baileys inacessivel: ${motivo}` };
  }
}

/**
 * Envia pelo canal disponivel. O OpenWA tem preferencia quando configurado, mas
 * uma falha dele NAO pode derrubar o envio: cai para o Baileys na mesma chamada.
 * (Foi o que travou a fila por uma hora: OpenWA inalcancavel do container,
 * Baileys conectado, e o adaptador morria no primeiro.)
 */
/**
 * Disjuntor do OpenWA. Enquanto o servico estiver inalcancavel do container, cada
 * oferta gastava 1 tentativa (e uma linha de erro) antes de cair no Baileys. Uma
 * falha de conexao tira o OpenWA da rotacao por 10 min e o envio vai direto ao
 * Baileys; o primeiro envio depois do prazo testa de novo.
 */
let openwaQuarentenaAte = 0;
const OPENWA_QUARENTENA_MS = 10 * 60_000;

export function openwaEmQuarentena(): boolean {
  return Date.now() < openwaQuarentenaAte;
}

export async function enviarWhatsApp(p: {
  destino: string;
  texto: string;
  imagemUrl?: string | null;
  /** Endpoint/token da conexao cadastrada; sem eles usa o ambiente. */
  endpoint?: string | null;
  token?: string | null;
}): Promise<EnvioZap> {
  const ow = openwaConf();
  if (ow && !p.endpoint && !openwaEmQuarentena()) {
    const viaOpenwa = await enviarOpenWA(ow, p);
    if (viaOpenwa.ok) return viaOpenwa;
    // Falha de rede/servico: nao insiste nas proximas ofertas por 10 min.
    if (/inacessivel|ECONN|ENOTFOUND|UND_ERR|aborted/i.test(`${viaOpenwa.erro} ${viaOpenwa.detalhe}`)) {
      openwaQuarentenaAte = Date.now() + OPENWA_QUARENTENA_MS;
    }
    const viaBaileys = await enviarBaileys(p);
    if (viaBaileys.ok) {
      return { ...viaBaileys, detalhe: `${viaBaileys.detalhe} (OpenWA falhou: ${viaOpenwa.erro})` };
    }
    return {
      ...viaBaileys,
      erro: `OpenWA: ${viaOpenwa.erro} | Baileys: ${viaBaileys.erro}`,
      detalhe: `Nenhum canal entregou. OpenWA: ${viaOpenwa.erro}; Baileys: ${viaBaileys.detalhe}`,
    };
  }
  return enviarBaileys(p);
}
