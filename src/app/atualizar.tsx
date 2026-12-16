"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Mantém a tela em dia sem o barbeiro recarregar, e abre a agenda na hora atual. */
export function Atualizar({ segundos }: { segundos: number }) {
  const router = useRouter();
  useEffect(() => {
    document.getElementById("agora")?.scrollIntoView({ block: "center" });
    const t = setInterval(() => document.visibilityState === "visible" && router.refresh(), segundos * 1000);
    return () => clearInterval(t);
  }, [router, segundos]);
  return null;
}
