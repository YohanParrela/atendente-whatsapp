import { responder, type Fala } from "./ai";
import { sql } from "./db";

/** Contato fictício da aba Testar. Não é um endereço de WhatsApp, então nenhuma mensagem real cai nele. */
export const JID_TESTE = "teste";

/** O cliente de teste fala, a IA responde. Nada passa pelo WhatsApp. Lança erro se a IA falhar. */
export async function falarNoTeste(texto: string): Promise<void> {
  // Ignorado = o worker e os lembretes nunca enviam nada para este contato.
  await sql`insert into conversations ${sql({ jid: JID_TESTE, ignored: true })} on conflict (jid) do nothing`;
  const historico = await sql<Fala[]>`
    select role, content from (select * from messages where jid = ${JID_TESTE} order by id desc limit 29) t order by id`;
  const r = await responder([...historico, { role: "cliente", content: texto }], { jid: JID_TESTE, nome: null });
  await sql.begin(async (tx) => {
    await tx`insert into messages ${tx([
      { jid: JID_TESTE, role: "cliente", content: texto },
      { jid: JID_TESTE, role: "ia", content: r.texto },
    ])}`;
    // Sem waiting_since: ninguém está esperando de verdade, só a aba Testar mostra o motivo.
    await tx`update conversations set waiting_reason = ${r.chamarBarbeiro} where jid = ${JID_TESTE}`;
  });
}

/** Apaga a conversa de teste e os horários que ela marcou, liberando as vagas. */
export async function limparTeste(): Promise<void> {
  await sql.begin(async (tx) => {
    await tx`delete from appointments where jid = ${JID_TESTE}`;
    await tx`delete from conversations where jid = ${JID_TESTE}`; // as mensagens vão junto
  });
}
