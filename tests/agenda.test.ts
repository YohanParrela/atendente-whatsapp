import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { agendaDoDia, agendar, bloquear, cancelar, horariosLivres, instante, meusAgendamentos, remarcar } from "@/lib/agenda";
import { sql } from "@/lib/db";

const ANA = "5514999990001@s.whatsapp.net";
const BIA = "5514999990002@s.whatsapp.net";
const agora = instante("2026-12-15", "10:10"); // terça
const QUARTA = "2026-12-16";

beforeEach(async () => {
  await sql`truncate appointments, messages, conversations restart identity cascade`;
  await sql`insert into conversations ${sql([{ jid: ANA }, { jid: BIA }])}`;
});
afterAll(() => sql.end());

const pedido = { servicoId: "corte", barbeiroId: "ana", data: QUARTA, hora: "10:00", nome: "Ana Paula", jid: ANA };
const horas = async (p: Parameters<typeof horariosLivres>[0], quem = "ana") =>
  (await horariosLivres(p, agora)).find((b) => b.barbeiroId === quem)?.horas ?? [];

describe("horários livres", () => {
  it("respeita expediente, almoço e duração do serviço", async () => {
    const h = await horas({ servicoId: "combo", data: QUARTA });
    expect(h[0]).toBe("09:00");
    expect(h).toContain("11:00");
    expect(h).not.toContain("11:30"); // invadiria o almoço
    expect(h.at(-1)).toBe("17:00"); // 17:30 passaria do fechamento
  });

  it("usa o expediente próprio do barbeiro", async () => {
    expect(await horas({ servicoId: "corte", data: QUARTA }, "beto")).toEqual(["14:00", "14:30", "15:00", "15:30"]);
  });

  it("não oferece horário passado nem em cima da hora", async () => {
    expect((await horas({ servicoId: "corte", data: "2026-12-15" }))[0]).toBe("11:00"); // 10:10 + 30 min
  });

  it("não oferece dia fechado, passado ou distante demais", async () => {
    for (const data of ["2026-12-20", "2026-12-14", "2027-03-01"]) expect(await horariosLivres({ servicoId: "corte", data }, agora)).toEqual([]);
  });

  it("tira horários ocupados e bloqueados", async () => {
    await agendar(pedido, agora);
    await bloquear({ barbeiroId: "ana", data: QUARTA, inicio: "14:15", fim: "15:00" });
    const h = await horas({ servicoId: "corte", data: QUARTA });
    expect(h).not.toContain("10:00");
    expect(h).toContain("10:30");
    expect(h).not.toContain("14:00"); // 14:00–14:30 esbarra no bloqueio
    expect(h).not.toContain("14:30");
    expect(h).toContain("15:00");
  });

  it("recusa data inválida e serviço inexistente", async () => {
    expect(await horariosLivres({ servicoId: "corte", data: "2026-02-31" }, agora)).toEqual([]);
    expect(await horariosLivres({ servicoId: "luzes", data: QUARTA }, agora)).toEqual([]);
  });
});

