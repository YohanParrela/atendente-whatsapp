import { cliente } from "@config/cliente";
import { acharServico, calcularAtraso, local } from "./agenda";
import { responder, type Fala } from "./ai";
import { transcrever } from "./audio";
import { sql } from "./db";
import { baixarAudio, enviarTexto } from "./evolution";

const SILENCIO_S = 8; // espera o cliente terminar de mandar mensagens picadas
const PAUSA_MIN = 120;
const VELHA_MIN = 30;
const MAX_AUDIO_S = 180;
const MAX_TENTATIVAS = 3;
const MAX_RESPOSTAS_DIA = 60; // por contato: segura custo e robôs conversando com a IA
const DESCULPA = "Oi! Tive um probleminha aqui e não consegui te responder agora. Já avisei a equipe, e alguém fala com você assim que puder.";
const SEM_AUDIO = "[áudio que não consegui ouvir]";

const aviso = () => (cliente.telefoneAviso ? `${cliente.telefoneAviso}@s.whatsapp.net` : null);

// ---- Entrada ----

type Evento = {
  event?: string;
  data?: { key?: { remoteJid?: string; fromMe?: boolean; id?: string }; pushName?: string; message?: any; messageTimestamp?: number };
};

const MIDIAS = { imageMessage: "imagem", videoMessage: "vídeo", documentMessage: "documento", stickerMessage: "figurinha", locationMessage: "localização", contactMessage: "contato" };

function extrair(m: any): { texto: string | null; segundos: number | null } | null {
  const dentro = m?.ephemeralMessage?.message ?? m?.viewOnceMessageV2?.message;
  if (dentro) return extrair(dentro);
  const texto = m?.conversation ?? m?.extendedTextMessage?.text;
  if (typeof texto === "string" && texto.trim()) return { texto: texto.trim().slice(0, 4000), segundos: null };
  if (m?.audioMessage) return { texto: null, segundos: Number(m.audioMessage.seconds) || 0 };
  for (const [tipo, nome] of Object.entries(MIDIAS)) if (m?.[tipo]) return { texto: `[${nome}] ${m[tipo].caption ?? ""}`.trim(), segundos: null };
  return null; // reação, enquete, mensagem de sistema...
}

export async function receber(e: Evento): Promise<void> {
  const key = e.data?.key;
  if (e.event !== "messages.upsert" || !key?.id || !key.remoteJid) return;
  const jid = key.remoteJid;
  if (!/@(s\.whatsapp\.net|lid)$/.test(jid) || jid === aviso()) return;
  const conteudo = extrair(e.data!.message);
  if (!conteudo) return;
  const quando = new Date((e.data!.messageTimestamp ?? Date.now() / 1000) * 1000);
  const nome = key.fromMe ? null : (e.data!.pushName?.slice(0, 80) ?? null);

  await sql.begin(async (tx) => {
    const [c] = await tx`
      insert into conversations (jid, name) values (${jid}, ${nome})
      on conflict (jid) do update set name = coalesce(excluded.name, conversations.name) returning ignored`;
    if (c.ignored) return;

    if (key.fromMe) {
      // O WhatsApp devolve também o que a própria IA enviou. Isso não é o barbeiro assumindo a conversa.
      const eco = await tx`
        update messages set wa_id = ${key.id!} where id = (
          select id from messages where jid = ${jid} and role = 'ia' and wa_id is null and content = ${conteudo.texto}
            and created_at > now() - interval '2 minutes' order by id desc limit 1)
          and not exists (select 1 from messages where wa_id = ${key.id!})`;
      if (eco.count) return;
    }
    const nova = await tx`
      insert into messages ${tx({
        wa_id: key.id!, jid, role: key.fromMe ? "barbeiro" : "cliente", content: conteudo.texto ?? (key.fromMe ? "[áudio]" : null),
        audio_seconds: conteudo.segundos, processed: Boolean(key.fromMe), created_at: quando,
      })} on conflict (wa_id) do nothing`;
    if (nova.count && key.fromMe) {
      await tx`update messages set processed = true where jid = ${jid}`;
      await tx`update conversations set paused_until = now() + ${PAUSA_MIN + " minutes"}::interval, waiting_since = null, waiting_reason = null where jid = ${jid}`;
    }
  });
}

// ---- Saída ----

/** Registra antes de enviar, para reconhecer o eco mesmo que ele chegue antes da resposta do envio. */
async function enviar(jid: string, texto: string): Promise<void> {
  const [{ id }] = await sql`insert into messages ${sql({ jid, role: "ia", content: texto })} returning id`;
  try {
    const waId = await enviarTexto(jid, texto);
    await sql`update messages set wa_id = ${waId} where id = ${id} and wa_id is null`;
  } catch (e) {
    // Tempo esgotado = pode ter chegado. Melhor não repetir do que responder em dobro.
    if ((e as Error).name === "TimeoutError") return;
    await sql`delete from messages where id = ${id}`;
    throw e;
  }
}

