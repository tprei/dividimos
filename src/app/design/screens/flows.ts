export interface Flow {
  slug: string;
  title: string;
  screens: readonly string[];
}

export const FLOWS: readonly Flow[] = [
  {
    slug: "room-from-receipt",
    title: "Split a receipt in a room",
    screens: ["home/filled", "new-bill/receipt", "new-bill/with-whom", "room/invite", "room/filled", "room/review"],
  },
];
