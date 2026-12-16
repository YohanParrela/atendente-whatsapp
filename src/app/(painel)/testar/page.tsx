import Link from "next/link";
import { cliente } from "@config/cliente";
import { meusAgendamentos } from "@/lib/agenda";
import { sql } from "@/lib/db";
import { exigirSessao } from "@/lib/sessao";
import { JID_TESTE } from "@/lib/teste";
import { esvaziarTeste } from "../acoes";
import { Conversa } from "./conversa";

export default async function Testar() {
  await exigirSessao();
  const [mensagens, marcados, [contato]] = await Promise.all([
    sql<{ id: string; role: string; content: string }[]>`select id, role, content from messages where jid = ${JID_TESTE} order by id`,
    meusAgendamentos(JID_TESTE),
    sql`select waiting_reason from conversations where jid = ${JID_TESTE}`,
  ]);

  return (
    <main className="testar">
      <header className="topo">
        <h1>Testar a IA</h1>
        <p>Escreva como se fosse um cliente. Nada é enviado pelo WhatsApp.</p>
      </header>
      <Conversa assistente={cliente.assistente} mensagens={mensagens.map((m) => ({ ...m }))} chamou={contato?.waiting_reason ?? null}>
        {contato && (
          <div className="marcados">
            {marcados.map((m) => (
              <p key={m.id}>
                {m.servico} com {m.barbeiro}, {m.data.slice(8)}/{m.data.slice(5, 7)} às {m.hora}. <Link href={`/?dia=${m.data}`}>Ver na agenda</Link>
              </p>
            ))}
            <form action={esvaziarTeste}><button className="secundario">Limpar teste</button></form>
          </div>
        )}
      </Conversa>
    </main>
  );
}
