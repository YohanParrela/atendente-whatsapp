import { sql } from "@/lib/db";
import { estado } from "@/lib/evolution";

export const dynamic = "force-dynamic";

/** Para o monitor externo: responde 503 se algo impedir o atendimento. */
export async function GET() {
  const [whatsapp, worker] = await Promise.all([
    estado().then((e) => e === "open"),
    sql`select worker_at > now() - interval '3 minutes' as ok from heartbeat`.then((r) => Boolean(r[0]?.ok)).catch(() => false),
  ]);
  return Response.json({ whatsapp, worker }, { status: whatsapp && worker ? 200 : 503 });
}
