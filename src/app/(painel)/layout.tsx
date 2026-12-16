import { sql } from "@/lib/db";
import { estado } from "@/lib/evolution";
import { exigirSessao } from "@/lib/sessao";
import { Abas } from "./abas";

export default async function Layout({ children }: { children: React.ReactNode }) {
  await exigirSessao();
  const [situacao, [{ n }]] = await Promise.all([estado(), sql`select count(*)::int as n from conversations where waiting_since is not null and not ignored`]);
  return (
    <>
      {children}
      <Abas esperando={n} desconectado={situacao !== "open"} />
    </>
  );
}
