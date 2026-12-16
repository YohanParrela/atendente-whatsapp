import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

process.loadEnvFile(".env");
// Os testes apagam dados: nunca usar o banco de verdade.
const url = new URL(process.env.DATABASE_URL!);
url.pathname = "/atendente_test";

const pasta = (p: string) => fileURLToPath(new URL(p, import.meta.url));
export default defineConfig({
  resolve: { alias: { "@config/cliente": pasta("./tests/cliente-teste.ts"), "@config": pasta("./config"), "@": pasta("./src") } },
  test: {
    fileParallelism: false,
    globalSetup: "./tests/preparar-banco.ts",
    env: { DATABASE_URL: url.href, WEBHOOK_SECRET: "segredo-de-teste", EVOLUTION_INSTANCE: "teste", TRANSCRIPTION_API_KEY: "teste" },
  },
});
