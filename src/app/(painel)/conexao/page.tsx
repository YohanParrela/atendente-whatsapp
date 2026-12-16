import Link from "next/link";
import { conectar, estado } from "@/lib/evolution";
import { exigirSessao } from "@/lib/sessao";
import { Atualizar } from "../../atualizar";
import { sairDoWhatsapp } from "../acoes";

export default async function Conexao({ searchParams }: { searchParams: Promise<{ conectar?: string }> }) {
  await exigirSessao();
  const querConectar = (await searchParams).conectar === "1";
  const situacao = await estado();
  let qr: string | null = null;
  let falhou = situacao === "fora_do_ar";
  if (querConectar && situacao !== "open" && !falhou) qr = await conectar().catch((e) => (console.error("conectar:", e), (falhou = true), null));

  return (
    <main>
      <Atualizar segundos={querConectar ? 5 : 15} />
      <header className="topo"><h1>WhatsApp</h1></header>
      <section className="conexao">
        {situacao === "open" ? (
          <>
            <h2>Conectado</h2>
            <p>A IA está respondendo os clientes neste número.</p>
            <form action={sairDoWhatsapp}><button className="perigo">Desconectar o WhatsApp</button></form>
          </>
        ) : falhou ? (
          <>
            <h2>Serviço do WhatsApp fora do ar</h2>
            <p>A conexão não respondeu. Esta página tenta de novo sozinha. Se continuar assim por 5 minutos, chame o suporte.</p>
          </>
        ) : querConectar ? (
          <>
            <h2>Leia o QR code com o celular da barbearia</h2>
            <p>No WhatsApp, abra Configurações, toque em Dispositivos conectados e depois em Conectar dispositivo.</p>
            {qr ? <img src={qr} alt="QR code para conectar o WhatsApp" width={280} height={280} /> : <p>Gerando o QR code...</p>}
          </>
        ) : (
          <>
            <h2>Desconectado</h2>
            <p>Enquanto estiver assim, ninguém recebe resposta automática.</p>
            <Link className="principal" href="/conexao?conectar=1">Conectar o WhatsApp</Link>
          </>
        )}
      </section>
      <footer className="credito">
        Este sistema usa a <a href="https://github.com/evolution-foundation/evolution-api" target="_blank" rel="noreferrer">Evolution API</a> para se conectar ao WhatsApp. Não é um produto oficial do WhatsApp.
      </footer>
    </main>
  );
}
