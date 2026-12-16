import Form from "next/form";
import Link from "next/link";
import { cliente } from "@config/cliente";
import { agendaDoDia, ATRASOS, calcularAtraso, local, type Atrasado, type ItemAgenda } from "@/lib/agenda";
import { exigirSessao } from "@/lib/sessao";
import { JID_TESTE } from "@/lib/teste";
import { Atualizar } from "../atualizar";
import { enviarAtraso, fechar, marcar, remover } from "./acoes";
import { BotaoEnviar } from "./botao-enviar";

const PX = 1.6; // altura de um minuto na régua
const min = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3));
const ERROS: Record<string, string> = {
  ocupado: "Já existe algo nesse horário. Escolha outro ou cancele o que está marcado.",
  ordem: "O fim precisa ser depois do início.",
  whatsapp: "O WhatsApp está desconectado, e nenhum aviso foi enviado. Ligue para os clientes ou conecte na aba WhatsApp.",
  envio: "Alguns avisos não foram enviados. Tente de novo ou ligue para quem falta.",
};

export default async function Agenda({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await exigirSessao();
  const q = await searchParams;
  const agora = local(new Date());
  let dia: Temporal.PlainDate;
  try {
    dia = Temporal.PlainDate.from(q.dia ?? agora.data);
  } catch {
    dia = Temporal.PlainDate.from(agora.data);
  }
  const data = dia.toString();
  const itens = await agendaDoDia(data);
  const marcados = itens.filter((i) => i.kind === "agendamento").length;

  const turnos = cliente.barbeiros.flatMap((b) => (b.expediente ?? cliente.expediente)[dia.dayOfWeek as 1] ?? []);
  const horas = [...turnos.flat(), ...itens.flatMap((i) => [i.inicio, i.fim])].map(min);
  const de = Math.floor(Math.min(...horas, 9 * 60) / 60) * 60;
  const ate = Math.ceil(Math.max(...horas, 18 * 60) / 60) * 60;
  const topo = (h: string) => (min(h) - de) * PX;
  const semana = Array.from({ length: 7 }, (_, i) => dia.subtract({ days: dia.dayOfWeek - 1 }).add({ days: i }));
  const link = (extra: string) => `/?dia=${data}${extra}`;
  const aberto = itens.find((i) => String(i.id) === q.item);

  return (
    <main>
      <Atualizar segundos={5} />
      <header className="topo">
        <h1>{dia.toLocaleString("pt-BR", { weekday: "long", day: "numeric", month: "long" })}</h1>
        <p>{marcados === 0 ? "Nenhum horário marcado" : marcados === 1 ? "1 horário marcado" : `${marcados} horários marcados`}</p>
        <nav className="semana" aria-label="Dias">
          <Link href={`/?dia=${dia.subtract({ days: 7 })}`} aria-label="Semana anterior">‹</Link>
          {semana.map((d) => (
            <Link key={d.toString()} href={`/?dia=${d}`} aria-current={d.equals(dia) ? "date" : undefined} className={d.toString() === agora.data ? "hoje" : undefined}>
              <span>{d.toLocaleString("pt-BR", { weekday: "short" }).slice(0, 3)}</span>
              <b>{d.day}</b>
            </Link>
          ))}
          <Link href={`/?dia=${dia.add({ days: 7 })}`} aria-label="Próxima semana">›</Link>
        </nav>
      </header>

      <div className="regua" style={{ ["--colunas" as string]: cliente.barbeiros.length }}>
        <div className="nomes">
          {cliente.barbeiros.map((b) => <h2 key={b.id}>{b.nome}</h2>)}
        </div>
        <div className="dia" style={{ height: (ate - de) * PX }}>
          {Array.from({ length: (ate - de) / 60 }, (_, i) => (
            <div key={i} className="hora" style={{ top: i * 60 * PX }}>{de / 60 + i}h</div>
          ))}
          {data === agora.data && min(agora.hora) >= de && min(agora.hora) <= ate && <div id="agora" className="agora" style={{ top: topo(agora.hora) }} />}
          {cliente.barbeiros.map((b) => (
            <div key={b.id} className="coluna">
              {itens.filter((i) => i.barbeiroId === b.id).map((i) => (
                <Link key={i.id} href={link(`&item=${i.id}`)} scroll={false}
                  className={`item ${i.kind}${Date.now() - i.criadoEm.getTime() < 15_000 ? " novo" : ""}${i.atrasoCliente ? " atrasa" : ""}`}
                  style={{ top: topo(i.inicio), height: (min(i.fim) - min(i.inicio)) * PX - 2 }}>
                  <b>{i.inicio} {i.kind === "bloqueio" ? "Bloqueado" : i.jid === JID_TESTE ? `Teste: ${i.nome}` : i.nome}</b>
                  {i.servico && <span>{i.atrasoCliente && `Atrasa ${i.atrasoCliente} min. `}{i.servico}</span>}
                </Link>
              ))}
            </div>
          ))}
        </div>
      </div>

      <div className="acoes">
        {data === agora.data && marcados > 0 && <Link className="secundario" href="/?abrir=atraso" scroll={false}>Atraso</Link>}
        <Link className="secundario" href={link("&abrir=bloquear")} scroll={false}>Bloquear</Link>
        <Link className="principal" href={link("&abrir=marcar")} scroll={false}>Marcar horário</Link>
      </div>

      {q.abrir === "atraso" && <Atraso barbeiro={q.barbeiro} min={Number(q.min)} erro={q.erro} />}
      {aberto && <Detalhe item={aberto} data={data} voltar={link("")} />}
      {(q.abrir === "marcar" || q.abrir === "bloquear") && (
        <Folha titulo={q.abrir === "marcar" ? "Marcar horário" : "Bloquear horário"} voltar={link("")}>
          <form action={q.abrir === "marcar" ? marcar : fechar}>
            {q.erro && <p className="erro" role="alert">{ERROS[q.erro] ?? ERROS.ocupado}</p>}
            <div className="campos">
              <label>Dia<input type="date" name="data" defaultValue={data} required /></label>
              <label>Barbeiro
                <select name="barbeiro">{cliente.barbeiros.map((b) => <option key={b.id} value={b.id}>{b.nome}</option>)}</select>
              </label>
              {q.abrir === "marcar" ? (
                <>
                  <label>Hora<input type="time" name="hora" step={300} required /></label>
                  <label>Serviço
                    <select name="servico">{cliente.servicos.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}</select>
                  </label>
                  <label className="largo">Nome do cliente<input name="nome" maxLength={80} required autoComplete="off" /></label>
                </>
              ) : (
                <>
                  <label>Das<input type="time" name="inicio" step={300} required /></label>
                  <label>Até<input type="time" name="fim" step={300} required /></label>
                </>
              )}
            </div>
            <button className="principal">{q.abrir === "marcar" ? "Marcar horário" : "Bloquear horário"}</button>
          </form>
        </Folha>
      )}
    </main>
  );
}

function Folha({ titulo, voltar, children }: { titulo: string; voltar: string; children: React.ReactNode }) {
  return (
    <>
      <Link href={voltar} scroll={false} className="fundo" aria-label="Fechar" tabIndex={-1} />
      <section className="folha" role="dialog" aria-label={titulo}>
        <div className="folha-topo">
          <h2>{titulo}</h2>
          <Link href={voltar} scroll={false}>Fechar</Link>
        </div>
        {children}
      </section>
    </>
  );
}

const SITUACAO: Record<Atrasado["aviso"], string> = {
  enviar: "Vai receber o aviso",
  enviado: "Já foi avisado",
  sem_whatsapp: "Não recebe aviso. Ligue ou fale com o cliente",
};

async function Atraso({ barbeiro, min, erro }: { barbeiro?: string; min: number; erro?: string }) {
  const escolhido = cliente.barbeiros.some((b) => b.id === barbeiro) && ATRASOS.includes(min);
  const lista = escolhido ? await calcularAtraso(barbeiro!, min) : [];
  const avisar = lista.filter((a) => a.aviso === "enviar");
  return (
    <Folha titulo="Estou atrasado" voltar="/">
      <Form action="/" scroll={false}>
        <input type="hidden" name="abrir" value="atraso" />
        <div className="campos">
          <label>Barbeiro
            <select name="barbeiro" defaultValue={barbeiro}>{cliente.barbeiros.map((b) => <option key={b.id} value={b.id}>{b.nome}</option>)}</select>
          </label>
          <label>Atraso
            <select name="min" defaultValue={escolhido ? min : 15}>{ATRASOS.map((m) => <option key={m} value={m}>{m} minutos</option>)}</select>
          </label>
        </div>
        <button className="secundario">Ver quem é afetado</button>
      </Form>
      {erro && <p className="erro" role="alert">{ERROS[erro]}</p>}
      {escolhido && lista.length === 0 && <p>Nenhum cliente é afetado: não há mais ninguém hoje, ou o espaço vazio na agenda cobre o atraso.</p>}
      {lista.length > 0 && (
        <ul className="atrasados">
          {lista.map((a) => (
            <li key={a.id}><b>{a.nome}, das {a.hora} para {a.novaHora}</b><span className="nota">{SITUACAO[a.aviso]}</span></li>
          ))}
        </ul>
      )}
      {avisar.length > 0 && (
        <form action={enviarAtraso}>
          <input type="hidden" name="barbeiro" value={barbeiro} />
          <input type="hidden" name="min" value={min} />
          {avisar.map((a) => <input key={a.id} type="hidden" name="visto" value={a.id} />)}
          <BotaoEnviar>{avisar.length === 1 ? "Avisar 1 cliente" : `Avisar ${avisar.length} clientes`}</BotaoEnviar>
        </form>
      )}
    </Folha>
  );
}

function Detalhe({ item, data, voltar }: { item: ItemAgenda; data: string; voltar: string }) {
  const bloqueio = item.kind === "bloqueio";
  const fone = item.jid?.endsWith("@s.whatsapp.net") ? item.jid.split("@")[0] : null;
  return (
    <Folha titulo={bloqueio ? "Horário bloqueado" : `${item.jid === JID_TESTE ? "Teste: " : ""}${item.nome ?? "Cliente"}`} voltar={voltar}>
      <p className="resumo">
        {item.inicio} às {item.fim} com {cliente.barbeiros.find((b) => b.id === item.barbeiroId)?.nome ?? item.barbeiroId}
        {item.servico && <><br />{item.servico}, {((item.precoCentavos ?? 0) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}</>}
      </p>
      {item.atrasoCliente && <p className="erro">O cliente avisou que vai atrasar uns {item.atrasoCliente} minutos.</p>}
      {fone && <p><a href={`https://wa.me/${fone}`} target="_blank" rel="noreferrer">Abrir conversa no WhatsApp</a></p>}
      <form action={remover}>
        <input type="hidden" name="id" value={item.id} />
        <input type="hidden" name="data" value={data} />
        {fone && <p className="nota">O cliente não é avisado do cancelamento. Combine com ele pela conversa.</p>}
        <button className="perigo">{bloqueio ? "Liberar horário" : "Cancelar horário"}</button>
      </form>
    </Folha>
  );
}
