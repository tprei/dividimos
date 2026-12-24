export interface TourStep {
  target: string;
  title: string;
  description: string;
}

export const TOUR_STEPS: readonly [TourStep, TourStep] = [
  {
    target: "[data-tour='groups']",
    title: "Junte a galera num grupo",
    description: "As contas da viagem, da casa ou do rolê ficam juntas aqui.",
  },
  {
    target: "[data-tour='new-bill']",
    title: "Coloque a conta",
    description: "Digite, fale ou tire foto da nota. Cada um vê quanto pagar no Pix.",
  },
];
