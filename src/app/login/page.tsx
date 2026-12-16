import { redirect } from "next/navigation";
import { cliente } from "@config/cliente";
import { entrar } from "@/lib/sessao";

async function acao(dados: FormData) {
  "use server";
  const r = await entrar(String(dados.get("senha") ?? ""));
  redirect(r === "ok" ? "/" : `/login?erro=${r}`);
}

const ERROS: Record<string, string> = {
  errada: "Senha incorreta. Confira e tente de novo.",
  bloqueado: "Muitas tentativas. Espere 15 minutos e tente de novo.",
};

export default async function Login({ searchParams }: { searchParams: Promise<{ erro?: string }> }) {
  const { erro } = await searchParams;
  return (
    <main className="login">
      <form action={acao}>
        <h1>{cliente.nome}</h1>
        <label>
          Senha do painel
          <input name="senha" type="password" autoComplete="current-password" required autoFocus aria-describedby={erro ? "erro" : undefined} />
        </label>
        {erro && <p id="erro" className="erro" role="alert">{ERROS[erro] ?? ERROS.errada}</p>}
        <button className="principal">Entrar</button>
      </form>
    </main>
  );
}
