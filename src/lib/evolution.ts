const instancia = () => encodeURIComponent(process.env.EVOLUTION_INSTANCE ?? "barbearia");

async function api<T>(metodo: string, caminho: string, corpo?: unknown): Promise<T> {
  const r = await fetch(`${process.env.EVOLUTION_URL}${caminho}`, {
    method: metodo,
    headers: { apikey: process.env.EVOLUTION_API_KEY ?? "", "content-type": "application/json" },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
    signal: AbortSignal.timeout(30_000),
    cache: "no-store",
  });
  if (!r.ok) throw Object.assign(new Error(`Evolution ${metodo} ${caminho}: ${r.status} ${(await r.text()).slice(0, 300)}`), { status: r.status });
  return r.json() as Promise<T>;
}

/** Envia e devolve o id da mensagem no WhatsApp. */
export async function enviarTexto(jid: string, text: string): Promise<string> {
  const delay = Math.min(1000 + text.length * 25, 5000); // mostra "digitando..." por um tempo natural
  const r = await api<{ key: { id: string } }>("POST", `/message/sendText/${instancia()}`, { number: jid, text, delay, linkPreview: false });
  return r.key.id;
}

export async function baixarAudio(waId: string): Promise<Buffer> {
  const r = await api<{ base64: string }>("POST", `/chat/getBase64FromMediaMessage/${instancia()}`, { message: { key: { id: waId } } });
  return Buffer.from(r.base64, "base64");
}

export type Estado = "open" | "connecting" | "close" | "inexistente" | "fora_do_ar";

export async function estado(): Promise<Estado> {
  try {
    const r = await api<{ instance: { state?: Estado } }>("GET", `/instance/connectionState/${instancia()}`);
    return r.instance.state ?? "inexistente";
  } catch (e) {
    return (e as { status?: number }).status === 404 ? "inexistente" : "fora_do_ar";
  }
}

/** Garante a instância e o webhook, e devolve o QR code (imagem em data URL) se ainda não estiver conectada. */
export async function conectar(): Promise<string | null> {
  const webhook = {
    enabled: true, url: process.env.WEBHOOK_URL, byEvents: false, base64: false,
    headers: { "x-webhook-secret": process.env.WEBHOOK_SECRET }, events: ["MESSAGES_UPSERT"],
  };
  if ((await estado()) === "inexistente")
    await api("POST", "/instance/create", {
      instanceName: process.env.EVOLUTION_INSTANCE ?? "barbearia", integration: "WHATSAPP-BAILEYS", qrcode: true, groupsIgnore: true, webhook,
    });
  else await api("POST", `/webhook/set/${instancia()}`, { webhook });
  const r = await api<{ base64?: string }>("GET", `/instance/connect/${instancia()}`);
  return r.base64 ?? null;
}

export async function desconectar(): Promise<void> {
  await api("DELETE", `/instance/logout/${instancia()}`);
}
