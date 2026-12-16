import OpenAI, { toFile } from "openai";
import { cliente } from "@config/cliente";

export async function transcrever(audio: Buffer): Promise<string> {
  const ia = new OpenAI({ baseURL: process.env.TRANSCRIPTION_BASE_URL, apiKey: process.env.TRANSCRIPTION_API_KEY, timeout: 30_000 });
  const r = await ia.audio.transcriptions.create({
    file: await toFile(audio, "audio.ogg", { type: "audio/ogg" }),
    model: process.env.TRANSCRIPTION_MODEL!,
    language: "pt",
    // Ajuda a acertar os nomes próprios.
    prompt: [cliente.nome, ...cliente.barbeiros.map((b) => b.nome), ...cliente.servicos.map((s) => s.nome)].join(", "),
  });
  return r.text.trim();
}
