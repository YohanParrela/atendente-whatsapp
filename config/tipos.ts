/** Dias da semana: 1 = segunda ... 7 = domingo. Dia ausente = fechado. */
export type Expediente = Partial<Record<1 | 2 | 3 | 4 | 5 | 6 | 7, [inicio: string, fim: string][]>>;

export type Cliente = {
  nome: string;
  assistente: string;
  endereco: string;
  pagamento: string;
  /** Fatos extras que a IA pode contar aos clientes. O que não estiver aqui, ela não inventa. */
  informacoes: string[];
  tom: string;
  expediente: Expediente;
  barbeiros: { id: string; nome: string; expediente?: Expediente }[];
  /** "inclui": ids dos serviços que o combinado substitui. Quem pede os dois separados paga o preço do combinado. */
  servicos: { id: string; nome: string; precoCentavos: number; duracaoMin: number; inclui?: string[] }[];
  /** Espaço entre os horários oferecidos. */
  intervaloMin: number;
  antecedenciaMinimaMin: number;
  antecedenciaMaximaDias: number;
  /**
   * WhatsApp da equipe que recebe avisos: horário marcado, remarcado ou cancelado pela IA, e pedido de atendimento humano.
   * Ex.: "5514999999999". Use um número diferente do conectado, porque mensagem para si mesmo não toca. A IA não responde este número.
   */
  telefoneAviso?: string;
};
