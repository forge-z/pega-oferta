import {
  getConfigOperacao,
  getDb,
  gerarId,
  type Conexao,
  type Marca,
  type Oferta,
} from "./db";
import { formatarMensagemOferta } from "./parser";
import { detectarLoja, linkComTagDoUsuario, linkDeLojaOficial } from "./afiliado";
import { credenciaisShopee } from "./shopee-api";
import { cabecalhosWhatsapp } from "./segredo-interno";

export interface ResultadoDisparo {
  ok: boolean;
  status: "enviado" | "simulado" | "erro" | "bloqueado";
  detalhe: string;
  mensagem: string;
  enviosCriados: number;
}

/** So link oficial de loja vai pro grupo (nunca pagina de agregador ou site qualquer). */
export function linkDeAgregador(url: string | null | undefined): boolean {
  return !linkDeLojaOficial(url);
}

const MSG_SEM_SUA_TAG =
  "O link dessa oferta nao tem a SUA tag de afiliado (ou e um link curto gerado por outra pessoa). Ela foi bloqueada para nao postar sem a sua comissao. Confira suas tags em Afiliados.";

/** Motivo para bloquear o envio, ou null se o link e de loja oficial e tem a sua tag. */
export function motivoBloqueioLink(oferta: Oferta, marca: Marca | undefined): string | null {
  if (linkDeAgregador(oferta.url_afiliado)) return MSG_LINK_AGREGADOR;
  const comTag = linkComTagDoUsuario(oferta.url_afiliado, marca, {
    shopeeApiAtiva: Boolean(credenciaisShopee()),
    urlOriginal: oferta.url_original,
    linkProprio: oferta.link_proprio,
  });
  return comTag ? null : MSG_SEM_SUA_TAG;
}

const MSG_LINK_AGREGADOR =
  "Essa oferta nao tem link oficial de loja (Amazon, Mercado Livre, Shopee ou AliExpress). Ela foi bloqueada para nao postar link sem a sua comissao.";

function dentroDaJanela(inicio: string, fim: string): boolean {
  const agora = new Date();
  const minAtual = agora.getHours() * 60 + agora.getMinutes();
  // "00:30" e "23:00" sao validos: so cai no padrao o que faltar ou nao for numero
  // (com ||, hora 0 virava 23 e minuto 0 virava 59).
  // Parte vazia vira NaN (Number("") seria 0 e "" viraria 00:59).
  const partes = (v: string) => String(v ?? "").split(":").map((p) => (p.trim() === "" ? NaN : Number(p)));
  const valido = (n: number | undefined) => (typeof n === "number" && Number.isFinite(n) ? n : undefined);
  const [hi, mi] = partes(inicio);
  const [hf, mf] = partes(fim);
  const minInicio = (valido(hi) ?? 0) * 60 + (valido(mi) ?? 0);
  const minFim = (valido(hf) ?? 23) * 60 + (valido(mf) ?? 59);
  return minAtual >= minInicio && minAtual <= minFim;
}

function contarEnviosHoje(): number {
  const db = getDb();
  const inicioHoje = new Date();
  inicioHoje.setHours(0, 0, 0, 0);
  const row = db
    .prepare(
      "SELECT COUNT(*) as total FROM envios WHERE status IN ('enviado', 'simulado') AND criado_em >= ?"
    )
    .get(inicioHoje.toISOString()) as { total: number };
  return row.total;
}

