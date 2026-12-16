import { cliente } from "@config/cliente";
import { sql } from "./db";

export const FUSO = "America/Sao_Paulo";
const MAX_FUTUROS = 3;

export type Agendamento = { id: number; servico: string; barbeiro: string; data: string; hora: string; precoCentavos: number };
export type Motivo = "ocupado" | "fora_do_expediente" | "servico_invalido" | "nao_encontrado" | "limite";
export type Resultado = { ok: true; agendamento: Agendamento } | { ok: false; motivo: Motivo };
export type ItemAgenda = {
  id: number; kind: "agendamento" | "bloqueio"; barbeiroId: string; servico: string | null;
  nome: string | null; jid: string | null; inicio: string; fim: string; precoCentavos: number | null; criadoEm: Date; atrasoCliente: number | null;
};

/** Data e hora de parede em São Paulo -> instante. Lança erro se a data ou a hora não existirem. */
export function instante(data: string, hora: string): Date {
  const z = Temporal.PlainDateTime.from(`${data}T${hora}`, { overflow: "reject" }).toZonedDateTime(FUSO);
  return new Date(z.epochMilliseconds);
}

/** Instante -> data e hora de parede em São Paulo. */
export function local(d: Date): { data: string; hora: string } {
  const z = Temporal.Instant.fromEpochMilliseconds(d.getTime()).toZonedDateTimeISO(FUSO);
  return { data: z.toPlainDate().toString(), hora: z.toPlainTime().toString({ smallestUnit: "minute" }) };
}

const min = (hora: string) => Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5));
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const somarMin = (d: Date, m: number) => new Date(d.getTime() + m * 60_000);
/** Ids separados por "+" (ex.: "corte+sobrancelha") viram um serviço só, com preço e duração somados. */
export function acharServico(id: string | null) {
  const partes = (id ?? "").split("+").map((p) => cliente.servicos.find((s) => s.id === p));
  if (!partes.every((s) => s !== undefined)) return undefined;
  return {
    id: id!,
    nome: partes.map((s) => s.nome).join(" + "),
    precoCentavos: partes.reduce((t, s) => t + s.precoCentavos, 0),
    duracaoMin: partes.reduce((t, s) => t + s.duracaoMin, 0),
  };
}
const acharBarbeiro = (id: string) => cliente.barbeiros.find((b) => b.id === id);

/** Lista de serviços -> id único, trocando os separados pelo combinado. O preço não pode depender de a IA lembrar disso. */
export function juntarServicos(ids: string[]): string {
  const resto = [...ids];
  const combinados: string[] = [];
  for (const { id, inclui } of cliente.servicos)
    while (inclui?.length && inclui.every((i) => resto.includes(i))) {
      for (const i of inclui) resto.splice(resto.indexOf(i), 1);
      combinados.push(id);
    }
  return [...combinados, ...resto].join("+");
}

function diaValido(data: string, agora: Date): Temporal.PlainDate | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return null;
  try {
    const dia = Temporal.PlainDate.from(data, { overflow: "reject" });
    const distancia = Temporal.PlainDate.from(local(agora).data).until(dia).days;
    return distancia >= 0 && distancia <= cliente.antecedenciaMaximaDias ? dia : null;
  } catch {
    return null;
  }
}

/** Horários que o expediente permite, sem olhar o que já está ocupado. */
function grade(barbeiroId: string, duracaoMin: number, data: string, agora: Date): string[] {
  const dia = diaValido(data, agora);
  const barbeiro = acharBarbeiro(barbeiroId);
  if (!dia || !barbeiro) return [];
  const turnos = (barbeiro.expediente ?? cliente.expediente)[dia.dayOfWeek as 1] ?? [];
  const limite = somarMin(agora, cliente.antecedenciaMinimaMin);
  const horas: string[] = [];
  for (const [abre, fecha] of turnos)
    for (let m = min(abre); m + duracaoMin <= min(fecha); m += cliente.intervaloMin)
      if (instante(data, hhmm(m)) >= limite) horas.push(hhmm(m));
  return horas;
}

const ocupado = (e: unknown) => (e as { code?: string }).code === "23P01"; // restrição sem_horario_duplicado

type Linha = { id: string; service_id: string; barber_id: string; starts_at: Date; price_cents: number };
const resumo = (l: Linha): Agendamento => ({
  id: Number(l.id),
  servico: acharServico(l.service_id)?.nome ?? l.service_id,
  barbeiro: acharBarbeiro(l.barber_id)?.nome ?? l.barber_id,
  ...local(l.starts_at),
  precoCentavos: l.price_cents,
});

