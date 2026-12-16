import { readFile } from "node:fs/promises";
import postgres from "postgres";

export default async function () {
  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = "/atendente_test";
  const sql = postgres(url.href, { onnotice: () => {} });
  await sql.unsafe("drop schema public cascade; create schema public;");
  await sql.unsafe(await readFile("db/schema.sql", "utf8"));
  await sql.end();
}
