import { toPgBytea } from "@/shared/kernel/bytes";
import { sealCharge } from "@/settlements/infrastructure/charge-format";
import { decodeCharge } from "@/settlements/infrastructure/charge-wire";
import { rpcVoid, rpc } from "@/shared/backend/rpc";
import { type RequestErrorCode, RequestError, isUnknownOutcome } from "@/shared/kernel/request-error";
import { vendorAccount, openChargeWire } from "@/settlements/application/open-charges";
import { loadCharges } from "@/settlements/application/load-charges";
import type { Charge } from "@/settlements/domain/charge";
import { getAuthGeneration } from "@/shared/backend/session";
import { useAppStore } from "@/store/app-store";

const pendingChargeCancellations = new Map<string, number>();
const inFlightChargeCancellations = new Map<string, Promise<void>>();
let pendingChargeCancellationDrain: Promise<void> | null = null;

const TERMINAL_CANCELLATION_CODES: ReadonlySet<RequestErrorCode> = new Set([
  "charge_not_found",
  "charge_already_received",
]);

function shouldRetryChargeCancellation(error: unknown): boolean {
  return !(
    error instanceof RequestError &&
    TERMINAL_CANCELLATION_CODES.has(error.code)
  );
}

function runChargeCancellation(
  chargeId: string,
  authGeneration: number,
): Promise<void> {
  const key = `${authGeneration}:${chargeId}`;
  const existing = inFlightChargeCancellations.get(key);
  if (existing) return existing;

  const task = Promise.resolve()
    .then(() => {
      if (getAuthGeneration() !== authGeneration) {
        throw new RequestError("unauthenticated");
      }
      return rpcVoid("cancel_vendor_charge", { p_charge_id: chargeId, p_wire_version: 1 });
    })
    .then(
      () => {
        if (pendingChargeCancellations.get(chargeId) === authGeneration) {
          pendingChargeCancellations.delete(chargeId);
        }
        // The server drops a cancelled charge from its totals, so reload them rather than moving them here.
        void loadCharges().catch(() => undefined);
      },
      (error: unknown) => {
        if (
          !shouldRetryChargeCancellation(error) &&
          pendingChargeCancellations.get(chargeId) === authGeneration
        ) {
          pendingChargeCancellations.delete(chargeId);
        }
        throw error;
      },
    );

  inFlightChargeCancellations.set(key, task);
  void task.then(
    () => {
      if (inFlightChargeCancellations.get(key) === task) {
        inFlightChargeCancellations.delete(key);
      }
    },
    () => {
      if (inFlightChargeCancellations.get(key) === task) {
        inFlightChargeCancellations.delete(key);
      }
    },
  );
  return task;
}

type FrozenCharge = {
  generation: number;
  amountCents: number;
  description: string | null;
  ct: Uint8Array;
};

const frozenCharges = new Map<string, FrozenCharge>();

export async function recordCharge(input: {
  id: string;
  amountCents: number;
  description: string | null;
}): Promise<Charge> {
  const existing = frozenCharges.get(input.id);
  if (
    existing !== undefined &&
    (existing.amountCents !== input.amountCents || existing.description !== input.description)
  ) {
    throw new RequestError("invalid_argument");
  }
  const account = await vendorAccount();
  const frozen = existing ?? {
    generation: account.generation,
    amountCents: input.amountCents,
    description: input.description,
    ct: await sealCharge({
      account,
      id: input.id,
      value: { v: 1, amountCents: input.amountCents, description: input.description },
    }),
  };
  frozenCharges.set(input.id, frozen);
  try {
    const wire = await rpc(
      "record_vendor_charge",
      {
        p_charge_id: input.id,
        p_account_generation: frozen.generation,
        p_ct: toPgBytea(frozen.ct),
      },
      decodeCharge,
    );
    const charge = await openChargeWire(account, wire);
    frozenCharges.delete(input.id);
    return charge;
  } catch (error) {
    if (!isUnknownOutcome(error)) {
      frozenCharges.delete(input.id);
    }
    throw error;
  }
}

export async function confirmCharge(chargeId: string): Promise<Charge> {
  const account = await vendorAccount();
  const wire = await rpc(
    "confirm_vendor_charge",
    { p_charge_id: chargeId, p_wire_version: 1 },
    decodeCharge,
  );
  const charge = await openChargeWire(account, wire);
  useAppStore.getState().upsertVendorCharge(charge);
  void loadCharges().catch(() => undefined);
  return charge;
}

export async function cancelCharge(chargeId: string): Promise<void> {
  const generation = getAuthGeneration();
  pendingChargeCancellations.set(chargeId, generation);
  await runChargeCancellation(chargeId, generation);
}

export async function retryPendingChargeCancellations(): Promise<void> {
  if (pendingChargeCancellationDrain) {
    return await pendingChargeCancellationDrain;
  }

  const generation = getAuthGeneration();
  const drain = Promise.allSettled(
    [...pendingChargeCancellations.entries()]
      .filter(([, queuedGeneration]) => queuedGeneration === generation)
      .map(([chargeId]) => runChargeCancellation(chargeId, generation)),
  ).then(() => undefined);
  pendingChargeCancellationDrain = drain;
  try {
    await drain;
  } finally {
    if (pendingChargeCancellationDrain === drain) {
      pendingChargeCancellationDrain = null;
    }
  }
}

export function clearPendingChargeCancellations(): void {
  pendingChargeCancellations.clear();
  inFlightChargeCancellations.clear();
  pendingChargeCancellationDrain = null;
  frozenCharges.clear();
}
