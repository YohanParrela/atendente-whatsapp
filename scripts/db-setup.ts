import { readFile } from "node:fs/promises";
import { sql } from "../src/lib/db";

await sql.unsafe(await readFile("db/schema.sql", "utf8"));
console.log("Banco pronto.");
await sql.end();
