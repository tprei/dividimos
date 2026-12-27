import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import { toPgBytea } from "@/shared/kernel/bytes";
import { sealCharge } from "@/settlements/infrastructure/charge-format";
import { decodeCharge } from "@/settlements/infrastructure/charge-wire";
import { rpcVoid, rpc } from "@/shared/backend/rpc";
import { type RequestErrorCode, RequestError, isUnknownOutcome } from "@/shared/kernel/request-error";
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

type ChargeAttempt = { id: string; amountCents: number; description: string | null };

type SealedCharge = ChargeAttempt & { generation: number; ct: Uint8Array };

const unansweredCharges = new Map<string, SealedCharge>();

function unansweredAttemptId(input: ChargeAttempt, generation: number): string | undefined {
  if (unansweredCharges.has(input.id)) return input.id;
  for (const [attemptId, charge] of unansweredCharges) {
    if (
      charge.generation === generation &&
      charge.amountCents === input.amountCents &&
      charge.description === input.description
    ) {
      return attemptId;
    }
  }
  return undefined;
}

async function sealNewCharge(
  account: UnlockedAccount,
  { amountCents, description }: ChargeAttempt,
): Promise<SealedCharge> {
  const id = crypto.randomUUID();
  const ct = await sealCharge({ account, id, value: { v: 1, amountCents, description } });
  return { id, generation: account.generation, amountCents, description, ct };
}

export async function recordCharge(input: ChargeAttempt): Promise<Charge> {
  const existing = unansweredCharges.get(input.id);
  if (
    existing !== undefined &&
    (existing.amountCents !== input.amountCents || existing.description !== input.description)
  ) {
    throw new RequestError("invalid_argument");
  }
  const session = currentSession();
  const account = await vendorAccount();
  const attemptId = unansweredAttemptId(input, account.generation) ?? input.id;
  const unanswered = unansweredCharges.get(attemptId);
  unansweredCharges.delete(attemptId);
  const sealed = unanswered ?? await sealNewCharge(account, input);
  try {
    const wire = await rpc(
      "record_vendor_charge",
      {
        p_charge_id: sealed.id,
        p_account_generation: sealed.generation,
        p_ct: toPgBytea(sealed.ct),
      },
      decodeCharge,
    );
    return await openChargeWire(account, wire);
  } catch (error) {
    if (isUnknownOutcome(error) && session.isCurrent()) unansweredCharges.set(input.id, sealed);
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
  unansweredCharges.clear();
}
