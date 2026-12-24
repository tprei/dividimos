import { toPgBytea } from "@/shared/kernel/bytes";
import { sealVendorCharge } from "@/settlements/infrastructure/charge-format";
import { decodeVendorCharge } from "@/settlements/infrastructure/charge-wire";
import { rpcVoid, rpc } from "@/shared/backend/rpc";
import { type LedgerErrorCode, LedgerError, isUnknownOutcome } from "@/shared/kernel/request-error";
import { vendorAccount, openChargeWire } from "@/settlements/application/open-charges";
import { loadVendorCharges } from "@/settlements/application/load-charges";
import type { VendorCharge } from "@/settlements/domain/charge";
import { getAuthGeneration } from "@/shared/backend/session";
import { useAppStore } from "@/store/app-store";

const pendingVendorChargeCancellations = new Map<string, number>();
const inFlightVendorChargeCancellations = new Map<string, Promise<void>>();
let pendingVendorChargeCancellationDrain: Promise<void> | null = null;

const TERMINAL_CANCELLATION_CODES: ReadonlySet<LedgerErrorCode> = new Set([
  "charge_not_found",
  "charge_already_received",
]);

function shouldRetryVendorChargeCancellation(error: unknown): boolean {
  return !(
    error instanceof LedgerError &&
    TERMINAL_CANCELLATION_CODES.has(error.code)
  );
}

function runVendorChargeCancellation(
  chargeId: string,
  authGeneration: number,
): Promise<void> {
  const key = `${authGeneration}:${chargeId}`;
  const existing = inFlightVendorChargeCancellations.get(key);
  if (existing) return existing;

  const task = Promise.resolve()
    .then(() => {
      if (getAuthGeneration() !== authGeneration) {
        throw new LedgerError("unauthenticated");
      }
      return rpcVoid("cancel_vendor_charge", { p_charge_id: chargeId, p_wire_version: 1 });
    })
    .then(
      () => {
        if (pendingVendorChargeCancellations.get(chargeId) === authGeneration) {
          pendingVendorChargeCancellations.delete(chargeId);
        }
        // The server drops a cancelled charge from its totals, so reload them rather than moving them here.
        void loadVendorCharges().catch(() => undefined);
      },
      (error: unknown) => {
        if (
          !shouldRetryVendorChargeCancellation(error) &&
          pendingVendorChargeCancellations.get(chargeId) === authGeneration
        ) {
          pendingVendorChargeCancellations.delete(chargeId);
        }
        throw error;
      },
    );

  inFlightVendorChargeCancellations.set(key, task);
  void task.then(
    () => {
      if (inFlightVendorChargeCancellations.get(key) === task) {
        inFlightVendorChargeCancellations.delete(key);
      }
    },
    () => {
      if (inFlightVendorChargeCancellations.get(key) === task) {
        inFlightVendorChargeCancellations.delete(key);
      }
    },
  );
  return task;
}

type FrozenVendorCharge = {
  generation: number;
  amountCents: number;
  description: string | null;
  ct: Uint8Array;
};

const frozenVendorCharges = new Map<string, FrozenVendorCharge>();

export async function recordVendorCharge(input: {
  id: string;
  amountCents: number;
  description: string | null;
}): Promise<VendorCharge> {
  const existing = frozenVendorCharges.get(input.id);
  if (
    existing !== undefined &&
    (existing.amountCents !== input.amountCents || existing.description !== input.description)
  ) {
    throw new LedgerError("invalid_argument");
  }
  const account = await vendorAccount();
  const frozen = existing ?? {
    generation: account.generation,
    amountCents: input.amountCents,
    description: input.description,
    ct: await sealVendorCharge({
      account,
      id: input.id,
      value: { v: 1, amountCents: input.amountCents, description: input.description },
    }),
  };
  frozenVendorCharges.set(input.id, frozen);
  try {
    const wire = await rpc(
      "record_vendor_charge",
      {
        p_charge_id: input.id,
        p_account_generation: frozen.generation,
        p_ct: toPgBytea(frozen.ct),
      },
      decodeVendorCharge,
    );
    const charge = await openChargeWire(account, wire);
    frozenVendorCharges.delete(input.id);
    return charge;
  } catch (error) {
    if (!isUnknownOutcome(error)) {
      frozenVendorCharges.delete(input.id);
    }
    throw error;
  }
}

export async function confirmVendorCharge(chargeId: string): Promise<VendorCharge> {
  const account = await vendorAccount();
  const wire = await rpc(
    "confirm_vendor_charge",
    { p_charge_id: chargeId, p_wire_version: 1 },
    decodeVendorCharge,
  );
  const charge = await openChargeWire(account, wire);
  useAppStore.getState().upsertVendorCharge(charge);
  void loadVendorCharges().catch(() => undefined);
  return charge;
}

export async function cancelVendorCharge(chargeId: string): Promise<void> {
  const generation = getAuthGeneration();
  pendingVendorChargeCancellations.set(chargeId, generation);
  await runVendorChargeCancellation(chargeId, generation);
}

export async function retryPendingVendorChargeCancellations(): Promise<void> {
  if (pendingVendorChargeCancellationDrain) {
    return await pendingVendorChargeCancellationDrain;
  }

  const generation = getAuthGeneration();
  const drain = Promise.allSettled(
    [...pendingVendorChargeCancellations.entries()]
      .filter(([, queuedGeneration]) => queuedGeneration === generation)
      .map(([chargeId]) => runVendorChargeCancellation(chargeId, generation)),
  ).then(() => undefined);
  pendingVendorChargeCancellationDrain = drain;
  try {
    await drain;
  } finally {
    if (pendingVendorChargeCancellationDrain === drain) {
      pendingVendorChargeCancellationDrain = null;
    }
  }
}

export function clearPendingVendorChargeCancellations(): void {
  pendingVendorChargeCancellations.clear();
  inFlightVendorChargeCancellations.clear();
  pendingVendorChargeCancellationDrain = null;
  frozenVendorCharges.clear();
}
