import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

if (existsSync(".env")) {
  console.log(".env já existe, nada foi alterado.");
} else {
  const senhaBanco = randomBytes(24).toString("hex");
  const texto = readFileSync(".env.example", "utf8")
    .replaceAll("SENHA_DO_BANCO", senhaBanco)
    .replaceAll("SENHA_DO_PAINEL", randomBytes(5).toString("hex")) // curta para digitar no celular; o login trava após 10 erros
    .replaceAll("GERAR", () => randomBytes(24).toString("hex"));
  writeFileSync(".env", texto);
  console.log("Criei o .env. A senha do painel está em PANEL_PASSWORD. Falta preencher AI_API_KEY.");
}
