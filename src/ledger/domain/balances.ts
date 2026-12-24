export interface DebtEdge {
  fromUserId: string;
  toUserId: string;
  amountCents: number;
}
export type ParticipantKind = "user" | "guest";

export interface BalanceRow {
  kind: ParticipantKind;
  participantId: string;
  netCents: number;
}

export interface Transfer {
  fromKind: ParticipantKind;
  fromId: string;
  toId: string;
  amountCents: number;
}
