import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/evolution", () => ({ enviarTexto: vi.fn(), baixarAudio: vi.fn() }));
vi.mock("@/lib/ai", () => ({ responder: vi.fn() }));
vi.mock("@/lib/audio", () => ({ transcrever: vi.fn() }));

import { POST } from "@/app/api/webhook/route";
import { cliente } from "@config/cliente";
import { agendar, calcularAtraso, instante, local, remarcar } from "@/lib/agenda";
import { responder } from "@/lib/ai";
import { transcrever } from "@/lib/audio";
import { atender, avisarAtraso, enviarLembretes, pendentes } from "@/lib/conversas";
import { sql } from "@/lib/db";
import { baixarAudio, enviarTexto } from "@/lib/evolution";
import { falarNoTeste, JID_TESTE, limparTeste } from "@/lib/teste";

const ANA = "5514999990001@s.whatsapp.net";
const min = (n: number) => new Date(Date.now() + n * 60_000);
let n = 0;

const evento = (extra: object = {}, message: object = { conversation: "oi" }, quando = min(-1)) => ({
  event: "messages.upsert", instance: "teste",
  data: { key: { remoteJid: ANA, fromMe: false, id: `W${++n}`, ...extra }, pushName: "Ana", message, messageType: "x", messageTimestamp: Math.floor(quando.getTime() / 1000) },
});
const postar = (corpo: unknown, segredo = "segredo-de-teste") =>
  POST(new Request("http://x/api/webhook", { method: "POST", headers: { "x-webhook-secret": segredo }, body: JSON.stringify(corpo) }));
const conversa = async () => (await sql`select * from conversations where jid = ${ANA}`)[0];
const mensagens = () => sql`select role, content, processed, wa_id from messages order by id`;

beforeEach(async () => {
  vi.resetAllMocks();
  vi.mocked(responder).mockResolvedValue({ texto: "Olá!", chamarBarbeiro: null, chamadas: [] });
  vi.mocked(enviarTexto).mockImplementation(async () => `B${++n}`);
  await sql`truncate appointments, messages, conversations restart identity cascade`;
});
afterAll(() => sql.end());

describe("webhook", () => {
  it("recusa quem não tem o segredo", async () => {
    expect((await postar(evento(), "errado")).status).toBe(401);
    expect(await mensagens()).toHaveLength(0);
  });

  it("guarda a mesma mensagem só uma vez", async () => {
    const e = evento();
    await postar(e);
    expect((await postar(e)).status).toBe(200);
    expect(await mensagens()).toHaveLength(1);
  });

  it("ignora grupo, status, reação e outros eventos", async () => {
    await postar(evento({ remoteJid: "123@g.us" }));
    await postar(evento({ remoteJid: "status@broadcast" }));
    await postar(evento({}, { reactionMessage: { text: "👍" } }));
    await postar({ event: "connection.update", data: {} });
    await postar({ lixo: true });
    expect(await mensagens()).toHaveLength(0);
  });

  it("entende mensagem temporária, legenda de foto e áudio", async () => {
    await postar(evento({}, { ephemeralMessage: { message: { extendedTextMessage: { text: "sumindo" } } } }));
    await postar(evento({}, { imageMessage: { caption: "quero esse corte" } }));
    await postar(evento({}, { audioMessage: { seconds: 7 } }));
    expect((await mensagens()).map((m) => m.content)).toEqual(["sumindo", "[imagem] quero esse corte", null]);
  });

  it("não guarda nada de contato ignorado", async () => {
    await sql`insert into conversations ${sql({ jid: ANA, ignored: true })}`;
    await postar(evento());
    expect(await mensagens()).toHaveLength(0);
  });

  it("barbeiro respondeu pelo celular: a IA pausa e a espera acaba", async () => {
    await postar(evento());
    await sql`update conversations set waiting_since = now(), waiting_reason = 'x'`;
    await postar(evento({ fromMe: true }, { conversation: "deixa comigo" }));
    const c = await conversa();
    expect(c.paused_until.getTime()).toBeGreaterThan(min(110).getTime());
    expect(c.waiting_since).toBeNull();
    expect(c.name).toBe("Ana"); // o nome do barbeiro não substitui o do cliente
    expect(await pendentes()).toEqual([]);
  });

  it("eco da própria IA não pausa a conversa", async () => {
    await postar(evento());
    await atender(ANA);
    await sql`update messages set wa_id = null where role = 'ia'`; // eco chegou antes da resposta do envio
    await postar(evento({ fromMe: true }, { conversation: "Olá!" }));
    expect((await conversa()).paused_until).toBeNull();
    expect((await mensagens()).filter((m) => m.role === "ia")).toHaveLength(1);
  });
});

