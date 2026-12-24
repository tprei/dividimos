import { fromPgBytea } from "@/shared/kernel/bytes";
import { E2eeError } from "@/shared/kernel/crypto-error";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import { openVendorCharge, type VendorChargeV1 } from "@/settlements/infrastructure/charge-format";
import {
  type ChargeWire,
  decodeVendorDayPage,
  type SealedVendorChargeDayPage,
  type SealedVendorChargePage,
  type VendorChargeDayCursor,
} from "@/settlements/infrastructure/charge-wire";
import { useKeyStore } from "@/keys/application/keys-store";
import type { ChargePage } from "@/settlements/domain/charge";
import type { VendorCharge } from "@/settlements/domain/charge";
import { rpc } from "@/shared/backend/rpc";
import { LedgerError } from "@/shared/kernel/request-error";
import { ensureSessionAccountKeys, sessionUserId } from "@/keys/application/unlock-account";

const DAY_PAGE_LIMIT = 100;
const MIN_DAY_MS = 23 * 60 * 60 * 1000;
const MAX_DAY_MS = 25 * 60 * 60 * 1000;

const saoPauloFields = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Sao_Paulo",
  hourCycle: "h23",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
});

function wallClockAsUtc(epochMs: number): number {
  const fields: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
  for (const part of saoPauloFields.formatToParts(epochMs)) fields[part.type] = part.value;
  return Date.UTC(
    Number(fields.year),
    Number(fields.month) - 1,
    Number(fields.day),
    Number(fields.hour),
    Number(fields.minute),
    Number(fields.second),
  );
}

function zonedMidnight(year: number, month: number, day: number): number {
  const wall = Date.UTC(year, month - 1, day);
  const guess = wall - (wallClockAsUtc(wall) - wall);
  return wall - (wallClockAsUtc(guess) - guess);
}

export function vendorDayWindow(now: Date): { from: string; until: string } {
  const today = new Date(wallClockAsUtc(now.getTime()));
  const year = today.getUTCFullYear();
  const month = today.getUTCMonth() + 1;
  const day = today.getUTCDate();
  const from = zonedMidnight(year, month, day);
  const until = zonedMidnight(year, month, day + 1);
  const span = until - from;
  if (span < MIN_DAY_MS || span > MAX_DAY_MS) throw new LedgerError("unknown");
  return { from: new Date(from).toISOString(), until: new Date(until).toISOString() };
}

function unlockedAccountFor(userId: string): UnlockedAccount {
  const account = useKeyStore.getState().account;
  if (account === null || account.userId !== userId) throw new LedgerError("account_locked");
  return account;
}

export async function vendorAccount(): Promise<UnlockedAccount> {
  const userId = await sessionUserId();
  if (useKeyStore.getState().account?.userId !== userId) await ensureSessionAccountKeys();
  return unlockedAccountFor(userId);
}

export async function openChargeWire(
  account: UnlockedAccount,
  wire: ChargeWire,
): Promise<VendorCharge> {
  if (wire.userId !== account.userId) throw new LedgerError("invalid_payload");
  const base = {
    id: wire.id,
    userId: wire.userId,
    status: wire.status,
    createdAt: wire.createdAt,
    confirmedAt: wire.confirmedAt,
  };
  let value: VendorChargeV1;
  try {
    value = await openVendorCharge({
      account,
      id: wire.id,
      generation: wire.generation,
      ct: fromPgBytea(wire.ct),
    });
  } catch (cause) {
    if (cause instanceof E2eeError && cause.code === "decrypt_failed") {
      // Sealed under a key this device no longer holds: listed as locked, not a failed page.
      return { ...base, locked: true };
    }
    if (cause instanceof E2eeError) throw new LedgerError("invalid_payload", { cause });
    throw cause;
  }
  return {
    ...base,
    locked: false,
    amountCents: value.amountCents,
    description: value.description,
  };
}

export async function openChargePage(
  account: UnlockedAccount,
  page: SealedVendorChargePage,
): Promise<ChargePage> {
  if (page.complete !== (page.nextCursor === null)) throw new LedgerError("invalid_payload");
  const charges = await Promise.all(page.charges.map((wire) => openChargeWire(account, wire)));
  return {
    charges,
    nextCursor: page.nextCursor,
    complete: page.complete,
    total: page.total,
    receivedCount: page.receivedCount,
  };
}

function confirmedWithin(
  confirmedAt: string | null,
  day: { from: string; until: string },
): boolean {
  if (confirmedAt === null) return false;
  const at = Date.parse(confirmedAt);
  return at >= Date.parse(day.from) && at < Date.parse(day.until);
}

export async function loadReceivedTodayCents(
  account: UnlockedAccount,
  now = new Date(),
): Promise<number | null> {
  const day = vendorDayWindow(now);
  let total = 0;
  const seenIds = new Set<string>();
  let unavailable = false;
  let before: VendorChargeDayCursor | null = null;
  do {
    const page: SealedVendorChargeDayPage = await rpc(
      "get_vendor_charges_today",
      {
        p_confirmed_from: day.from,
        p_confirmed_until: day.until,
        p_before_confirmed_at: before?.confirmedAt ?? null,
        p_before_id: before?.id ?? null,
        p_limit: DAY_PAGE_LIMIT,
      },
      decodeVendorDayPage,
    );
    if (page.complete !== (page.nextCursor === null)) throw new LedgerError("invalid_payload");
    const charges = await Promise.all(page.charges.map((wire) => openChargeWire(account, wire)));
    for (const charge of charges) {
      if (
        charge.status !== "received" ||
        seenIds.has(charge.id) ||
        !confirmedWithin(charge.confirmedAt, day)
      ) {
        throw new LedgerError("invalid_payload");
      }
      seenIds.add(charge.id);
      if (charge.locked) {
        unavailable = true;
      } else {
        total += charge.amountCents;
        if (!Number.isSafeInteger(total)) throw new LedgerError("invalid_payload");
      }
    }
    before = page.nextCursor;
  } while (before !== null);
  // A locked row hides its amount, so no partial total is stated.
  return unavailable ? null : total;
}
