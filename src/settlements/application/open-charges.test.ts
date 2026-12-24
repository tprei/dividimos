import { beforeEach, describe, expect, it, vi } from "vitest";
import { E2eeError } from "@/shared/kernel/crypto-error";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import type * as VendorChargeModule from "@/settlements/infrastructure/charge-format";
import { openVendorCharge } from "@/settlements/infrastructure/charge-format";
import type { ChargeWire } from "@/settlements/infrastructure/charge-wire";
import { useKeyStore } from "@/keys/application/keys-store";
import { rpc } from "@/shared/backend/rpc";
import { ensureSessionAccountKeys, sessionUserId } from "@/keys/application/unlock-account";
import { loadReceivedTodayCents, openChargeWire, vendorAccount, vendorDayWindow } from "./open-charges";

vi.mock("@/shared/backend/rpc", () => ({ rpc: vi.fn() }));
vi.mock("@/keys/application/unlock-account", () => ({ ensureSessionAccountKeys: vi.fn(), sessionUserId: vi.fn() }));
vi.mock("@/settlements/infrastructure/charge-format", async (importOriginal) => ({
  ...(await importOriginal<typeof VendorChargeModule>()),
  openVendorCharge: vi.fn(),
}));

const ACCOUNT = { userId: "user-1" } as UnlockedAccount;
const NOON_SAO_PAULO = new Date("2026-09-01T15:00:00.000Z");
const AMOUNTS: Record<string, number> = { "c-1": 1000, "c-2": 250, "c-3": 4000 };

describe("vendorAccount", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    useKeyStore.getState().reset();
    vi.mocked(sessionUserId).mockResolvedValue("user-1");
  });

  it("sets up the session's account keys before a first read on this device", async () => {
    vi.mocked(ensureSessionAccountKeys).mockImplementation(async () => {
      useKeyStore.setState({ userId: "user-1", account: ACCOUNT });
    });

    await expect(vendorAccount()).resolves.toBe(ACCOUNT);
    expect(ensureSessionAccountKeys).toHaveBeenCalledOnce();
  });

  it("stays locked when the account's keys live only on another device", async () => {
    await expect(vendorAccount()).rejects.toMatchObject({ code: "account_locked" });
  });

  it("reuses keys already open for the session", async () => {
    useKeyStore.setState({ userId: "user-1", account: ACCOUNT });

    await expect(vendorAccount()).resolves.toBe(ACCOUNT);
    expect(ensureSessionAccountKeys).not.toHaveBeenCalled();
  });
});

function wire(id: string, status: ChargeWire["status"], confirmedAt: string | null): ChargeWire {
  return {
    id,
    userId: "user-1",
    generation: 1,
    ct: `\\x${"00".repeat(29)}`,
    status,
    createdAt: "2026-09-01T09:00:00.000Z",
    confirmedAt,
  };
}

describe("vendorDayWindow", () => {
  it("opens at Sao Paulo midnight and closes at the next one, half-open", () => {
    expect(vendorDayWindow(new Date("2026-09-01T02:59:59.999Z"))).toEqual({
      from: "2026-08-31T03:00:00.000Z",
      until: "2026-09-01T03:00:00.000Z",
    });
    expect(vendorDayWindow(new Date("2026-09-01T03:00:00.000Z"))).toEqual({
      from: "2026-09-01T03:00:00.000Z",
      until: "2026-09-02T03:00:00.000Z",
    });
  });
});

