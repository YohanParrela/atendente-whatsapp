import { timingSafeEqual } from "node:crypto";
import { receber } from "@/lib/conversas";

export async function POST(req: Request) {
  const recebido = Buffer.from(req.headers.get("x-webhook-secret") ?? "");
  const esperado = Buffer.from(process.env.WEBHOOK_SECRET ?? "");
  if (!esperado.length || recebido.length !== esperado.length || !timingSafeEqual(recebido, esperado)) return new Response(null, { status: 401 });
  // Erro aqui vira 500, e a Evolution tenta de novo sozinha.
  await receber(await req.json());
  return Response.json({ ok: true });
}