const telefone = (jid: string) => (jid.endsWith("@s.whatsapp.net") ? ` (+${jid.split("@")[0]})` : "");

async function chamarBarbeiro(jid: string, motivo: string): Promise<void> {
  const [c] = await sql`
    update conversations set waiting_since = coalesce(waiting_since, now()), waiting_reason = ${motivo} where jid = ${jid} returning name`;
  const para = aviso();
  if (!para) return;
  await enviarTexto(para, `🔔 ${c?.name ?? "Cliente"}${telefone(jid)} precisa de você: ${motivo}`).catch((e) => console.error("aviso ao barbeiro falhou:", e));
}

/** Horários do contato que ainda não terminaram, por id, já escritos para o barbeiro ler. */
async function horariosDe(jid: string, agora: Date) {
  const linhas = await sql`
    select * from appointments where jid = ${jid} and kind = 'agendamento' and status = 'confirmado' and ends_at > ${agora} order by starts_at`;
  return new Map(linhas.map((l) => {
    const { data, hora } = local(l.starts_at);
    const dia = Temporal.PlainDate.from(data).toLocaleString("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit" });
    const barbeiro = cliente.barbeiros.find((b) => b.id === l.barber_id)?.nome ?? l.barber_id;
    return [l.id as string, { nome: l.client_name as string, atraso: l.client_late_min as number | null, texto: `${acharServico(l.service_id)?.nome ?? l.service_id} com ${barbeiro}, ${dia} às ${hora}` }];
  }));
}

/** Compara a agenda do contato antes e depois da resposta da IA e conta ao barbeiro o que mudou. */
async function avisarMudancas(para: string, jid: string, antes: Awaited<ReturnType<typeof horariosDe>>, agora: Date): Promise<void> {
  const depois = await horariosDe(jid, agora);
  const avisos: string[] = [];
  for (const [id, { nome, texto, atraso }] of depois) {
    const velho = antes.get(id);
    if (!velho) avisos.push(`✅ Novo horário: ${nome}${telefone(jid)}\n${texto}`);
    else if (velho.texto !== texto) avisos.push(`🔄 Remarcado: ${nome}${telefone(jid)}\nDe: ${velho.texto}\nPara: ${texto}`);
    if (atraso && atraso !== velho?.atraso) avisos.push(`⏰ Vai atrasar uns ${atraso} minutos: ${nome}${telefone(jid)}\n${texto}`);
  }
  for (const [id, { nome, texto }] of antes) if (!depois.has(id)) avisos.push(`❌ Cancelado: ${nome}${telefone(jid)}\n${texto}`);
  if (avisos.length) await enviarTexto(para, avisos.join("\n\n"));
}

/** Conversas prontas para a IA responder agora. */
export async function pendentes(agora = new Date()): Promise<string[]> {
  const linhas = await sql`
    select m.jid from messages m join conversations c using (jid)
    where not m.processed and not c.ignored
      and (c.paused_until is null or c.paused_until < ${agora}) and (c.retry_at is null or c.retry_at < ${agora})
    group by m.jid having max(m.created_at) < ${new Date(agora.getTime() - SILENCIO_S * 1000)}`;
  return linhas.map((l) => l.jid);
}

async function ouvirAudios(jid: string): Promise<void> {
  const audios = await sql`select id, wa_id, audio_seconds from messages where jid = ${jid} and not processed and content is null order by id`;
  for (const a of audios) {
    let texto = "";
    if (process.env.TRANSCRIPTION_API_KEY && a.audio_seconds <= MAX_AUDIO_S)
      texto = await baixarAudio(a.wa_id).then(transcrever).catch((e) => (console.error("transcrição falhou:", e), ""));
    await sql`update messages set content = ${texto || SEM_AUDIO} where id = ${a.id}`;
  }
}

export async function atender(jid: string): Promise<void> {
  const para = aviso();
  if (!para) return responderCliente(jid);
  const agora = new Date(); // o mesmo instante nas duas leituras: horário que começou no meio não parece cancelado
  const antes = await horariosDe(jid, agora);
  try {
    await responderCliente(jid);
  } finally {
    // Mesmo se a resposta falhar, porque a IA pode ter gravado antes da falha.
    await avisarMudancas(para, jid, antes, agora).catch((e) => console.error("aviso de horário falhou:", e));
  }
}

