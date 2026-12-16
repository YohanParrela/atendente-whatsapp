import type { Metadata, Viewport } from "next";
import { Barlow_Semi_Condensed } from "next/font/google";
import { cliente } from "@config/cliente";
import "./globals.css";

const fonte = Barlow_Semi_Condensed({ subsets: ["latin"], weight: ["400", "500", "600", "700"] });

export const metadata: Metadata = { title: cliente.nome, robots: { index: false } };
export const viewport: Viewport = { themeColor: "#17324d" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body className={fonte.className}>{children}</body>
    </html>
  );
}
