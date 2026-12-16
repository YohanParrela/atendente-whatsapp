"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

export function Abas({ esperando, desconectado }: { esperando: number; desconectado: boolean }) {
  const atual = usePathname();
  const aba = (href: string, nome: string, alerta?: string) => (
    <Link href={href} aria-current={atual === href ? "page" : undefined}>
      {nome}
      {alerta && <span className="alerta">{alerta}</span>}
    </Link>
  );
  return (
    <nav className="abas" aria-label="Painel">
      {aba("/", "Agenda")}
      {aba("/conversas", "Conversas", esperando ? String(esperando) : undefined)}
      {aba("/testar", "Testar")}
      {aba("/conexao", "WhatsApp", desconectado ? "fora" : undefined)}
    </nav>
  );
}
