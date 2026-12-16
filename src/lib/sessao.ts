import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

const DIAS = 30;
const assinar = (v: string) => {
  const segredo = process.env.SESSION_SECRET;
  if (!segredo) throw new Error("SESSION_SECRET não definida.");
  // A senha entra na assinatura: trocar a senha derruba as sessões antigas.
  return createHmac("sha256", segredo + process.env.PANEL_PASSWORD).update(v).digest("hex");
};
const iguais = (a: string, b: string) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());

// shortcut: limite em memória e geral para o painel, zera ao reiniciar. Trocar por limite por IP se houver vários usuários.
let falhas: number[] = [];

export async function entrar(senha: string): Promise<"ok" | "errada" | "bloqueado"> {
  falhas = falhas.filter((t) => t > Date.now() - 15 * 60_000);
  if (falhas.length >= 10) return "bloqueado";
  const certa = process.env.PANEL_PASSWORD;
  if (!certa || !iguais(senha, certa)) {
    falhas.push(Date.now());
    return "errada";
  }
  const vence = String(Date.now() + DIAS * 86_400_000);
  const https = (await headers()).get("x-forwarded-proto") === "https";
  (await cookies()).set("sessao", `${vence}.${assinar(vence)}`, { httpOnly: true, sameSite: "lax", secure: https, path: "/", maxAge: DIAS * 86_400 });
  return "ok";
}

/** Chamar no começo de toda página e ação do painel. */
export async function exigirSessao(): Promise<void> {
  const [vence, assinatura] = ((await cookies()).get("sessao")?.value ?? "").split(".");
  if (!vence || !assinatura || !iguais(assinatura, assinar(vence)) || Number(vence) < Date.now()) redirect("/login");
}
