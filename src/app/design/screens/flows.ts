export interface Flow {
  slug: string;
  title: string;
  screens: readonly string[];
}

export const FLOWS: readonly Flow[] = [
  {
    slug: "first-visit",
    title: "Open the app for the first time",
    screens: ["landing/filled", "sign-in/story", "sign-in/filled", "onboarding/filled", "home/empty", "groups/empty"],
  },
  {
    slug: "invited-to-a-group",
    title: "Join a group from a link",
    screens: ["join/signed-out", "sign-in/filled", "join/filled", "group/filled", "group-chat/filled"],
  },
  {
    slug: "room-from-receipt",
    title: "Split a receipt in a room",
    screens: ["home/filled", "new-bill/receipt", "new-bill/with-whom", "room/invite", "room/filled", "room/review"],
  },
  {
    slug: "next-bill-with-guests",
    title: "Start the next bill from the last one's people",
    screens: [
      "new-bill/next-bill",
      "new-bill/group-people",
      "new-bill/new-guest",
      "new-bill/new-guest-added",
      "new-bill/after-a-room",
      "new-bill/known-guest",
      "new-bill/next-bill-division",
      "new-bill/next-bill-payer",
      "new-bill/next-bill-items",
      "new-bill/guests-unread",
      "new-bill/group-people-unread",
      "new-bill/loose-guest",
    ],
  },
  {
    slug: "guest-paid-too-much",
    title: "Change a bill a guest already paid for",
    screens: ["new-bill/guest-paid-more", "bill/delete-guest-paid", "bill/delete-guest-paid-other"],
  },
  {
    slug: "pix-from-comprovante",
    title: "Register a Pix from a shared comprovante",
    screens: ["share/filled", "share/paid", "share/check-paid", "share/registered"],
  },
  {
    slug: "bill-from-shared-image",
    title: "Split an order shared by another app",
    screens: ["share/order", "new-bill/shared-reading", "new-bill/receipt-discount", "new-bill/with-whom"],
  },
];
