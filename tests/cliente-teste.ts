import type { Cliente } from "@config/tipos";

const dia: [string, string][] = [["09:00", "12:00"], ["13:00", "18:00"]];
export const cliente: Cliente = {
  nome: "Teste",
  assistente: "Léo",
  endereco: "Rua A, 1",
  pagamento: "Pix",
  informacoes: [],
  tom: "simpático",
  expediente: { 1: dia, 2: dia, 3: dia, 4: dia, 5: dia },
  barbeiros: [
    { id: "ana", nome: "Ana" },
    { id: "beto", nome: "Beto", expediente: { 3: [["14:00", "16:00"]] } },
  ],
  servicos: [
    { id: "corte", nome: "Corte", precoCentavos: 4500, duracaoMin: 30 },
    { id: "barba", nome: "Barba", precoCentavos: 3500, duracaoMin: 30 },
    { id: "combo", nome: "Corte + barba", precoCentavos: 7000, duracaoMin: 60, inclui: ["corte", "barba"] },
  ],
  intervaloMin: 30,
  antecedenciaMinimaMin: 30,
  antecedenciaMaximaDias: 30,
};
