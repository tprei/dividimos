import type { StoryStep } from "./story-step";

export interface IntroSlide {
  step: StoryStep;
  title: string;
  support: string;
}

export const INTRO_SLIDES: readonly IntroSlide[] = [
  {
    step: "eat",
    title: "Come e bebe tranquilo",
    support: "Quando a notinha chegar, ninguém precisa fazer conta",
  },
  {
    step: "scan",
    title: "Escaneia a notinha",
    support: "Tira uma foto do cupom e os itens aparecem sozinhos",
  },
  {
    step: "pick",
    title: "Marca só o que é seu",
    support: "Cada um toca no que comeu e bebeu",
  },
  {
    step: "settle",
    title: "Acerta no Pix",
    support: "O QR já sai com a sua parte, é só escanear e pagar",
  },
];

export const LOGIN_SLIDE_TITLE = "Entrar";
