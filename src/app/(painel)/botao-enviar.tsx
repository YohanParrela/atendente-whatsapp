"use client";
import { useFormStatus } from "react-dom";

/** O envio pode levar alguns segundos por cliente: mostra que está andando e impede o segundo toque. */
export function BotaoEnviar({ children }: { children: React.ReactNode }) {
  const { pending } = useFormStatus();
  return <button className="principal" disabled={pending}>{pending ? "Enviando..." : children}</button>;
}
