import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import { toPgBytea } from "@/shared/kernel/bytes";
import { sealCharge } from "@/settlements/infrastructure/charge-format";
import { decodeCharge } from "@/settlements/infrastructure/charge-wire";
import { rpcVoid, rpc } from "@/shared/backend/rpc";
import { type RequestErrorCode, RequestError } from "@/shared/kernel/request-error";
import { createUnansweredWrites } from "@/shared/backend/unanswered-writes";
import { vendorAccount, openChargeWire } from "@/settlements/application/open-charges";
import { loadCharges } from "@/settlements/application/load-charges";
import type { Charge } from "@/settlements/domain/charge";
import { useAppStore } from "@/store/app-store";
import { currentSession, type Session } from "@/shared/backend/session";

const pendingChargeCancellations = new Map<string, Session>();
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
  session: Session,
): Promise<void> {
  const key = `${session.id}:${chargeId}`;
  const existing = inFlightChargeCancellations.get(key);
  if (existing) return existing;

  const task = Promise.resolve()
    .then(() => {
      if (!session.isCurrent()) {
        throw new RequestError("unauthenticated");
      }
      return rpcVoid("cancel_vendor_charge", { p_charge_id: chargeId, p_wire_version: 1 });
    })
    .then(
      () => {
        if (pendingChargeCancellations.get(chargeId) === session) {
          pendingChargeCancellations.delete(chargeId);
        }
        // The server drops a cancelled charge from its totals, so reload them rather than moving them here.
        void loadCharges().catch(() => undefined);
      },
      (error: unknown) => {
        if (
          !shouldRetryChargeCancellation(error) &&
          pendingChargeCancellations.get(chargeId) === session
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

export type ChargeRequest = { formId: string; amountCents: number; description: string | null };

type SealedCharge = ChargeRequest & { id: string; generation: number; ct: Uint8Array };

const charges = createUnansweredWrites<SealedCharge>(new Set(["charge_cancelled", "stale_account_key"]));

async function sealNewCharge(account: UnlockedAccount, request: ChargeRequest): Promise<SealedCharge> {
  const { amountCents, description } = request;
  const id = crypto.randomUUID();
  const ct = await sealCharge({ account, id, value: { v: 1, amountCents, description } });
  return { ...request, id, generation: account.generation, ct };
}

export async function recordCharge(request: ChargeRequest): Promise<Charge> {
  const session = currentSession();
  const account = await vendorAccount();
  const { formId, amountCents, description } = request;
  const unanswered = charges.find((sent) =>
    sent.amountCents === amountCents && sent.description === description &&
    (sent.formId === formId || sent.generation === account.generation));
  const charge = unanswered ?? (await sealNewCharge(account, request));
  session.assertCurrent();
  charge.formId = formId;
  return charges.send(charge, async () => {
    const wire = await rpc(
      "record_vendor_charge",
      { p_charge_id: charge.id, p_account_generation: charge.generation, p_ct: toPgBytea(charge.ct) },
      decodeCharge,
    );
    return openChargeWire(account, wire);
  });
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
  const session = currentSession();
  pendingChargeCancellations.set(chargeId, session);
  await runChargeCancellation(chargeId, session);
}

export async function retryPendingChargeCancellations(): Promise<void> {
  if (pendingChargeCancellationDrain) {
    return await pendingChargeCancellationDrain;
  }

  const session = currentSession();
  const drain = Promise.allSettled(
    [...pendingChargeCancellations.entries()]
      .filter(([, queuedGeneration]) => queuedGeneration === session)
      .map(([chargeId]) => runChargeCancellation(chargeId, session)),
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
  charges.clear();
}
