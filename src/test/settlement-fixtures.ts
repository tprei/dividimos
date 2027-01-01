import type { Settlement } from "@/ledger/domain/settlement-record";
import type { OpenCharge } from "@/settlements/domain/charge";

export function settlement(
  fields: Pick<Settlement, "id" | "groupId" | "fromId" | "toUserId" | "amountCents"> & Partial<Settlement>,
): Settlement {
  const createdAt = fields.createdAt ?? "2026-01-01T10:00:00Z";
  return {
    operationId: fields.id,
    fromKind: "user",
    status: "confirmed",
    createdBy: fields.fromId,
    createdAt,
    confirmedAt: createdAt,
    voidedAt: null,
    voidedBy: null,
    ...fields,
  };
}

export function charge(fields: Partial<OpenCharge> = {}): OpenCharge {
  const createdAt = fields.createdAt ?? "2026-01-01T10:00:00Z";
  return {
    id: "vc-1",
    userId: "user-1",
    locked: false,
    amountCents: 2000,
    description: null,
    status: "pending",
    createdAt,
    confirmedAt: fields.status === "received" ? createdAt : null,
    ...fields,
  };
}