describe("atender", () => {
  it("espera o cliente terminar de digitar e junta as mensagens", async () => {
    await postar(evento({}, { conversation: "oi" }, min(-1)));
    await postar(evento({}, { conversation: "tem horário?" }, new Date()));
    expect(await pendentes()).toEqual([]);
    expect(await pendentes(min(1))).toEqual([ANA]);
    await atender(ANA);
    expect(vi.mocked(responder).mock.calls[0][0].map((f) => f.content)).toEqual(["oi", "tem horário?"]);
    expect(enviarTexto).toHaveBeenCalledExactlyOnceWith(ANA, "Olá!");
    expect(await pendentes(min(1))).toEqual([]);
  });

  it("mensagem que chega enquanto a IA pensa continua pendente e vai por último", async () => {
    await postar(evento());
    vi.mocked(responder).mockImplementationOnce(async () => {
      await postar(evento({}, { conversation: "é pra amanhã" }));
      return { texto: "Pra quando?", chamarBarbeiro: null, chamadas: [] };
    });
    await atender(ANA);
    expect(await pendentes(min(1))).toEqual([ANA]);
    await atender(ANA);
    expect(vi.mocked(responder).mock.calls[1][0].map((f) => f.content)).toEqual(["oi", "Pra quando?", "é pra amanhã"]);
  });

  it("não envia se o barbeiro assumir enquanto a IA pensa", async () => {
    await postar(evento());
    vi.mocked(responder).mockImplementationOnce(async () => {
      await postar(evento({ fromMe: true }, { conversation: "opa, sou eu" }));
      return { texto: "Olá!", chamarBarbeiro: null, chamadas: [] };
    });
    await atender(ANA);
    expect(enviarTexto).not.toHaveBeenCalled();
  });

  it("mensagem antiga vai para o barbeiro, sem resposta automática", async () => {
    await postar(evento({}, { conversation: "oi" }, min(-45)));
    await atender(ANA);
    expect(enviarTexto).not.toHaveBeenCalled();
    expect((await conversa()).waiting_since).not.toBeNull();
    expect(await pendentes()).toEqual([]);
  });

  it("pedido de atendimento humano pausa a IA e marca a espera", async () => {
    await postar(evento());
    vi.mocked(responder).mockResolvedValueOnce({ texto: "Já avisei!", chamarBarbeiro: "reclamação", chamadas: [] });
    await atender(ANA);
    const c = await conversa();
    expect(c.waiting_reason).toBe("reclamação");
    expect(c.paused_until).not.toBeNull();
    expect(enviarTexto).toHaveBeenCalledWith(ANA, "Já avisei!");
  });

  it("transcreve o áudio; se não der, pede para escrever", async () => {
    vi.mocked(baixarAudio).mockResolvedValue(Buffer.from("x"));
    vi.mocked(transcrever).mockResolvedValueOnce("quero cortar amanhã");
    await postar(evento({}, { audioMessage: { seconds: 7 } }));
    await atender(ANA);
    expect(vi.mocked(responder).mock.calls[0][0][0].content).toBe("quero cortar amanhã");

    await postar(evento({}, { audioMessage: { seconds: 600 } }));
    await atender(ANA);
    expect(transcrever).toHaveBeenCalledTimes(1);
    expect(vi.mocked(responder).mock.calls[1][0].at(-1)!.content).toMatch(/^\[áudio/);
  });

  it("IA fora do ar: tenta 3 vezes, depois avisa o cliente e o barbeiro", async () => {
    vi.mocked(responder).mockRejectedValue(new Error("503"));
    await postar(evento());
    await atender(ANA);
    expect(await pendentes()).toEqual([]); // espera antes de tentar de novo
    expect(await pendentes(min(5))).toEqual([ANA]);
    await atender(ANA);
    expect(enviarTexto).not.toHaveBeenCalled();
    await atender(ANA);
    expect(enviarTexto).toHaveBeenCalledTimes(1);
    expect((await conversa()).waiting_since).not.toBeNull();
    expect(await pendentes(min(5))).toEqual([]);
  });

  it("falha no envio não perde a mensagem do cliente", async () => {
    vi.mocked(enviarTexto).mockRejectedValueOnce(new Error("desconectado"));
    await postar(evento());
    await atender(ANA);
    expect((await mensagens()).filter((m) => m.role === "ia")).toHaveLength(0);
    expect(await pendentes(min(5))).toEqual([ANA]);
  });
});

describe("aviso de horário ao barbeiro", () => {
  const DONO = "5514999990099@s.whatsapp.net";
  const quinta = min(48 * 60), sexta = min(72 * 60);
  const gravar = (starts_at: Date) => sql`insert into appointments ${sql({
    jid: ANA, client_name: "Ana Paula", barber_id: "ana", service_id: "corte", price_cents: 4500, starts_at, ends_at: new Date(starts_at.getTime() + 30 * 60_000),
  })}`;
  const gravarEmAndamento = async () => {
    await sql`insert into conversations ${sql({ jid: ANA })}`;
    await gravar(min(-5));
  };
  const avisos = () => vi.mocked(enviarTexto).mock.calls.filter(([para]) => para === DONO).map(([, texto]) => texto);
  const quando = (d: Date) => `${local(d).data.slice(8)}/${local(d).data.slice(5, 7)} às ${local(d).hora}`;
  /** A IA faz isto durante a resposta. */
  const iaFaz = (acao: () => Promise<unknown>) =>
    vi.mocked(responder).mockImplementationOnce(async () => {
      await acao();
      return { texto: "Pronto!", chamarBarbeiro: null, chamadas: [] };
    });

  beforeEach(() => void (cliente.telefoneAviso = "5514999990099"));
  afterEach(() => void delete cliente.telefoneAviso);

  it("avisa quando a IA marca, com nome, telefone, serviço, barbeiro e hora", async () => {
    await postar(evento());
    iaFaz(() => gravar(quinta));
    await atender(ANA);
    expect(avisos()).toHaveLength(1);
    expect(avisos()[0]).toMatch(/Novo horário.*Ana Paula.*\+5514999990001.*Corte com Ana/s);
    expect(avisos()[0]).toContain(quando(quinta));
  });

  it("ao remarcar, mostra o horário antigo e o novo; ao cancelar, o que ficou vago", async () => {
    await postar(evento());
    await gravar(quinta);
    iaFaz(() => sql`update appointments set starts_at = ${sexta}, ends_at = ${new Date(sexta.getTime() + 30 * 60_000)}`);
    await atender(ANA);
    expect(avisos()[0]).toMatch(/Remarcado/);
    expect(avisos()[0].indexOf(quando(quinta))).toBeLessThan(avisos()[0].indexOf(quando(sexta)));
    expect(avisos()[0]).toContain(quando(quinta));

    await postar(evento());
    iaFaz(() => sql`update appointments set status = 'cancelado'`);
    await atender(ANA);
    expect(avisos()[1]).toMatch(/Cancelado/);
    expect(avisos()[1]).toContain(quando(sexta));
  });

  it("avisa que o cliente vai atrasar, mesmo com o horário já começado, e só quando o tempo muda", async () => {
    await gravarEmAndamento();
    for (const minutos of [10, 10, 20]) {
      await postar(evento());
      iaFaz(() => sql`update appointments set client_late_min = ${minutos}`);
      await atender(ANA);
    }
    expect(avisos()).toHaveLength(2);
    expect(avisos()[0]).toMatch(/atrasar uns 10 minutos.*Ana Paula.*Corte com Ana/s);
    expect(avisos()[1]).toMatch(/20 minutos/);
  });

  it("não avisa se nada mudou na agenda", async () => {
    await postar(evento());
    await gravar(quinta);
    await atender(ANA);
    expect(avisos()).toEqual([]);
  });

  it("avisa uma vez só, mesmo que a IA grave e depois falhe", async () => {
    await postar(evento());
    vi.mocked(responder).mockImplementationOnce(async () => {
      await gravar(quinta);
      throw new Error("503");
    });
    await atender(ANA);
    await atender(ANA); // nova tentativa
    expect(avisos()).toHaveLength(1);
  });

  it("falha no aviso não atrapalha a resposta ao cliente", async () => {
    await postar(evento());
    iaFaz(() => gravar(quinta));
    vi.mocked(enviarTexto).mockImplementation(async (para) => {
      if (para === DONO) throw new Error("número inválido");
      return `B${++n}`;
    });
    await atender(ANA);
    expect(enviarTexto).toHaveBeenCalledWith(ANA, "Pronto!");
    expect(await pendentes(min(5))).toEqual([]);
  });

  it("sem telefone configurado, não avisa ninguém", async () => {
    delete cliente.telefoneAviso;
    await postar(evento());
    iaFaz(() => gravar(quinta));
    await atender(ANA);
    expect(enviarTexto).toHaveBeenCalledExactlyOnceWith(ANA, "Pronto!");
  });
});

describe("lembretes", () => {
  it("lembra uma vez só, e só quem agendou pela conversa com antecedência", async () => {
    await sql`insert into conversations ${sql({ jid: ANA })}`;
    const agora = instante("2026-12-16", "08:30");
    const criar = async (hora: string, jid: string | null, servicoId = "corte") => {
      const r = await agendar({ servicoId, barbeiroId: "ana", data: "2026-12-16", hora, nome: "Ana Paula", jid }, instante("2026-12-15", "10:00"));
      if (!r.ok) throw new Error(r.motivo);
      return r.agendamento.id;
    };
    await criar("10:00", ANA, "corte+corte");
    await criar("11:00", null); // marcado no painel
    await criar("15:00", ANA); // ainda longe
    const emCima = await criar("09:30", ANA);
    await sql`update appointments set created_at = ${instante("2026-12-15", "10:00")}`;
    await sql`update appointments set created_at = ${instante("2026-12-16", "08:20")} where id = ${emCima}`;

    await enviarLembretes(agora);
    await enviarLembretes(agora);
    expect(enviarTexto).toHaveBeenCalledTimes(1);
    expect(vi.mocked(enviarTexto).mock.calls[0][1]).toMatch(/Ana.*Corte \+ Corte.*10:00/s);
  });
});

describe("conversa de teste do painel", () => {
  const marcar = async (jid: string, hora: string) => {
    const r = await agendar({ servicoId: "corte", barbeiroId: "ana", data: "2026-12-16", hora, nome: "Ana", jid }, instante("2026-12-15", "10:00"));
    if (!r.ok) throw new Error(r.motivo);
  };

  it("a IA recebe a conversa inteira, na ordem, e as respostas ficam guardadas", async () => {
    await falarNoTeste("oi");
    await falarNoTeste("tem horário?");
    expect(vi.mocked(responder).mock.calls[1][0]).toEqual([
      { role: "cliente", content: "oi" }, { role: "ia", content: "Olá!" }, { role: "cliente", content: "tem horário?" },
    ]);
    expect((await mensagens()).map((m) => m.role)).toEqual(["cliente", "ia", "cliente", "ia"]);
  });

  it("nunca manda nada pelo WhatsApp: nem resposta, nem lembrete, nem aviso ao barbeiro", async () => {
    vi.mocked(responder).mockResolvedValue({ texto: "Já avisei!", chamarBarbeiro: "reclamação", chamadas: [] });
    await falarNoTeste("quero falar com o dono");
    await marcar(JID_TESTE, "10:00");
    await sql`update appointments set created_at = ${instante("2026-12-15", "10:00")}`;
    expect(await pendentes(min(5))).toEqual([]);
    await enviarLembretes(instante("2026-12-16", "08:30"));
    expect(enviarTexto).not.toHaveBeenCalled();
    const [c] = await sql`select * from conversations where jid = ${JID_TESTE}`;
    expect(c.waiting_reason).toBe("reclamação"); // a tela mostra o motivo
    expect(c.waiting_since).toBeNull(); // mas ninguém fica esperando de verdade
  });

  it("se a IA falhar, a mensagem não fica guardada e dá para tentar de novo", async () => {
    vi.mocked(responder).mockRejectedValueOnce(new Error("503"));
    await expect(falarNoTeste("oi")).rejects.toThrow("503");
    expect(await mensagens()).toHaveLength(0);
    await falarNoTeste("oi");
    expect(await mensagens()).toHaveLength(2);
  });

  it("limpar apaga só o que é de teste", async () => {
    await postar(evento());
    await falarNoTeste("oi");
    await marcar(ANA, "10:00");
    await marcar(JID_TESTE, "11:00");
    await limparTeste();
    expect((await sql`select jid from conversations`).map((c) => c.jid)).toEqual([ANA]);
    expect((await sql`select jid from appointments`).map((a) => a.jid)).toEqual([ANA]);
    expect(await mensagens()).toHaveLength(1);
  });
});

describe("atraso do barbeiro", () => {
  const BIA = "5514999990002@s.whatsapp.net";
  const DIA = "2026-12-16";
  const as = (hora: string) => instante(DIA, hora);
  const criar = async (inicio: string, fim: string, extra: object = {}) => {
    const [l] = await sql`insert into appointments ${sql({
      jid: ANA, client_name: "Ana Paula", barber_id: "ana", service_id: "corte", price_cents: 4500, starts_at: as(inicio), ends_at: as(fim), ...extra,
    })} returning id`;
    return Number(l.id);
  };
  const atraso = async (minutos: number, agora: string) => (await calcularAtraso("ana", minutos, as(agora))).map((a) => `${a.hora}>${a.novaHora}`);
  beforeEach(() => sql`insert into conversations ${sql([{ jid: ANA, ignored: false }, { jid: BIA, ignored: true }])}`);

  it("empurra os horários colados até um espaço vazio absorver o atraso", async () => {
    await criar("10:00", "10:30");
    await criar("10:30", "11:00");
    await criar("11:00", "11:30");
    await criar("11:40", "12:10"); // 10 minutos de folga
    await criar("14:00", "14:30");
    await criar("10:30", "11:00", { barber_id: "beto" });
    expect(await atraso(15, "10:20")).toEqual(["10:30>10:45", "11:00>11:15", "11:40>11:45"]);
  });

  it("quem já deveria ter começado conta como o atendimento atual", async () => {
    await criar("10:30", "11:00");
    await criar("11:00", "11:30");
    expect(await atraso(15, "10:35")).toEqual(["11:00>11:15"]);
  });

  it("atendimento que passou do fim pode caber no espaço vazio", async () => {
    await criar("10:00", "10:30");
    await criar("11:00", "11:30");
    expect(await atraso(15, "10:35")).toEqual([]);
  });

  it("sem ninguém na cadeira, o próximo começa atrasado", async () => {
    await criar("09:00", "09:30");
    await criar("13:00", "13:30");
    expect(await atraso(15, "08:50")).toEqual(["09:00>09:15"]);
    expect(await atraso(15, "12:50")).toEqual(["13:00>13:15"]);
    expect(await atraso(15, "18:00")).toEqual([]);
  });

  it("bloqueio não muda de lugar, mas segura quem vem depois", async () => {
    await criar("11:30", "12:00");
    await criar("12:00", "13:00", { kind: "bloqueio", jid: null, client_name: null, service_id: null });
    await criar("13:00", "13:30");
    expect(await atraso(30, "11:50")).toEqual([]);
    expect(await atraso(15, "12:50")).toEqual(["13:00>13:15"]);
  });

  it("avisa só quem o barbeiro viu na lista e marcou pelo WhatsApp, uma vez", async () => {
    await criar("10:00", "10:30");
    const ana = await criar("10:30", "11:00");
    const aMao = await criar("11:00", "11:30", { jid: null });
    const ignorado = await criar("11:30", "12:00", { jid: BIA });
    const novo = await criar("12:00", "12:30"); // entrou depois que a lista foi mostrada
    expect((await calcularAtraso("ana", 15, as("10:20"))).map((a) => a.aviso)).toEqual(["enviar", "sem_whatsapp", "sem_whatsapp", "enviar"]);

    const vistos = [ana, aMao, ignorado];
    expect(await avisarAtraso("ana", 15, vistos, as("10:20"))).toBe(0);
    expect(await avisarAtraso("ana", 15, vistos, as("10:20"))).toBe(0); // toque duplo
    expect(enviarTexto).toHaveBeenCalledTimes(1);
    expect(vi.mocked(enviarTexto).mock.calls[0]).toEqual([ANA, expect.stringMatching(/Ana!.*Ana.*15 minutos.*10:30.*10:45/s)]);
    expect((await mensagens()).map((m) => m.role)).toEqual(["ia"]); // a IA sabe do aviso se o cliente responder
    expect((await calcularAtraso("ana", 15, as("10:20"))).map((a) => a.aviso)).toEqual(["enviado", "sem_whatsapp", "sem_whatsapp", "enviar"]);

    await avisarAtraso("ana", 30, [ana], as("10:20")); // o atraso aumentou
    expect(vi.mocked(enviarTexto).mock.calls[1][1]).toMatch(/30 minutos.*11:00/s);
    expect(novo).toBeGreaterThan(0);
  });

  it("se o envio falhar, conta a falha e deixa tentar de novo", async () => {
    const ana = await criar("10:30", "11:00");
    vi.mocked(enviarTexto).mockRejectedValueOnce(new Error("desconectado"));
    expect(await avisarAtraso("ana", 15, [ana], as("10:20"))).toBe(1);
    expect(await avisarAtraso("ana", 15, [ana], as("10:20"))).toBe(0);
    expect(enviarTexto).toHaveBeenCalledTimes(2);
  });

  it("quem foi avisado do atraso não recebe o lembrete com a hora antiga; se remarcar, volta a receber", async () => {
    const ana = await criar("10:30", "11:00", { created_at: instante("2026-12-14", "10:00") });
    await avisarAtraso("ana", 15, [ana], as("09:00"));
    await enviarLembretes(as("09:05"));
    expect(enviarTexto).toHaveBeenCalledTimes(1);
    expect((await remarcar({ id: ana, jid: ANA, data: DIA, hora: "15:00" }, as("09:10"))).ok).toBe(true);
    await enviarLembretes(as("13:30"));
    expect(enviarTexto).toHaveBeenCalledTimes(2);
  });
});
