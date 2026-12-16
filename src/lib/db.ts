import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL não definida. Rode: npm run setup");

// Reaproveita a conexão entre recarregamentos do Next em desenvolvimento.
const g = globalThis as unknown as { sql?: postgres.Sql };
export const sql = (g.sql ??= postgres(url, { max: 10, onnotice: () => {} }));
