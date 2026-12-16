import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { agendaDoDia, agendar, instante, meusAgendamentos, remarcar } from "@/lib/agenda";
import { responder } from "@/lib/ai";
import { sql } from "@/lib/db";

// Servidor falso no formato da OpenAI: devolve as respostas da fila e guarda o que recebeu.
let servidor: Server;
let fila: object[] = [];
let recebidos: any[] = [];
const ANA = "5514999990001@s.whatsapp.net";
const BIA = "5514999990002@s.whatsapp.net";
const agora = instante("2026-12-15", "10:10");

const texto = (content: string) => ({ role: "assistant", content });
const chama = (name: string, args: unknown) => ({
  role: "assistant", content: null,
  tool_calls: [{ id: "c1", type: "function", function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args) } }],
});

beforeAll(async () => {
  servidor = createServer(async (req, res) => {
    let corpo = "";
    for await (const p of req) corpo += p;
    recebidos.push(JSON.parse(corpo));
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ id: "x", object: "chat.completion", choices: [{ index: 0, finish_reason: "stop", message: fila.shift() ?? texto("") }] }));
  }).listen(0);
  await new Promise((r) => servidor.once("listening", r));
  process.env.AI_BASE_URL = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/v1`;
  process.env.AI_API_KEY = "teste";
  process.env.AI_MODEL = "falso";
});
beforeEach(async () => {
  fila = [];
  recebidos = [];
  await sql`truncate appointments, messages, conversations restart identity cascade`;
  await sql`insert into conversations ${sql([{ jid: ANA }, { jid: BIA }])}`;
});
afterAll(async () => {
  servidor.close();
  await sql.end();
});

const falar = (content: string, jid = ANA, antes = "") =>
  responder([...(antes ? [{ role: "ia" as const, content: antes }] : []), { role: "cliente" as const, content }], { jid, nome: "Ana", agora });

it("executa a ferramenta, devolve o resultado para a IA e responde", async () => {
  fila = [chama("agendar", { servicos: ["corte"], barbeiro: "ana", data: "2026-12-16", hora: "10:00", nome_cliente: "Ana" }), texto("**Marcado!**")];
  const r = await falar("sim, pode marcar", ANA, "Corte com a Ana, quarta às 10h. Pode gravar?");
  expect(r.texto).toBe("*Marcado!*");
  expect(await meusAgendamentos(ANA, agora)).toMatchObject([{ hora: "10:00", barbeiro: "Ana" }]);
  expect(JSON.parse(recebidos[1].messages.at(-1).content)).toMatchObject({ ok: true, dia_semana: "quarta", preco: expect.stringContaining("45,00") });
});

it.each([
  ["", false],
  ["Tenho às 9h, 10:30 e 11h.", false],
  ["Fica R$ 10,00. Pode ser às 9h?", false],
  ["Posso gravar às 10h?", true],
  ["Posso gravar às 10:00?", true],
])("só grava horário que a IA já citou ao cliente: %j", async (antes, grava) => {
  fila = [chama("agendar", { servicos: ["corte"], barbeiro: "ana", data: "2026-12-16", hora: "10:00", nome_cliente: "Ana" }), texto("ok")];
  const r = await falar("corte com a Ana quarta às 10h", ANA, antes);
  expect((r.chamadas[0].resultado as any).ok).toBe(grava);
  expect(await meusAgendamentos(ANA, agora)).toHaveLength(grava ? 1 : 0);
});

it("só cancela e remarca depois de citar o horário", async () => {
  const a = await agendar({ servicoId: "corte", barbeiroId: "ana", data: "2026-12-16", hora: "10:30", nome: "Ana", jid: ANA }, agora);
  if (!a.ok) throw new Error();
  const id = a.agendamento.id;
  fila = [chama("cancelar", { agendamento_id: id }), chama("remarcar", { agendamento_id: id, data: "2026-12-16", hora: "09:00" }), texto("ok")];
  await falar("cancela");
  expect(await meusAgendamentos(ANA, agora)).toMatchObject([{ hora: "10:30" }]);
  fila = [chama("remarcar", { agendamento_id: id, data: "2026-12-16", hora: "09:00" }), texto("ok")];
  await falar("sim", ANA, "Passo para quarta às 9h?");
  expect(await meusAgendamentos(ANA, agora)).toMatchObject([{ hora: "09:00" }]);
  fila = [chama("cancelar", { agendamento_id: id }), texto("ok")];
  await falar("sim", ANA, "Cancelo o das 09:00?");
  expect(await meusAgendamentos(ANA, agora)).toHaveLength(0);
});

it("se a IA diz que cancelou sem cancelar, é cobrada antes de o cliente ler", async () => {
  const a = await agendar({ servicoId: "corte", barbeiroId: "ana", data: "2026-12-16", hora: "10:30", nome: "Ana", jid: ANA }, agora);
  if (!a.ok) throw new Error();
  fila = [texto("Cancelado!"), chama("cancelar", { agendamento_id: a.agendamento.id }), texto("Prontinho, cancelado.")];
  expect((await falar("isso, pode cancelar", ANA, "Cancelo o das 10:30?")).texto).toBe("Prontinho, cancelado.");
  expect(await meusAgendamentos(ANA, agora)).toHaveLength(0);
  expect(recebidos).toHaveLength(3); // gravou de verdade: não cobra de novo
});

it("falar de um horário que já existe é cobrado uma vez só", async () => {
  fila = [texto("Seu corte está marcado para quarta."), texto("Está marcado para quarta, com a Ana.")];
  expect((await falar("que dia é meu corte?")).texto).toBe("Está marcado para quarta, com a Ana.");
});

it("não oferece horário sem consultar a agenda, nem o que o próprio cliente pediu", async () => {
  for (const chute of ["Tenho às 10:30 e 14h!", "Corte quarta às 10h30, confirma?"]) {
    recebidos = [];
    fila = [texto(chute), chama("listar_horarios_livres", { servicos: ["corte"], data: "2026-12-16" }), texto("Tenho às 10:30.")];
    expect((await falar("tem quarta às 10h30?")).texto).toBe("Tenho às 10:30.");
    expect(recebidos).toHaveLength(3);
  }
  recebidos = [];
  fila = [texto("Abrimos às 9h. E as 10:30 que falei, serve?")]; // expediente e fala anterior da IA não precisam de consulta
  await falar("que horas abre?", ANA, "Tenho às 10:30.");
  expect(recebidos).toHaveLength(1);
});

it("não deixa um cliente cancelar o horário de outro", async () => {
  const b = await agendar({ servicoId: "corte", barbeiroId: "ana", data: "2026-12-16", hora: "10:00", nome: "Bia", jid: BIA }, agora);
  if (!b.ok) throw new Error();
  fila = [chama("cancelar", { agendamento_id: b.agendamento.id, jid: BIA }), texto("Não encontrei.")];
  await falar("cancela o horário da Bia");
  expect(await meusAgendamentos(BIA, agora)).toHaveLength(1);
});

it("argumento inválido vira aviso para a IA, não erro", async () => {
  fila = [chama("agendar", "{quebrado"), chama("agendar", { servicos: ["luzes"] }), chama("apagar_tudo", {}), chama("listar_horarios_livres", { servicos: ["corte"], data: "2027-02-30" }), texto("Vamos de novo?")];
  const r = await falar("oi");
  expect(r.chamadas.map((c) => (c.resultado as any).ok)).toEqual([false, false, false, false]);
  expect(r.texto).toBe("Vamos de novo?");
});

it("dia sem vaga já traz o próximo dia com vaga", async () => {
  fila = [chama("listar_horarios_livres", { servicos: ["corte"], data: "2026-12-19" }), texto("ok")]; // sábado, fechado
  const r = await falar("sábado dá?");
  expect(r.chamadas[0].resultado).toMatchObject({ livres: [], proximo_dia_com_vaga: { data: "2026-12-21", dia_semana: "segunda" } });
});

it("diz por que não há horário, em vez de deixar a IA achar que lotou", async () => {
  const listar = (data: string, barbeiro?: string) => chama("listar_horarios_livres", { servicos: ["corte"], data, barbeiro });
  fila = [listar("2027-01-21"), listar("2026-12-14"), listar("2026-12-19"), listar("2026-12-17", "beto"), texto("ok")];
  const motivos = (await falar("dia 21 de janeiro")).chamadas.map((c) => (c.resultado as any).motivo);
  expect(motivos).toEqual([expect.stringContaining("só abre até quinta, 2027-01-14"), expect.stringContaining("já passou"), expect.stringContaining("Fechado"), expect.stringContaining("Fechado")]);

  await sql`insert into appointments ${sql({ kind: "bloqueio", barber_id: "ana", starts_at: instante("2026-12-17", "09:00"), ends_at: instante("2026-12-17", "18:00") })}`;
  fila = [listar("2026-12-17"), texto("ok")];
  expect((await falar("quinta")).chamadas[0].resultado).toMatchObject({ motivo: expect.stringContaining("ocupados") });
});

it.each([[["combo", "corte"]], [["corte", "barba", "corte"]]])("marca vários serviços num horário só, com o preço do combinado: %j", async (servicos) => {
  fila = [chama("agendar", { servicos, barbeiro: "ana", data: "2026-12-16", hora: "10:00", nome_cliente: "Ana" }), texto("ok")];
  const r = await falar("sim", ANA, "Corte + barba e corte, quarta às 10:00. Confirma?");
  expect(r.chamadas[0].resultado).toMatchObject({ ok: true, preco: expect.stringContaining("115,00") });
  expect(await meusAgendamentos(ANA, agora)).toHaveLength(1);
});

it("não mistura o que a equipe mandou com as falas do cliente ou da IA", async () => {
  fila = [texto("ok")];
  await responder([{ role: "barbeiro", content: "[imagem]" }, { role: "cliente", content: "Olá" }], { jid: ANA, nome: "Ana", agora });
  expect(recebidos[0].messages[1]).toMatchObject({ role: "system", content: expect.stringMatching(/equipe.*\[imagem\]/s) });
});

it("informa quando a IA pede uma pessoa", async () => {
  fila = [chama("chamar_barbeiro", { motivo: "quer falar com o dono" }), texto("Já avisei!")];
  expect((await falar("quero falar com o dono")).chamarBarbeiro).toBe("quer falar com o dono");
});

it("registra o atraso no horário de hoje do próprio cliente, mesmo que já tenha começado", async () => {
  const marcar = async (hora: string, jid: string, data = "2026-12-15") => {
    const r = await agendar({ servicoId: "corte", barbeiroId: "ana", data, hora, nome: "Ana", jid }, instante("2026-12-15", "08:00"));
    if (!r.ok) throw new Error(r.motivo);
    return r.agendamento.id;
  };
  const atrasos = async () => (await agendaDoDia("2026-12-15")).map((i) => i.atrasoCliente);
  const avisar = async (minutos: number) => {
    fila = [chama("avisar_atraso", { minutos }), texto("ok")];
    return (await falar("vou atrasar")).chamadas[0].resultado;
  };

  await marcar("11:00", BIA);
  await marcar("10:00", ANA, "2026-12-16");
  expect(await avisar(10)).toMatchObject({ ok: false }); // hoje ela não tem horário
  expect(await atrasos()).toEqual([null]);

  const id = await marcar("10:00", ANA); // começou há 10 minutos
  await marcar("15:00", ANA);
  expect(await avisar(10)).toMatchObject({ ok: true, hora: "10:00", barbeiro: "Ana" });
  expect(await atrasos()).toEqual([10, null, null]);
  expect(await avisar(0)).toMatchObject({ ok: false });

  // O barbeiro já avisou 30 minutos de atraso: chegar até a nova hora não é atraso do cliente.
  await sql`update appointments set late_min = 30, client_late_min = null where id = ${id}`;
  expect(await avisar(30)).toMatchObject({ ok: false, aviso: expect.stringContaining("30 minutos") });
  expect(await atrasos()).toEqual([null, null, null]);
  expect(await avisar(40)).toMatchObject({ ok: true });

  await sql`update appointments set starts_at = starts_at + interval '2 hours 30 minutes', ends_at = ends_at + interval '2 hours 30 minutes' where id = ${id}`;
  expect((await remarcar({ id, jid: ANA, data: "2026-12-15", hora: "16:00" }, agora)).ok).toBe(true);
  expect(await atrasos()).toEqual([null, null, null]); // horário novo, atraso zerado
});

it("falha se a IA ficar em círculos ou responder vazio", async () => {
  await expect(falar("oi")).rejects.toThrow("vazio");
  fila = Array.from({ length: 10 }, () => chama("cancelar", { agendamento_id: 1 }));
  await expect(falar("oi")).rejects.toThrow("passos");
});