export async function horariosLivres(p: { servicoId: string; barbeiroId?: string; data: string }, agora = new Date()) {
  const servico = acharServico(p.servicoId);
  if (!servico || !diaValido(p.data, agora)) return [];
  const ocupados = await sql<{ barber_id: string; starts_at: Date; ends_at: Date }[]>`
    select barber_id, starts_at, ends_at from appointments
    where status = 'confirmado' and starts_at < ${somarMin(instante(p.data, "00:00"), 24 * 60)} and ends_at > ${instante(p.data, "00:00")}`;
  return cliente.barbeiros
    .filter((b) => !p.barbeiroId || b.id === p.barbeiroId)
    .map((b) => ({
      barbeiroId: b.id,
      barbeiro: b.nome,
      horas: grade(b.id, servico.duracaoMin, p.data, agora).filter((h) => {
        const inicio = instante(p.data, h);
        const fim = somarMin(inicio, servico.duracaoMin);
        return !ocupados.some((o) => o.barber_id === b.id && o.starts_at < fim && o.ends_at > inicio);
      }),
    }))
    .filter((b) => b.horas.length > 0);
}

type Pedido = {
  servicoId: string; barbeiroId?: string; data: string; hora: string; nome: string; jid: string | null;
  /** Marcado pelo barbeiro no painel: pode fugir do expediente, mas nunca sobrepor outro horário. */
  manual?: boolean;
};

