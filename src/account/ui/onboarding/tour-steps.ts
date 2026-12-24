export interface TourStep {
  target: string;
  title: string;
  description: string;
  placement: "top" | "bottom";
}

export const TOUR_STEPS: TourStep[] = [
  {
    target: "[data-tour='balance-card']",
    title: "Seu saldo",
    description: "O que você tem a pagar e a receber.",
    placement: "bottom",
  },
  {
    target: "[data-tour='quick-actions']",
    title: "Ações rápidas",
    description: "Contas, cupons e convites.",
    placement: "bottom",
  },
  {
    target: "[data-tour='debt-lists']",
    title: "Quem deve o quê",
    description: "Seus acertos com cada pessoa.",
    placement: "top",
  },
  {
    target: "[data-tour='nav-bar']",
    title: "Navegação",
    description: "Conversas, grupos e seu perfil.",
    placement: "top",
  },
];
