"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { agendar, ATRASOS, bloquear, removerDaAgenda } from "@/lib/agenda";
import { avisarAtraso } from "@/lib/conversas";
import { sql } from "@/lib/db";
import { desconectar, estado } from "@/lib/evolution";
import { exigirSessao } from "@/lib/sessao";
import { falarNoTeste, limparTeste } from "@/lib/teste";

const txt = (d: FormData, nome: string) => String(d.get(nome) ?? "").trim();
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const HORA = /^\d{2}:\d{2}$/;

export async function marcar(d: FormData) {
  await exigirSessao();
  const data = txt(d, "data"), hora = txt(d, "hora");
  if (!DATA.test(data) || !HORA.test(hora)) redirect("/");
  const r = await agendar({ servicoId: txt(d, "servico"), barbeiroId: txt(d, "barbeiro"), data, hora, nome: txt(d, "nome") || "Cliente", jid: null, manual: true });
  redirect(`/?dia=${data}${r.ok ? "" : "&abrir=marcar&erro=ocupado"}`);
}

export async function fechar(d: FormData) {
  await exigirSessao();
  const data = txt(d, "data"), inicio = txt(d, "inicio"), fim = txt(d, "fim");
  if (!DATA.test(data) || !HORA.test(inicio) || !HORA.test(fim)) redirect("/");
  if (fim <= inicio) redirect(`/?dia=${data}&abrir=bloquear&erro=ordem`);
  const ok = await bloquear({ barbeiroId: txt(d, "barbeiro"), data, inicio, fim });
  redirect(`/?dia=${data}${ok ? "" : "&abrir=bloquear&erro=ocupado"}`);
}

export async function remover(d: FormData) {
  await exigirSessao();
  await removerDaAgenda(Number(d.get("id")));
  redirect(`/?dia=${encodeURIComponent(txt(d, "data"))}`);
}

export async function enviarAtraso(d: FormData) {
  await exigirSessao();
  const barbeiro = txt(d, "barbeiro"), minutos = Number(txt(d, "min"));
  if (!ATRASOS.includes(minutos)) redirect("/");
  const voltar = `/?abrir=atraso&barbeiro=${encodeURIComponent(barbeiro)}&min=${minutos}`;
  if ((await estado()) !== "open") redirect(`${voltar}&erro=whatsapp`);
  const falhas = await avisarAtraso(barbeiro, minutos, d.getAll("visto").map(Number));
  redirect(`${voltar}${falhas ? "&erro=envio" : ""}`);
}

export async function mudarConversa(d: FormData) {
  await exigirSessao();
  const jid = txt(d, "jid");
  const oque = txt(d, "oque");
  if (oque === "assumir") await sql`update conversations set paused_until = now() + interval '2 hours', waiting_since = null, waiting_reason = null where jid = ${jid}`;
  if (oque === "devolver") await sql`update conversations set paused_until = null, waiting_since = null, waiting_reason = null where jid = ${jid}`;
  if (oque === "ignorar") {
    await sql`update conversations set ignored = true, waiting_since = null, waiting_reason = null where jid = ${jid}`;
    await sql`delete from messages where jid = ${jid}`;
  }
  if (oque === "atender") await sql`update conversations set ignored = false where jid = ${jid}`;
  revalidatePath("/conversas");
}

/** Devolve false se a IA falhar, para a tela oferecer uma nova tentativa. */
export async function conversarNoTeste(fala: string): Promise<boolean> {
  await exigirSessao();
  const texto = String(fala).trim().slice(0, 1000);
  if (!texto) return false;
  try {
    await falarNoTeste(texto);
  } catch (e) {
    console.error("IA falhou na conversa de teste:", e);
    return false;
  }
  revalidatePath("/testar");
  return true;
}

export async function esvaziarTeste() {
  await exigirSessao();
  await limparTeste();
  revalidatePath("/testar");
}

export async function sairDoWhatsapp() {
  await exigirSessao();
  await desconectar();
  redirect("/conexao");
}