async function enviarParaConexao(
  conexao: Conexao,
  mensagem: string,
  imagemUrl: string
): Promise<{ ok: boolean; detalhe: string }> {
  try {
    if (conexao.tipo === "telegram") {
      if (!conexao.token || !conexao.destino) {
        return { ok: false, detalhe: "Token ou Chat ID do Telegram nao configurado." };
      }
      const endpoint = imagemUrl
        ? `https://api.telegram.org/bot${conexao.token}/sendPhoto`
        : `https://api.telegram.org/bot${conexao.token}/sendMessage`;

      const body = imagemUrl
        ? {
            chat_id: conexao.destino,
            photo: imagemUrl,
            caption: mensagem,
            parse_mode: "Markdown",
          }
        : {
            chat_id: conexao.destino,
            text: mensagem,
            parse_mode: "Markdown",
            disable_web_page_preview: false,
          };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as { ok?: boolean; description?: string };
      if (!res.ok || !data.ok) {
        return { ok: false, detalhe: data.description || `Telegram HTTP ${res.status}` };
      }
      return { ok: true, detalhe: "Enviado via Telegram Bot API." };
    }

    if (conexao.tipo === "whatsapp_evolution") {
      if (!conexao.endpoint || !conexao.instancia || !conexao.token || !conexao.destino) {
        return { ok: false, detalhe: "Configure URL, instancia, apikey e grupo na Evolution API." };
      }
      const base = conexao.endpoint.replace(/\/+$/, "");
      const url = imagemUrl ? `${base}/message/sendMedia/${encodeURIComponent(conexao.instancia)}` : `${base}/message/sendText/${encodeURIComponent(conexao.instancia)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: conexao.token,
        },
        body: JSON.stringify(imagemUrl ? { number: conexao.destino, mediatype: "image", media: imagemUrl, caption: mensagem } : { number: conexao.destino, text: mensagem }),
      });
      if (!res.ok) {
        return { ok: false, detalhe: `Evolution API retornou HTTP ${res.status}.` };
      }
      return { ok: true, detalhe: "Enviado via Evolution API." };
    }

    if (conexao.tipo === "whatsapp_zapi") {
      if (!conexao.endpoint || !conexao.destino) {
        return { ok: false, detalhe: "Configure a URL da Z-API e o destino." };
      }
      const res = await fetch(conexao.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(conexao.token ? { "Client-Token": conexao.token } : {}),
        },
        body: JSON.stringify({
          phone: conexao.destino,
          message: mensagem,
        }),
      });
      if (!res.ok) {
        return { ok: false, detalhe: `Z-API retornou HTTP ${res.status}.` };
      }
      return { ok: true, detalhe: "Enviado via Z-API." };
    }

    if (conexao.tipo === "whatsapp_baileys") {
      const base = (conexao.endpoint || process.env.WHATSAPP_URL || "http://127.0.0.1:4320").replace(/\/+$/, "");
      if (!conexao.destino) {
        return { ok: false, detalhe: "Informe o JID do grupo ou numero destino." };
      }
      const res = await fetch(`${base}/enviar`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...cabecalhosWhatsapp(conexao.token),
        },
        body: JSON.stringify({ destino: conexao.destino, texto: mensagem, imagem_url: imagemUrl }),
      });
      if (!res.ok) {
        return { ok: false, detalhe: `Servico Baileys retornou HTTP ${res.status}.` };
      }
      return { ok: true, detalhe: "Enviado via WhatsApp QR (Baileys)." };
    }

    if (conexao.tipo === "webhook") {
      if (!conexao.endpoint) {
        return { ok: false, detalhe: "URL do webhook nao configurada." };
      }
      const res = await fetch(conexao.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(conexao.token ? { Authorization: `Bearer ${conexao.token}` } : {}),
        },
        body: JSON.stringify({
          destino: conexao.destino,
          mensagem,
          imagem_url: imagemUrl,
        }),
      });
      if (!res.ok) {
        return { ok: false, detalhe: `Webhook retornou HTTP ${res.status}.` };
      }
      return { ok: true, detalhe: "Enviado via Webhook." };
    }

    return { ok: false, detalhe: "Tipo de conexao desconhecido." };
  } catch (err) {
    return {
      ok: false,
      detalhe: err instanceof Error ? err.message : "Falha na comunicacao externa.",
    };
  }
}

/**
 * Oferta com o link que vai na mensagem. No Mercado Livre fica o meli.la (link
 * oficial da loja; encurtar por fora feriria a clausula 1.8). Nas demais lojas a
 * URL com a tag e trocada pelo nosso dominio curto, que conta o clique.
 */
function ofertaParaMensagem(oferta: Oferta): Oferta {
  // O grupo recebe o link da PROPRIA loja: Amazon e Shopee diretos (ja com a tag da
  // marca) e o Mercado Livre no meli.la oficial. Link do app nao vai mais para o grupo.
  return oferta;
}

export async function dispararOferta(
  ofertaId: string,
  ignorarTravas = false
): Promise<ResultadoDisparo> {
  const db = getDb();
  const oferta = db
    .prepare("SELECT * FROM ofertas WHERE id = ?")
    .get(ofertaId) as Oferta | undefined;
  if (!oferta) {
    return {
      ok: false,
      status: "erro",
      detalhe: "Oferta nao encontrada.",
      mensagem: "",
      enviosCriados: 0,
    };
  }

  const marca = db
    .prepare("SELECT * FROM marcas WHERE id = ?")
    .get(oferta.marca_id) as Marca | undefined;
  if (!marca) {
    return {
      ok: false,
      status: "erro",
      detalhe: "Marca nao encontrada.",
      mensagem: "",
      enviosCriados: 0,
    };
  }

  const cfg = getConfigOperacao();
  const mensagem = formatarMensagemOferta(ofertaParaMensagem(oferta), marca.template_mensagem);
  const bloqueioLink = motivoBloqueioLink(oferta, marca);
  if (bloqueioLink) {
    return { ok: false, status: "erro", detalhe: bloqueioLink, mensagem, enviosCriados: 0 };
  }

  // Travas de seguranca (anti-ban)
  if (!ignorarTravas && !cfg.modo_teste) {
    const bloqueio = checarTravas(oferta.id, mensagem);
    if (bloqueio) return bloqueio;
  }
  const conexoes = db
    .prepare("SELECT * FROM conexoes WHERE marca_id = ? AND ativa = 1")
    .all(marca.id) as unknown as Conexao[];

  if (!cfg.modo_teste && conexoes.length === 0) {
    return {
      ok: false,
      status: "erro",
      detalhe: "Nenhum destino: escolha os grupos do WhatsApp na Esteira ou cadastre uma conexao.",
      mensagem,
      enviosCriados: 0,
    };
  }

  if (cfg.modo_teste) {
    const destino = conexoes[0]?.destino || "simulacao-local";
    const canal = conexoes[0]?.tipo || "simulacao";
    const detalhe = cfg.modo_teste
      ? "Modo teste ativo — mensagem gerada e registrada sem disparar para grupos."
      : "Nenhuma conexao ativa vinculada a esta marca.";

    db.prepare(
      "INSERT INTO envios (id, oferta_id, conexao_id, canal, destino, status, detalhe, mensagem, criado_em) VALUES (?, ?, ?, ?, ?, 'simulado', ?, ?, ?)"
    ).run(
      gerarId("env"),
      oferta.id,
      conexoes[0]?.id || null,
      canal,
      destino,
      detalhe,
      mensagem,
      new Date().toISOString()
    );

    db.prepare("UPDATE ofertas SET status = 'enviada', enviada_em = ? WHERE id = ?").run(
      new Date().toISOString(),
      oferta.id
    );

    return {
      ok: true,
      status: "simulado",
      detalhe,
      mensagem,
      enviosCriados: 1,
    };
  }

  let sucessos = 0;
  let ultimoDetalhe = "";

  for (const cnx of conexoes) {
    const r = await enviarParaConexao(cnx, mensagem, oferta.imagem_url);
    db.prepare(
      "INSERT INTO envios (id, oferta_id, conexao_id, canal, destino, status, detalhe, mensagem, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(
      gerarId("env"),
      oferta.id,
      cnx.id,
      cnx.tipo,
      cnx.destino || cnx.nome,
      r.ok ? "enviado" : "erro",
      r.detalhe,
      mensagem,
      new Date().toISOString()
    );
    if (r.ok) sucessos++;
    ultimoDetalhe = r.detalhe;
  }

  if (sucessos > 0) {
    db.prepare("UPDATE ofertas SET status = 'enviada', enviada_em = ? WHERE id = ?").run(
      new Date().toISOString(),
      oferta.id
    );
  }

  return {
    ok: sucessos > 0,
    status: sucessos > 0 ? "enviado" : "erro",
    detalhe:
      sucessos > 0
        ? `Enviada para ${sucessos} de ${conexoes.length} conexao(oes).`
        : ultimoDetalhe || "Falha ao enviar para as conexoes.",
    mensagem,
    enviosCriados: conexoes.length,
  };
}

/** Trava anti-ban (limite diario + janela de horario). Devolve o bloqueio ou null se pode enviar. */
function checarTravas(ofertaId: string, mensagem: string): ResultadoDisparo | null {
  const db = getDb();
  const cfg = getConfigOperacao();
  /**
   * registrar=false para bloqueio previsivel (janela de horario): a fila tenta a
   * cada ~5 min e gravar linha a cada tentativa enchia a tabela envios de ruido
   * (mais de 600 linhas numa noite) e sujava a contagem de envios do dia.
   */
  const bloquear = (destino: string, detalhe: string, registrar = true): ResultadoDisparo => {
    if (!registrar) return { ok: false, status: "bloqueado", detalhe, mensagem, enviosCriados: 0 };
    db.prepare(
      "INSERT INTO envios (id, oferta_id, conexao_id, canal, destino, status, detalhe, mensagem, criado_em) VALUES (?, ?, NULL, 'sistema', ?, 'bloqueado', ?, ?, ?)"
    ).run(gerarId("env"), ofertaId, destino, detalhe, mensagem, new Date().toISOString());
    return { ok: false, status: "bloqueado", detalhe, mensagem, enviosCriados: 1 };
  };
  if (contarEnviosHoje() >= cfg.limite_diario) {
    return bloquear("limite", `Limite diario de ${cfg.limite_diario} envios atingido.`);
  }
  if (!dentroDaJanela(cfg.horario_inicio, cfg.horario_fim)) {
    return bloquear("horario", `Fora da janela de envio (${cfg.horario_inicio}–${cfg.horario_fim}).`, false);
  }
  return null;
}

const WA_URL = (process.env.WHATSAPP_URL || "http://127.0.0.1:4320").replace(/\/+$/, "");
const enviosGrupoRecentes = new Map<string, number>();

export interface ResultadoDisparoGrupos {
  ok: boolean;
  status: "enviado" | "erro" | "bloqueado";
  detalhe: string;
  enviados: number;
  total: number;
  mensagem: string;
  imagem_url: string;
  resultados: { destino: string; ok: boolean; erro?: string; ignorado_duplicado?: boolean }[];
}

/** Posta a oferta direto nos grupos do WhatsApp (QR/Baileys). Usado pelo botao da Esteira e pelo Piloto. */
export async function dispararOfertaEmGrupos(
  ofertaId: string,
  destinosBrutos: string[],
  opcoes: { instancia?: string; mensagemCustom?: string; ignorarTravas?: boolean } = {}
): Promise<ResultadoDisparoGrupos | null> {
  const db = getDb();
  const oferta = db.prepare("SELECT * FROM ofertas WHERE id = ?").get(ofertaId) as Oferta | undefined;
  if (!oferta) return null;
  const marca = db.prepare("SELECT * FROM marcas WHERE id = ?").get(oferta.marca_id) as Marca | undefined;
  const templatePadrao =
    marca?.template_mensagem || "🔥 *{{titulo}}*\n\n💰 {{bloco_preco}}\n{{bloco_cupom}}\n\n🛒 {{link}}";
  const mensagem = opcoes.mensagemCustom?.trim() || formatarMensagemOferta(ofertaParaMensagem(oferta), templatePadrao);
  const destinos = Array.from(new Set(destinosBrutos.map((d) => d.trim()).filter(Boolean)));
  const base = {
    mensagem,
    imagem_url: oferta.imagem_url || "",
    total: destinos.length,
  };
  const bloqueioLink = motivoBloqueioLink(oferta, marca);
  if (bloqueioLink) {
    return { ...base, ok: false, status: "erro", detalhe: bloqueioLink, enviados: 0, resultados: [] };
  }

  if (!opcoes.ignorarTravas) {
    const bloqueio = checarTravas(oferta.id, mensagem);
    if (bloqueio) return { ...base, ok: false, status: "bloqueado", detalhe: bloqueio.detalhe, enviados: 0, resultados: [] };
  }

  const agora = Date.now();
  const resultados: ResultadoDisparoGrupos["resultados"] = [];
  for (const destino of destinos) {
    const chave = `${oferta.id}::${destino}`;
    if (agora - (enviosGrupoRecentes.get(chave) || 0) < 8000) {
      resultados.push({ destino, ok: true, ignorado_duplicado: true });
      continue;
    }
    enviosGrupoRecentes.set(chave, agora);
    try {
      const res = await fetch(`${WA_URL}/enviar`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...cabecalhosWhatsapp() },
        body: JSON.stringify({
          destino,
          texto: mensagem,
          ...(opcoes.instancia ? { instancia: opcoes.instancia } : {}),
          ...(oferta.imagem_url ? { imagem_url: oferta.imagem_url } : {}),
        }),
      });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; erro?: string };
      const ok = Boolean(res.ok && d.ok);
      resultados.push({ destino, ok, erro: d.erro });
      db.prepare(
        "INSERT INTO envios (id, oferta_id, conexao_id, canal, destino, status, detalhe, mensagem, criado_em) VALUES (?, ?, NULL, 'whatsapp_baileys', ?, ?, ?, ?, ?)"
      ).run(
        gerarId("env"),
        oferta.id,
        destino,
        ok ? "enviado" : "erro",
        ok ? "Enviado direto para grupo via WhatsApp QR." : d.erro || "Falha no envio.",
        mensagem,
        new Date().toISOString()
      );
    } catch (e) {
      enviosGrupoRecentes.delete(chave);
      resultados.push({
        destino,
        ok: false,
        erro: "WhatsApp nao respondeu. Ele esta conectado? (rode npm run tudo)",
      });
    }
  }

  const enviados = resultados.filter((r) => r.ok && !r.ignorado_duplicado).length;
  if (enviados > 0) {
    db.prepare("UPDATE ofertas SET status = 'enviada', enviada_em = ? WHERE id = ?").run(
      new Date().toISOString(),
      oferta.id
    );
  }
  const primeiroErro = resultados.find((r) => !r.ok)?.erro;
  return {
    ...base,
    ok: resultados.some((r) => r.ok),
    status: enviados > 0 ? "enviado" : "erro",
    detalhe:
      enviados > 0
        ? `Enviada em ${enviados} de ${destinos.length} grupo(s).`
        : primeiroErro || "WhatsApp nao respondeu. Ele esta conectado?",
    enviados,
    resultados,
  };
}
