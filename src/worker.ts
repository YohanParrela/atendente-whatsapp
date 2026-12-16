import { atender, enviarLembretes, limparAntigas, pendentes } from "./lib/conversas";
import { sql } from "./lib/db";
import { estado } from "./lib/evolution";

// shortcut: um único worker por cliente. Para rodar dois, travar a conversa no banco antes de atender.
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
let rodando = true;
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => (rodando = false));

const emAndamento = new Set<string>();
let proximoMinuto = 0;
console.log("Worker no ar.");

while (rodando) {
  try {
    const conectado = (await estado()) === "open";
    if (conectado)
      for (const jid of await pendentes()) {
        if (emAndamento.has(jid) || emAndamento.size >= 5) continue;
        emAndamento.add(jid);
        atender(jid).catch((e) => console.error("atendimento falhou:", e)).finally(() => emAndamento.delete(jid));
      }
    if (Date.now() >= proximoMinuto) {
      proximoMinuto = Date.now() + 60_000;
      await sql`insert into heartbeat values (1, now()) on conflict (id) do update set worker_at = now()`;
      await limparAntigas();
      if (conectado) await enviarLembretes();
    }
  } catch (e) {
    console.error("worker:", e);
  }
  await dormir(2000);
}
while (emAndamento.size) await dormir(200); // termina o que começou antes de desligar
await sql.end();
