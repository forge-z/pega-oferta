import fs from "node:fs";
import path from "node:path";

const raiz = process.env.PEGA_RAIZ || "/app";
const appUrl = (process.env.APP_URL || `http://127.0.0.1:${process.env.PORT || 3000}`).replace(/\/+$/, "");

function segredo() {
  const doEnv = (process.env.PEGA_SEGREDO_INTERNO || "").trim();
  if (doEnv) return doEnv;
  try {
    const lido = fs.readFileSync(path.join(raiz, "dados", "segredo-interno"), "utf8").trim();
    if (lido) return lido;
  } catch {}
  return "";
}

let ocupado = false;
async function rodar() {
  if (ocupado) return;
  ocupado = true;
  try {
    const s = segredo();
    const res = await fetch(`${appUrl}/api/fontes/coletar`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(s ? { "x-pega-segredo": s } : {}) },
      body: JSON.stringify({ automatico: true }),
    });
    if (res.ok) {
      const out = await res.json().catch(() => ({}));
      if (out?.novas > 0) console.log(`[coletor-20s] +${out.novas} novas ofertas`);
    }
  } catch {} finally {
    ocupado = false;
  }
}
setTimeout(rodar, 6000);
setInterval(rodar, 20000);