async function responderCliente(jid: string): Promise<void> {
  const novas = await sql`select id, created_at from messages where jid = ${jid} and not processed order by id`;
  if (!novas.length) return;
  const ids = novas.map((m) => m.id);
  const concluir = async () => {
    await sql`update messages set processed = true where id in ${sql(ids)}`;
    await sql`update conversations set attempts = 0, retry_at = null where jid = ${jid}`;
  };

  if (novas.at(-1)!.created_at.getTime() < Date.now() - VELHA_MIN * 60_000) {
    await concluir();
    return chamarBarbeiro(jid, `Mensagem sem resposta há mais de ${VELHA_MIN} minutos`);
  }
  const [{ n }] = await sql`select count(*)::int as n from messages where jid = ${jid} and role = 'ia' and created_at > now() - interval '1 day'`;
  if (n >= MAX_RESPOSTAS_DIA) {
    await concluir();
    return chamarBarbeiro(jid, "Conversa muito longa hoje, a IA parou de responder");
  }

  await ouvirAudios(jid);
  // O que ainda não foi respondido vai por último, mesmo que tenha chegado antes da última resposta da IA.
  const historico = await sql<Fala[]>`
    select role, content from (
      select * from messages where jid = ${jid} and created_at > now() - interval '3 days' and content is not null
      order by processed, id desc limit 30
    ) t order by processed desc, id`;
  const [antes] = await sql`select name, attempts from conversations where jid = ${jid}`;

  let r;
  try {
    r = await responder([...historico], { jid, nome: antes.name });
  } catch (e) {
    console.error(`IA falhou para uma conversa (tentativa ${antes.attempts + 1}):`, e);
    if (antes.attempts + 1 < MAX_TENTATIVAS) {
      await sql`update conversations set attempts = attempts + 1, retry_at = now() + (attempts + 1) * interval '20 seconds' where jid = ${jid}`;
      return;
    }
    r = { texto: DESCULPA, chamarBarbeiro: "A IA falhou e não conseguiu responder" };
  }

  const [agora] = await sql`select ignored or coalesce(paused_until > now(), false) as assumida from conversations where jid = ${jid}`;
  if (agora.assumida) return concluir();

  try {
    await enviar(jid, r.texto);
  } catch (e) {
    // Sem conexão: a mensagem continua pendente. Se demorar demais, a regra dos 30 minutos passa para o barbeiro.
    console.error("envio falhou:", e);
    await sql`update conversations set retry_at = now() + interval '1 minute' where jid = ${jid}`;
    return;
  }
  await concluir();
  if (r.chamarBarbeiro) {
    await sql`update conversations set paused_until = now() + ${PAUSA_MIN + " minutes"}::interval where jid = ${jid}`;
    await chamarBarbeiro(jid, r.chamarBarbeiro);
  }
}

// ---- Lembretes ----

export async function enviarLembretes(agora = new Date()): Promise<void> {
  // Marca antes de enviar: na dúvida, é melhor faltar um lembrete do que mandar dois.
  const linhas = await sql`
    update appointments a set reminded_at = ${agora} from conversations c
    where a.jid = c.jid and not c.ignored and a.kind = 'agendamento' and a.status = 'confirmado' and a.reminded_at is null
      and a.starts_at > ${agora} and a.starts_at <= ${agora}::timestamptz + interval '2 hours'
      and a.created_at < a.starts_at - interval '3 hours'
      and a.late_min is null -- quem foi avisado de atraso já foi lembrado, e com a hora certa
    returning a.*`;
  for (const l of linhas) {
    const servico = acharServico(l.service_id)?.nome ?? "horário";
    const barbeiro = cliente.barbeiros.find((b) => b.id === l.barber_id)?.nome ?? "a equipe";
    const texto = `Oi, ${l.client_name.split(" ")[0]}! Passando pra lembrar: ${servico} com ${barbeiro} hoje às ${local(l.starts_at).hora}. Se não puder vir, é só me avisar por aqui.`;
    await enviar(l.jid, texto).catch((e) => console.error("lembrete falhou:", e));
  }
}

/** Avisa do atraso só os clientes que o barbeiro viu na lista. Devolve quantos envios falharam. */
export async function avisarAtraso(barbeiroId: string, minutos: number, vistos: number[], agora = new Date()): Promise<number> {
  const barbeiro = cliente.barbeiros.find((b) => b.id === barbeiroId)?.nome ?? "a equipe";
  let falhas = 0;
  for (const a of await calcularAtraso(barbeiroId, minutos, agora)) {
    if (a.aviso !== "enviar" || !vistos.includes(a.id)) continue;
    // Marca antes de enviar, para um toque duplo não mandar duas vezes.
    const [l] = await sql`
      update appointments set late_min = ${a.minutos}
      where id = ${a.id} and status = 'confirmado' and late_min is distinct from ${a.minutos} returning jid`;
    if (!l) continue;
    const texto = `Oi, ${a.nome.split(" ")[0]}! O atendimento com ${barbeiro} está uns ${a.minutos} minutos atrasado. Seu horário das ${a.hora} deve começar por volta das ${a.novaHora}. Se não der para você, me avisa por aqui.`;
    try {
      await enviar(l.jid, texto);
    } catch (e) {
      falhas++;
      console.error("aviso de atraso falhou:", e);
      await sql`update appointments set late_min = null where id = ${a.id}`;
    }
  }
  return falhas;
}

/** Apaga conversas antigas: guarda só o necessário dos dados dos clientes. */
export async function limparAntigas(): Promise<void> {
  await sql`delete from messages where created_at < now() - interval '90 days'`;
}
