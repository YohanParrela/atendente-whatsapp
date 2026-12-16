import { local } from "@/lib/agenda";
import { sql } from "@/lib/db";
import { exigirSessao } from "@/lib/sessao";
import { JID_TESTE } from "@/lib/teste";
import { Atualizar } from "../../atualizar";
import { mudarConversa } from "../acoes";

const QUEM: Record<string, string> = { cliente: "Cliente", ia: "IA", barbeiro: "Você" };

function Botao({ jid, oque, children }: { jid: string; oque: string; children: string }) {
  return (
    <form action={mudarConversa}>
      <input type="hidden" name="jid" value={jid} />
      <input type="hidden" name="oque" value={oque} />
      <button className="secundario">{children}</button>
    </form>
  );
}

export default async function Conversas() {
  await exigirSessao();
  const lista = await sql`
    select c.*, coalesce(c.paused_until > now(), false) as pausada, (
      select json_agg(t order by t.id) from (
        select id, role, content, created_at from messages where jid = c.jid order by id desc limit 15) t
    ) as mensagens
    from conversations c left join lateral (select max(created_at) as ultima from messages where jid = c.jid) m on true
    where c.jid <> ${JID_TESTE}
    order by c.ignored, c.waiting_since nulls last, m.ultima desc nulls last limit 50`;

  return (
    <main>
      <Atualizar segundos={10} />
      <header className="topo"><h1>Conversas</h1></header>
      {lista.length === 0 && <p className="vazio">Quando alguém chamar no WhatsApp, a conversa aparece aqui.</p>}
      <ul className="conversas">
        {lista.map((c) => {
          const fone = c.jid.endsWith("@s.whatsapp.net") ? c.jid.split("@")[0] : null;
          const ultima = c.mensagens?.at(-1);
          const situacao = c.ignored ? "A IA não responde este contato" : c.waiting_since ? c.waiting_reason
            : c.pausada ? `Com você até ${local(c.paused_until).hora}` : "A IA está atendendo";
          return (
            <li key={c.jid} className={c.waiting_since && !c.ignored ? "esperando" : undefined}>
              <details>
                <summary>
                  <b>{c.name ?? (fone ? `+${fone}` : "Contato")}</b>
                  <span className="situacao">{situacao}</span>
                  {ultima && <span className="previa">{QUEM[ultima.role]}: {ultima.content ?? "[áudio]"}</span>}
                </summary>
                <ol className="mensagens">
                  {(c.mensagens ?? []).map((m: { id: number; role: string; content: string | null; created_at: string }) => (
                    <li key={m.id} className={m.role}><span>{QUEM[m.role]}, {local(new Date(m.created_at)).hora}</span>{m.content ?? "[áudio]"}</li>
                  ))}
                </ol>
                <div className="botoes">
                  {fone && <a className="principal" href={`https://wa.me/${fone}`} target="_blank" rel="noreferrer">Responder no WhatsApp</a>}
                  {c.ignored ? <Botao jid={c.jid} oque="atender">Deixar a IA responder</Botao> : (
                    <>
                      {c.pausada || c.waiting_since ? <Botao jid={c.jid} oque="devolver">Devolver para a IA</Botao> : <Botao jid={c.jid} oque="assumir">Pausar a IA por 2 horas</Botao>}
                      <Botao jid={c.jid} oque="ignorar">Nunca responder este contato</Botao>
                    </>
                  )}
                </div>
              </details>
            </li>
          );
        })}
      </ul>
    </main>
  );
}
