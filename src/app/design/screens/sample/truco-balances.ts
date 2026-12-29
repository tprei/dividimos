import type { GroupSnapshot } from "@/groups/domain/group";
import { truco } from "./groups";

type Nets = Record<"marina" | "caio" | "bia" | "rafa", number>;

function trucoWith(nets: Nets): GroupSnapshot {
  return {
    ...truco,
    balances: Object.entries(nets).map(([participantId, netCents]) => ({ kind: "user", participantId, netCents })),
  };
}

export const payMore = trucoWith({ marina: -6_500, caio: 14_900, bia: -4_200, rafa: -4_200 });
export const payLess = trucoWith({ marina: -2_550, caio: 10_950, bia: -4_200, rafa: -4_200 });
export const payPartElsewhere = trucoWith({ marina: -4_200, caio: 3_000, bia: 2_200, rafa: -1_000 });
export const paySomeoneElse = trucoWith({ marina: -4_200, caio: 0, bia: 8_400, rafa: -4_200 });
export const even = trucoWith({ marina: 0, caio: 8_400, bia: -4_200, rafa: -4_200 });
export const nothingDue = trucoWith({ marina: 1_000, caio: -1_000, bia: 0, rafa: 0 });
export const collectOne = trucoWith({ marina: 4_200, caio: -4_200, bia: 0, rafa: 0 });

const guestLeo = { id: "guest-leo", displayName: "Léo Andrade", expenseId: "truco-boteco" };

function trucoWithLeo(nets: Nets, leoCents: number): GroupSnapshot {
  const group = trucoWith(nets);
  return {
    ...group,
    guests: [guestLeo],
    balances: [...group.balances, { kind: "guest", participantId: guestLeo.id, netCents: leoCents }],
  };
}

export const collectSeveral = trucoWithLeo({ marina: 23_798, caio: -7_112, bia: -4_444, rafa: -7_111 }, -5_131);
export const roomOwed = trucoWithLeo({ marina: -6_892, caio: 23_578, bia: -4_444, rafa: -7_111 }, -5_131);
export const roomSettled = trucoWithLeo({ marina: 0, caio: 16_686, bia: -4_444, rafa: -7_111 }, -5_131);