describe("agendar", () => {
  it("grava no fuso de São Paulo com preço e duração do serviço", async () => {
    const r = await agendar(pedido, agora);
    expect(r).toMatchObject({ ok: true });
    const [linha] = await sql`select * from appointments`;
    expect(linha.starts_at.toISOString()).toBe("2026-12-16T13:00:00.000Z");
    expect(linha.ends_at.toISOString()).toBe("2026-12-16T13:30:00.000Z");
    expect(linha.price_cents).toBe(4500);
  });

  it("vários serviços viram um horário só, com preço e duração somados", async () => {
    const p = { ...pedido, servicoId: "combo+corte" };
    expect(await horas({ servicoId: "combo+corte", data: QUARTA })).not.toContain("11:00"); // 1h30 invadiria o almoço
    expect(await agendar(p, agora)).toMatchObject({ ok: true, agendamento: { servico: "Corte + barba + Corte", precoCentavos: 11500 } });
    expect(await agendaDoDia(QUARTA)).toMatchObject([{ inicio: "10:00", fim: "11:30", servico: "Corte + barba + Corte" }]);
    const [{ id }] = await meusAgendamentos(ANA, agora);
    expect((await remarcar({ id, jid: ANA, data: QUARTA, hora: "14:00" }, agora)).ok).toBe(true);
    expect(await agendaDoDia(QUARTA)).toMatchObject([{ inicio: "14:00", fim: "15:30" }]);
    expect(await agendar({ ...pedido, servicoId: "corte+luzes" }, agora)).toMatchObject({ ok: false, motivo: "servico_invalido" });
  });

  it("só um vence quando dois clientes pedem o mesmo horário ao mesmo tempo", async () => {
    const r = await Promise.all([agendar(pedido, agora), agendar({ ...pedido, jid: BIA, nome: "Bia" }, agora)]);
    expect(r.filter((x) => x.ok)).toHaveLength(1);
    expect(r.find((x) => !x.ok)).toMatchObject({ motivo: "ocupado" });
    expect(await sql`select 1 from appointments`).toHaveLength(1);
  });

  it("sem preferência de barbeiro, usa quem estiver livre", async () => {
    const p = { ...pedido, hora: "14:00" };
    await agendar(p, agora);
    expect(await agendar({ ...p, barbeiroId: undefined, jid: BIA }, agora)).toMatchObject({ ok: true, agendamento: { barbeiro: "Beto" } });
  });

  it("recusa horário fora do expediente", async () => {
    for (const hora of ["07:00", "12:00", "18:00", "10:07", "25:00"]) expect((await agendar({ ...pedido, hora }, agora)).ok).toBe(false);
  });

  it("barbeiro pode marcar fora do expediente pelo painel, mas não sobrepor", async () => {
    const p = { ...pedido, hora: "20:10", jid: null, manual: true };
    expect((await agendar(p, agora)).ok).toBe(true);
    expect(await agendar({ ...p, hora: "20:30" }, agora)).toMatchObject({ ok: false, motivo: "ocupado" });
  });

  it("limita a 3 horários futuros por telefone", async () => {
    for (const hora of ["09:00", "09:30", "10:00"]) expect((await agendar({ ...pedido, hora }, agora)).ok).toBe(true);
    expect(await agendar({ ...pedido, hora: "10:30" }, agora)).toMatchObject({ ok: false, motivo: "limite" });
  });
});

describe("cancelar e remarcar", () => {
  const criar = async () => {
    const r = await agendar(pedido, agora);
    if (!r.ok) throw new Error(r.motivo);
    return r.agendamento.id;
  };

  it("cancelar devolve a vaga", async () => {
    const id = await criar();
    expect(await cancelar({ id, jid: ANA }, agora)).toBe(true);
    expect(await horas({ servicoId: "corte", data: QUARTA })).toContain("10:00");
    expect(await meusAgendamentos(ANA, agora)).toEqual([]);
  });

  it("outro telefone não cancela nem remarca", async () => {
    const id = await criar();
    expect(await cancelar({ id, jid: BIA }, agora)).toBe(false);
    expect(await remarcar({ id, jid: BIA, data: QUARTA, hora: "11:00" }, agora)).toMatchObject({ ok: false, motivo: "nao_encontrado" });
    expect(await meusAgendamentos(ANA, agora)).toHaveLength(1);
  });

  it("remarcar troca o horário e permite encostar no próprio horário antigo", async () => {
    const r = await agendar({ ...pedido, servicoId: "combo" }, agora);
    if (!r.ok) throw new Error();
    expect(await remarcar({ id: r.agendamento.id, jid: ANA, data: QUARTA, hora: "10:30" }, agora)).toMatchObject({ ok: true, agendamento: { hora: "10:30" } });
    expect(await horas({ servicoId: "corte", data: QUARTA })).toContain("10:00");
  });

  it("se o novo horário falhar, o antigo continua valendo", async () => {
    const id = await criar();
    await agendar({ ...pedido, hora: "11:00", jid: BIA }, agora);
    expect(await remarcar({ id, jid: ANA, data: QUARTA, hora: "11:00" }, agora)).toMatchObject({ ok: false, motivo: "ocupado" });
    expect(await meusAgendamentos(ANA, agora)).toMatchObject([{ hora: "10:00" }]);
  });

  it("bloqueio não apaga agendamento existente", async () => {
    await criar();
    expect(await bloquear({ barbeiroId: "ana", data: QUARTA, inicio: "09:00", fim: "11:00" })).toBe(false);
    expect(await agendaDoDia(QUARTA)).toHaveLength(1);
  });
});