describe("loadReceivedTodayCents", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(openVendorCharge).mockImplementation(async ({ id }) => ({
      v: 1,
      amountCents: AMOUNTS[id] ?? 0,
      description: null,
    }));
  });

  it("sums received charges across day pages, resuming from the previous cursor", async () => {
    vi.mocked(rpc)
      .mockResolvedValueOnce({
        charges: [wire("c-1", "received", "2026-09-01T10:00:00.000Z"), wire("c-2", "received", "2026-09-01T11:00:00.000Z")],
        nextCursor: { confirmedAt: "2026-09-01T11:00:00.000Z", id: "c-2" },
        complete: false,
      })
      .mockResolvedValueOnce({
        charges: [wire("c-3", "received", "2026-09-01T09:00:00.000Z")],
        nextCursor: null,
        complete: true,
      });

    await expect(loadReceivedTodayCents(ACCOUNT, NOON_SAO_PAULO)).resolves.toBe(5250);
    expect(rpc).toHaveBeenNthCalledWith(
      1,
      "get_vendor_charges_today",
      {
        p_confirmed_from: "2026-09-01T03:00:00.000Z",
        p_confirmed_until: "2026-09-02T03:00:00.000Z",
        p_before_confirmed_at: null,
        p_before_id: null,
        p_limit: 100,
      },
      expect.any(Function),
    );
    expect(rpc).toHaveBeenNthCalledWith(
      2,
      "get_vendor_charges_today",
      expect.objectContaining({ p_before_confirmed_at: "2026-09-01T11:00:00.000Z", p_before_id: "c-2" }),
      expect.any(Function),
    );
  });

  it("refuses a day page that carries a pending charge", async () => {
    vi.mocked(rpc).mockResolvedValueOnce({
      charges: [wire("c-1", "pending", null)],
      nextCursor: null,
      complete: true,
    });

    await expect(loadReceivedTodayCents(ACCOUNT, NOON_SAO_PAULO)).rejects.toMatchObject({ code: "invalid_payload" });
  });

  it("refuses a day page whose completeness contradicts its cursor", async () => {
    vi.mocked(rpc).mockResolvedValueOnce({ charges: [], nextCursor: null, complete: false });

    await expect(loadReceivedTodayCents(ACCOUNT, NOON_SAO_PAULO)).rejects.toMatchObject({ code: "invalid_payload" });
  });

  it("reports no total while a charge of the day is locked on this device", async () => {
    vi.mocked(openVendorCharge).mockImplementation(async ({ id }) => {
      if (id === "c-2") throw new E2eeError("decrypt_failed", "undecryptable");
      return { v: 1, amountCents: AMOUNTS[id] ?? 0, description: null };
    });
    vi.mocked(rpc).mockResolvedValueOnce({
      charges: [
        wire("c-1", "received", "2026-09-01T10:00:00.000Z"),
        wire("c-2", "received", "2026-09-01T11:00:00.000Z"),
      ],
      nextCursor: null,
      complete: true,
    });

    await expect(loadReceivedTodayCents(ACCOUNT, NOON_SAO_PAULO)).resolves.toBeNull();
  });

  it("refuses a day page that repeats a charge", async () => {
    const row = wire("c-1", "received", "2026-09-01T10:00:00.000Z");
    vi.mocked(rpc).mockResolvedValueOnce({ charges: [row, row], nextCursor: null, complete: true });

    await expect(loadReceivedTodayCents(ACCOUNT, NOON_SAO_PAULO)).rejects.toMatchObject({
      code: "invalid_payload",
    });
  });

  it("refuses a received charge confirmed outside the day", async () => {
    vi.mocked(rpc).mockResolvedValueOnce({
      charges: [wire("c-1", "received", "2026-08-31T12:00:00.000Z")],
      nextCursor: null,
      complete: true,
    });

    await expect(loadReceivedTodayCents(ACCOUNT, NOON_SAO_PAULO)).rejects.toMatchObject({
      code: "invalid_payload",
    });
  });
});

describe("openChargeWire", () => {
  const row = wire("c-1", "received", "2026-09-01T10:00:00.000Z");

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("opens a charge sealed under this device's key with its value", async () => {
    vi.mocked(openVendorCharge).mockResolvedValueOnce({ v: 1, amountCents: 1000, description: "almoço" });

    await expect(openChargeWire(ACCOUNT, row)).resolves.toEqual({
      id: "c-1",
      userId: "user-1",
      locked: false,
      amountCents: 1000,
      description: "almoço",
      status: "received",
      createdAt: "2026-09-01T09:00:00.000Z",
      confirmedAt: "2026-09-01T10:00:00.000Z",
    });
  });

  it("lists a charge sealed under a key this device no longer holds as locked", async () => {
    vi.mocked(openVendorCharge).mockRejectedValueOnce(new E2eeError("decrypt_failed", "undecryptable"));

    await expect(openChargeWire(ACCOUNT, row)).resolves.toEqual({
      id: "c-1",
      userId: "user-1",
      locked: true,
      status: "received",
      createdAt: "2026-09-01T09:00:00.000Z",
      confirmedAt: "2026-09-01T10:00:00.000Z",
    });
  });

  it("still refuses a charge whose value is malformed", async () => {
    vi.mocked(openVendorCharge).mockRejectedValueOnce(new E2eeError("malformed", "bad value"));

    await expect(openChargeWire(ACCOUNT, row)).rejects.toMatchObject({ code: "invalid_payload" });
  });
});
