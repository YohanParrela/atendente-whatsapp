import type { Cliente } from "./tipos";

// Barbearia fictícia da demonstração. Para um cliente novo, troque só este arquivo e o .env.
export const cliente: Cliente = {
  nome: "Barbearia Modelo",
  assistente: "Léo",
  endereco: "Rua Exemplo, 123, Centro, Bauru/SP",
  pagamento: "Pix, dinheiro, débito e crédito",
  informacoes: ["Crianças são bem-vindas a partir de 3 anos.", "Tolerância de 10 minutos de atraso."],
  tom: "simpático, direto e informal, como um atendente de barbearia do interior de São Paulo",
  expediente: {
    2: [["09:00", "12:00"], ["13:00", "20:00"]],
    3: [["09:00", "12:00"], ["13:00", "20:00"]],
    4: [["09:00", "12:00"], ["13:00", "20:00"]],
    5: [["09:00", "12:00"], ["13:00", "20:00"]],
    6: [["09:00", "18:00"]],
  },
  barbeiros: [
    { id: "rafa", nome: "Rafa" },
    { id: "bruno", nome: "Bruno" },
  ],
  servicos: [
    { id: "corte", nome: "Corte", precoCentavos: 4500, duracaoMin: 30 },
    { id: "barba", nome: "Barba", precoCentavos: 3500, duracaoMin: 30 },
    { id: "corte-barba", nome: "Corte + barba", precoCentavos: 7000, duracaoMin: 60, inclui: ["corte", "barba"] },
    { id: "sobrancelha", nome: "Sobrancelha", precoCentavos: 1500, duracaoMin: 15 },
  ],
  intervaloMin: 30,
  antecedenciaMinimaMin: 30,
  antecedenciaMaximaDias: 30,
};