export async function agendar(p: Pedido, agora = new Date()): Promise<Resultado> {
  const servico = acharServico(p.servicoId);
  if (!servico) return { ok: false, motivo: "servico_invalido" };
  if (p.jid) {
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from appointments where jid = ${p.jid} and status = 'confirmado' and starts_at > ${agora}`;
    if (n >= MAX_FUTUROS) return { ok: false, motivo: "limite" };
  }
  const candidatos = cliente.barbeiros.filter(
    (b) => (!p.barbeiroId || b.id === p.barbeiroId) && (p.manual || grade(b.id, servico.duracaoMin, p.data, agora).includes(p.hora)),
  );
  if (candidatos.length === 0) return { ok: false, motivo: "fora_do_expediente" };
  const inicio = instante(p.data, p.hora);
  for (const b of candidatos) {
    try {
      const [linha] = await sql<Linha[]>`
        insert into appointments ${sql({
          barber_id: b.id, service_id: servico.id, price_cents: servico.precoCentavos, client_name: p.nome.trim().slice(0, 80),
          jid: p.jid, starts_at: inicio, ends_at: somarMin(inicio, servico.duracaoMin),
        })} returning *`;
      return { ok: true, agendamento: resumo(linha) };
    } catch (e) {
      if (!ocupado(e)) throw e;
    }
  }
  return { ok: false, motivo: "ocupado" };
}

export async function meusAgendamentos(jid: string, agora = new Date()): Promise<Agendamento[]> {
  const linhas = await sql<Linha[]>`
    select * from appointments where jid = ${jid} and kind = 'agendamento' and status = 'confirmado' and starts_at > ${agora} order by starts_at`;
  return linhas.map(resumo);
}

export async function cancelar(p: { id: number; jid: string }, agora = new Date()): Promise<boolean> {
  const r = await sql`
    update appointments set status = 'cancelado'
    where id = ${p.id} and jid = ${p.jid} and status = 'confirmado' and starts_at > ${agora}`;
  return r.count === 1;
}

export async function remarcar(
  p: { id: number; jid: string; data: string; hora: string; barbeiroId?: string }, agora = new Date(),
): Promise<Resultado> {
  const [atual] = await sql<Linha[]>`
    select * from appointments where id = ${p.id} and jid = ${p.jid} and status = 'confirmado' and starts_at > ${agora}`;
  if (!atual) return { ok: false, motivo: "nao_encontrado" };
  const servico = acharServico(atual.service_id);
  if (!servico) return { ok: false, motivo: "servico_invalido" };
  const barbeiroId = p.barbeiroId ?? atual.barber_id;
  if (!grade(barbeiroId, servico.duracaoMin, p.data, agora).includes(p.hora)) return { ok: false, motivo: "fora_do_expediente" };
  const inicio = instante(p.data, p.hora);
  try {
    // Um único UPDATE: se o banco recusar o novo horário, o antigo fica intacto.
    const [linha] = await sql<Linha[]>`
      update appointments set barber_id = ${barbeiroId}, starts_at = ${inicio},
        ends_at = ${somarMin(inicio, servico.duracaoMin)}, reminded_at = null, late_min = null, client_late_min = null
      where id = ${p.id} and status = 'confirmado' returning *`;
    return linha ? { ok: true, agendamento: resumo(linha) } : { ok: false, motivo: "nao_encontrado" };
  } catch (e) {
    if (ocupado(e)) return { ok: false, motivo: "ocupado" };
    throw e;
  }
}

/** Anota quanto o cliente vai atrasar no próximo horário dele hoje, ou no que já começou. */
export async function registrarAtraso(
  jid: string, minutos: number, agora = new Date(),
): Promise<{ ok: true; agendamento: Agendamento } | { ok: false; atrasoDaEquipe: number | null }> {
  const fimDoDia = somarMin(instante(local(agora).data, "00:00"), 24 * 60);
  const [atual] = await sql<(Linha & { late_min: number | null })[]>`
    select * from appointments where jid = ${jid} and kind = 'agendamento' and status = 'confirmado' and ends_at > ${agora} and starts_at < ${fimDoDia}
    order by starts_at limit 1`;
  // Se o barbeiro já avisou que vai atrasar, chegar até a nova hora não é atraso do cliente.
  if (!atual || (atual.late_min ?? 0) >= minutos) return { ok: false, atrasoDaEquipe: atual?.late_min ?? null };
  await sql`update appointments set client_late_min = ${minutos} where id = ${atual.id}`;
  return { ok: true, agendamento: resumo(atual) };
}

// ---- Usado só pelo painel ----

export async function agendaDoDia(data: string): Promise<ItemAgenda[]> {
  const linhas = await sql`
    select * from appointments
    where status = 'confirmado' and starts_at < ${somarMin(instante(data, "00:00"), 24 * 60)} and ends_at > ${instante(data, "00:00")}
    order by starts_at`;
  return linhas.map((l) => ({
    id: Number(l.id), kind: l.kind, barbeiroId: l.barber_id, servico: l.service_id && (acharServico(l.service_id)?.nome ?? l.service_id),
    nome: l.client_name, jid: l.jid, inicio: local(l.starts_at).hora, fim: local(l.ends_at).hora, precoCentavos: l.price_cents, criadoEm: l.created_at, atrasoCliente: l.client_late_min,
  }));
}

/** Retorna false se já houver algo no período. */
export async function bloquear(p: { barbeiroId: string; data: string; inicio: string; fim: string }): Promise<boolean> {
  if (!acharBarbeiro(p.barbeiroId)) return false;
  try {
    await sql`insert into appointments ${sql({
      kind: "bloqueio", barber_id: p.barbeiroId, starts_at: instante(p.data, p.inicio), ends_at: instante(p.data, p.fim),
    })}`;
    return true;
  } catch (e) {
    if (ocupado(e)) return false;
    throw e;
  }
}

export const ATRASOS = [10, 15, 20, 30]; // minutos que o painel oferece
export type Atrasado = { id: number; nome: string; hora: string; novaHora: string; minutos: number; aviso: "enviar" | "enviado" | "sem_whatsapp" };

/** Quem vai começar mais tarde hoje se o barbeiro estiver atrasado. Espaço vazio na agenda absorve o atraso. */
export async function calcularAtraso(barbeiroId: string, minutos: number, agora = new Date()): Promise<Atrasado[]> {
  const inicioDoDia = instante(local(agora).data, "00:00");
  const itens = await sql`
    select a.*, c.ignored from appointments a left join conversations c using (jid)
    where a.status = 'confirmado' and a.barber_id = ${barbeiroId}
      and a.starts_at >= ${inicioDoDia} and a.starts_at < ${somarMin(inicioDoDia, 24 * 60)} order by a.starts_at`;
  const proximos = itens.filter((i) => i.starts_at > agora);
  const atual = itens.findLast((i) => i.starts_at <= agora);
  if (!proximos.length) return [];
  // Ninguém na cadeira: o atraso conta a partir do próximo, como em quem chega tarde do almoço.
  const fimAtual = atual && somarMin(atual.ends_at, minutos);
  let livre = fimAtual && fimAtual > agora ? fimAtual : somarMin(proximos[0].starts_at, minutos);
  const atrasados: Atrasado[] = [];
  for (const p of proximos) {
    if (p.kind === "bloqueio") {
      if (p.ends_at > livre) livre = p.ends_at;
      continue;
    }
    const inicio = p.starts_at > livre ? p.starts_at : livre;
    const atraso = Math.round((inicio.getTime() - p.starts_at.getTime()) / 60_000);
    livre = new Date(p.ends_at.getTime() + (inicio.getTime() - p.starts_at.getTime()));
    if (atraso > 0)
      atrasados.push({
        id: Number(p.id), nome: p.client_name, hora: local(p.starts_at).hora, novaHora: local(inicio).hora, minutos: atraso,
        aviso: p.ignored !== false ? "sem_whatsapp" : p.late_min === atraso ? "enviado" : "enviar",
      });
  }
  return atrasados;
}

export async function removerDaAgenda(id: number): Promise<void> {
  await sql`update appointments set status = 'cancelado' where id = ${id}`;
}
