import { describe, expect, it } from "vitest";
import { toPgBytea } from "@/lib/e2ee/bytes";
import {
  decodeSealedVendorCharge,
  decodeSealedVendorChargesPage,
  decodeSealedVendorDayPage,
} from "./decode-vendor-charge";

const CHARGE_ID = "5c4b3a29-1807-4f6e-8d5c-4b3a29180700";
const USER_ID = "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d";
const OTHER_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const CREATED_AT = "2026-03-01T12:00:00Z";
const CREATED_AT_CANONICAL = "2026-03-01T12:00:00.000000Z";
const CONFIRMED_AT = "2026-03-01T12:05:00.500Z";
const CONFIRMED_AT_CANONICAL = "2026-03-01T12:05:00.500000Z";

const PENDING_ROW = {
  id: CHARGE_ID,
  userId: USER_ID,
  generation: 3,
  ct: toPgBytea(new Uint8Array(68).fill(0xab)),
  status: "pending",
  createdAt: CREATED_AT,
  confirmedAt: null,
};

const RECEIVED_ROW = { ...PENDING_ROW, status: "received", confirmedAt: CONFIRMED_AT };

function issueAt(path: readonly (string | number)[]) {
  return { ok: false, issue: { code: "invalid_wire", path } };
}

function expectRejected(raw: unknown, path: readonly (string | number)[]): void {
  expect(decodeSealedVendorCharge(raw)).toEqual(issueAt(path));
}

describe("decodeSealedVendorCharge", () => {
  it("decodes pending and received rows, normalizing timestamps to UTC microseconds", () => {
    expect(decodeSealedVendorCharge(PENDING_ROW)).toEqual({
      ok: true,
      value: { ...PENDING_ROW, createdAt: CREATED_AT_CANONICAL },
    });
    expect(decodeSealedVendorCharge(RECEIVED_ROW)).toEqual({
      ok: true,
      value: { ...RECEIVED_ROW, createdAt: CREATED_AT_CANONICAL, confirmedAt: CONFIRMED_AT_CANONICAL },
    });
  });

  it("binds confirmedAt to the status", () => {
    expectRejected({ ...PENDING_ROW, confirmedAt: CONFIRMED_AT }, ["confirmedAt"]);
    expectRejected({ ...RECEIVED_ROW, confirmedAt: null }, ["confirmedAt"]);
  });

  it.each([
    ["a cancelled status", { status: "cancelled" }, ["status"]],
    ["an upper-case id", { id: CHARGE_ID.toUpperCase() }, ["id"]],
    ["a non-canonical userId", { userId: "not-a-uuid" }, ["userId"]],
    ["a generation of zero", { generation: 0 }, ["generation"]],
    ["a generation past int4", { generation: 2147483648 }, ["generation"]],
    ["a short ciphertext", { ct: toPgBytea(new Uint8Array(28)) }, ["ct"]],
    ["an oversized ciphertext", { ct: toPgBytea(new Uint8Array(1025)) }, ["ct"]],
    ["an offset timestamp", { createdAt: "2026-03-01T12:00:00-03:00" }, ["createdAt"]],
    ["an extra key", { surplus: 1 }, ["surplus"]],
  ] as const)("rejects %s", (_label, patch, path) => {
    expectRejected({ ...PENDING_ROW, ...patch }, path);
  });

  it("rejects a row missing a key and non-records", () => {
    const missingUserId: Record<string, unknown> = { ...PENDING_ROW };
    delete missingUserId.userId;
    expectRejected(missingUserId, ["userId"]);
    expectRejected(null, []);
  });
});

describe("decodeSealedVendorChargesPage", () => {
  const PAGE = {
    charges: [RECEIVED_ROW, PENDING_ROW],
    nextCursor: { createdAt: CREATED_AT, id: CHARGE_ID },
    complete: false,
    total: 5,
    receivedCount: 1,
  };

  it("decodes a page whose cursor points at its last row, timestamps normalized", () => {
    expect(decodeSealedVendorChargesPage(PAGE)).toEqual({
      ok: true,
      value: {
        charges: [
          { ...RECEIVED_ROW, createdAt: CREATED_AT_CANONICAL, confirmedAt: CONFIRMED_AT_CANONICAL },
          { ...PENDING_ROW, createdAt: CREATED_AT_CANONICAL },
        ],
        nextCursor: { createdAt: CREATED_AT_CANONICAL, id: CHARGE_ID },
        complete: false,
        total: 5,
        receivedCount: 1,
      },
    });
    const emptyPage = { ...PAGE, charges: [], nextCursor: null, complete: true, total: 0, receivedCount: 0 };
    expect(decodeSealedVendorChargesPage(emptyPage)).toMatchObject({ ok: true });
  });

  it("rejects broken cursor completeness", () => {
    expect(decodeSealedVendorChargesPage({ ...PAGE, complete: true })).toEqual(issueAt(["complete"]));
    expect(decodeSealedVendorChargesPage({ ...PAGE, nextCursor: null })).toEqual(issueAt(["complete"]));
    const staleCursor = { ...PAGE, nextCursor: { createdAt: "2026-02-28T09:00:00Z", id: OTHER_ID } };
    expect(decodeSealedVendorChargesPage(staleCursor)).toEqual(issueAt(["nextCursor"]));
  });

  it("rejects negative counts and a day-shaped cursor", () => {
    expect(decodeSealedVendorChargesPage({ ...PAGE, total: -1 })).toEqual(issueAt(["total"]));
    const dayShaped = { ...PAGE, nextCursor: { confirmedAt: CONFIRMED_AT, id: CHARGE_ID } };
    expect(decodeSealedVendorChargesPage(dayShaped)).toEqual(issueAt(["nextCursor", "createdAt"]));
  });
});

describe("decodeSealedVendorDayPage", () => {
  const DAY_PAGE = {
    charges: [RECEIVED_ROW],
    nextCursor: { confirmedAt: CONFIRMED_AT, id: CHARGE_ID },
    complete: false,
  };

  it("decodes a day page whose cursor points at its last received row", () => {
    expect(decodeSealedVendorDayPage(DAY_PAGE)).toEqual({
      ok: true,
      value: {
        charges: [{ ...RECEIVED_ROW, createdAt: CREATED_AT_CANONICAL, confirmedAt: CONFIRMED_AT_CANONICAL }],
        nextCursor: { confirmedAt: CONFIRMED_AT_CANONICAL, id: CHARGE_ID },
        complete: false,
      },
    });
  });

  it("rejects pending rows, wrong cursor keys and broken completeness", () => {
    expect(decodeSealedVendorDayPage({ ...DAY_PAGE, charges: [RECEIVED_ROW, PENDING_ROW] })).toEqual(
      issueAt(["charges", 1, "status"]),
    );
    expect(decodeSealedVendorDayPage({ ...DAY_PAGE, nextCursor: { createdAt: CREATED_AT, id: CHARGE_ID } })).toEqual(
      issueAt(["nextCursor", "confirmedAt"]),
    );
    expect(decodeSealedVendorDayPage({ ...DAY_PAGE, complete: true })).toEqual(issueAt(["complete"]));
    expect(decodeSealedVendorDayPage({ ...DAY_PAGE, nextCursor: null })).toEqual(issueAt(["complete"]));
    const otherCursor = {
      charges: [RECEIVED_ROW, RECEIVED_ROW],
      nextCursor: { confirmedAt: CONFIRMED_AT, id: OTHER_ID },
      complete: false,
    };
    expect(decodeSealedVendorDayPage(otherCursor)).toEqual(issueAt(["nextCursor"]));
  });
});
