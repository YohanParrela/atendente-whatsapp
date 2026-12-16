"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { conversarNoTeste } from "../acoes";

type Mensagem = { id: string; role: string; content: string };
type Props = { assistente: string; mensagens: Mensagem[]; chamou: string | null; children: React.ReactNode };

/** O WhatsApp mostra *assim* em negrito. */
const negrito = (texto: string) => texto.split(/\*([^*\n]+)\*/).map((t, i) => (i % 2 ? <b key={i}>{t}</b> : t));

export function Conversa({ assistente, mensagens, chamou, children }: Props) {
  const [texto, setTexto] = useState("");
  const [enviada, setEnviada] = useState("");
  const [erro, setErro] = useState(false);
  const [esperando, comecar] = useTransition();
  const fim = useRef<HTMLDivElement>(null);
  useEffect(() => {
    fim.current?.scrollIntoView({ block: "end" });
  }, [mensagens.length, esperando, erro]);

  function enviar(e: React.FormEvent) {
    e.preventDefault();
    const fala = texto.trim();
    if (!fala || esperando) return;
    setTexto("");
    setErro(false);
    setEnviada(fala);
    comecar(async () => {
      const ok = await conversarNoTeste(fala).catch(() => false);
      if (ok) return;
      setErro(true);
      setTexto((novo) => novo || fala); // devolve a mensagem para tentar de novo
    });
  }

  return (
    <>
      <ol className="mensagens" aria-live="polite">
        {mensagens.map((m) => (
          <li key={m.id} className={m.role}><span>{m.role === "ia" ? assistente : "Você, como cliente"}</span>{negrito(m.content)}</li>
        ))}
        {esperando && (
          <>
            <li className="cliente"><span>Você, como cliente</span>{enviada}</li>
            <li className="ia"><span>{assistente} está digitando...</span></li>
          </>
        )}
      </ol>
      {chamou && !esperando && <p className="chamou">No WhatsApp, a IA pararia aqui e chamaria você. Motivo: {chamou}</p>}
      {erro && <p className="chamou erro" role="alert">A IA não respondeu. Tente enviar de novo.</p>}
      {children}
      <div ref={fim} className="fim" />
      <form className="escrever" onSubmit={enviar}>
        <input aria-label="Mensagem" placeholder="Mensagem" value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={1000} autoComplete="off" enterKeyHint="send" />
        <button className="principal" disabled={esperando}>Enviar</button>
      </form>
    </>
  );
}
