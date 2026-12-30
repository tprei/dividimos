import { guideRoom, type GuideAction, type GuideRole, type GuideRoom } from "@/rooms/ui/guide/guide-room";

export type GuideStep =
  | { kind: "tap"; at: string; action: GuideAction }
  | { kind: "alone"; action: GuideAction }
  | { kind: "drag"; at: string; itemId: "fries"; from: number; to: number };

export interface GuideSlide {
  title: string;
  support?: string;
  invites?: boolean;
  bar: boolean;
  start: GuideRoom;
  steps: readonly GuideStep[];
}

const PICK_YOUR_OWN: readonly GuideStep[] = [
  { kind: "tap", at: '[data-line="burger"]', action: { kind: "pick", itemId: "burger", people: ["marina"] } },
  { kind: "tap", at: '[data-line="juice"]', action: { kind: "pick", itemId: "juice", people: ["marina"] } },
];

const TITLE_OF_FIRST = "Toque no que você consumiu";

export const GUIDE_SLIDES: Record<GuideRole, readonly GuideSlide[]> = {
  participant: [
    {
      title: TITLE_OF_FIRST,
      bar: true,
      start: guideRoom("participant", ["marina", "caio", "bia"]),
      steps: PICK_YOUR_OWN,
    },
    {
      title: "Dividiu com alguém?",
      support: "Toque no rosto de quem já marcou o item.",
      bar: true,
      start: guideRoom("participant", ["marina", "caio", "bia"], { burger: ["marina"], fries: ["bia"] }),
      steps: [
        { kind: "tap", at: '[data-spot="fries"]', action: { kind: "pick", itemId: "fries", people: ["marina"] } },
      ],
    },
    {
      title: "Marcou tudo? É só avisar",
      support: "Toque em “Já escolhi tudo” e confira sua parte.",
      bar: true,
      start: guideRoom("participant", ["marina", "caio", "bia"], {
        burger: ["marina"],
        fries: ["marina", "bia"],
        juice: ["caio"],
      }),
      steps: [{ kind: "tap", at: "footer [aria-pressed]", action: { kind: "done" } }],
    },
  ],
  host: [
    { title: TITLE_OF_FIRST, bar: true, start: guideRoom("host", ["marina"]), steps: PICK_YOUR_OWN },
    {
      title: "Chame a galera",
      support: "Cada um marca o seu no próprio celular.",
      invites: true,
      bar: true,
      start: guideRoom("host", ["marina"]),
      steps: [
        { kind: "tap", at: "header button", action: { kind: "arrive", people: ["caio", "bia"] } },
        { kind: "alone", action: { kind: "pick", itemId: "burger", people: ["caio"] } },
        { kind: "alone", action: { kind: "pick", itemId: "fries", people: ["bia"] } },
      ],
    },
    {
      title: "Pra dividir, escolha mais de uma pessoa",
      support: "Depois toque no item.",
      bar: true,
      start: guideRoom("host", ["marina", "caio", "bia"], { burger: ["marina"] }),
      steps: [
        { kind: "tap", at: '[data-rail-face="caio"]', action: { kind: "light", person: "caio" } },
        {
          kind: "tap",
          at: '[data-line="fries"]',
          action: { kind: "pick", itemId: "fries", people: ["marina", "caio"] },
        },
      ],
    },
    {
      title: "Não foi igual?",
      support: "Toque no grupo e ajuste a parte de cada um.",
      bar: false,
      start: guideRoom("host", ["marina", "caio", "bia"], { burger: ["marina"], fries: ["marina", "caio"] }),
      steps: [
        { kind: "tap", at: '[data-spot="fries"]', action: { kind: "open", itemId: "fries" } },
        { kind: "drag", at: "input[type=range]", itemId: "fries", from: 50, to: 75 },
      ],
    },
  ],
};
