// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  emptyGroupLedgerState,
  type ExpenseFoldEntry,
  type GroupLedgerState,
  type SettlementFoldEntry,
} from "@/ledger/domain/fold";
import { getSupabaseStorageNamespace } from "@/shared/backend/storage-namespace";
import {
  attemptIdFor,
  attemptScope,
  beginAttempt,
  clearAttemptIds,
  endsAttempt,
  forgetAttemptId,
  forgetLandedAttemptIds,
  keepLateAttemptId,
  lateAttemptId,
} from "./attempt-storage";
import { RequestError } from "@/shared/kernel/request-error";

const GROUP = "group-1";
const ME = "user-me";
const SCOPE = attemptScope(ME, GROUP);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function storedKey(kind: string, scope: string): string {
  return `dividimos-attempt-v1:${kind}:${getSupabaseStorageNamespace()}:${scope}`;
}

function settlementEntry(settlementId: string): SettlementFoldEntry {
  return {
    seq: 1,
    settlementId,
    operationId: settlementId,
    fromKind: "user",
    fromId: ME,
    toUserId: "user-bob",
    authorId: ME,
    amountCents: 1200,
    allowOverpay: false,
    createdAt: "2026-01-01T10:00:00Z",
    valid: true,
    reason: null,
    voided: false,
    voidSeq: null,
    voidedAt: null,
    voidedBy: null,
  };
}

function expenseEntry(): ExpenseFoldEntry {
  return {
    creatorId: ME,
    createdAt: "2026-01-01T10:00:00Z",
    v1AssignmentRoomId: null,
    lastVersionNo: 0,
    versions: [],
    current: null,
    invalidLatest: false,
    unsupported: false,
  };
}

function ledgerWith(settlementIds: readonly string[], expenseIds: readonly string[] = []): GroupLedgerState {
  return {
    ...emptyGroupLedgerState(GROUP),
    settlements: new Map(settlementIds.map((id): [string, SettlementFoldEntry] => [id, settlementEntry(id)])),
    expenses: new Map(expenseIds.map((id): [string, ExpenseFoldEntry] => [id, expenseEntry()])),
  };
}

async function reloadPage() {
  vi.resetModules();
  return import("./attempt-storage");
}

describe("attempt ids", () => {
  beforeEach(() => {
    clearAttemptIds();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reuses the stored id for the same input after a reload", async () => {
    const id = attemptIdFor("group-payment", SCOPE, "pay");
    const page = await reloadPage();
    expect(page.attemptIdFor("group-payment", SCOPE, "pay")).toBe(id);
  });

  it("starts a new id when the input changes", () => {
    const first = attemptIdFor("group-payment", SCOPE, "pay 20");
    const second = attemptIdFor("group-payment", SCOPE, "pay 30");
    expect(second).not.toBe(first);
    expect(attemptIdFor("group-payment", SCOPE, "pay 30")).toBe(second);
  });

  it("keeps the stored id when a different id is forgotten", () => {
    const id = attemptIdFor("group-payment", SCOPE, "pay");
    forgetAttemptId("group-payment", SCOPE, "another-id");
    expect(attemptIdFor("group-payment", SCOPE, "pay")).toBe(id);
  });

  it("starts a new id for the same input once the write is acknowledged", () => {
    const id = attemptIdFor("group-payment", SCOPE, "pay");
    forgetAttemptId("group-payment", SCOPE, id);
    expect(attemptIdFor("group-payment", SCOPE, "pay")).not.toBe(id);
  });

  it("keeps an id this page holds when the verified ledger shows it landed", () => {
    const id = attemptIdFor("group-payment", SCOPE, "pay");
    forgetLandedAttemptIds(ME, GROUP, ledgerWith([id]));
    expect(attemptIdFor("group-payment", SCOPE, "pay")).toBe(id);
  });

  it("starts a new id when the write begins again after the ledger showed it landed", () => {
    const id = attemptIdFor("group-payment", SCOPE, "pay");
    forgetLandedAttemptIds(ME, GROUP, ledgerWith([id]));
    beginAttempt("group-payment", SCOPE);
    expect(attemptIdFor("group-payment", SCOPE, "pay")).not.toBe(id);
  });

  it("keeps the id of a write begun again before the ledger shows it landed", () => {
    const id = attemptIdFor("group-payment", SCOPE, "pay");
    beginAttempt("group-payment", SCOPE);
    forgetLandedAttemptIds(ME, GROUP, ledgerWith([id]));
    expect(attemptIdFor("group-payment", SCOPE, "pay")).toBe(id);
  });

  it("keeps a stored id begun again after a reload when the ledger shows it before the user confirms", async () => {
    const id = attemptIdFor("group-payment", SCOPE, "pay");
    const page = await reloadPage();
    page.beginAttempt("group-payment", SCOPE);
    page.forgetLandedAttemptIds(ME, GROUP, ledgerWith([id]));
    expect(page.attemptIdFor("group-payment", SCOPE, "pay")).toBe(id);
    page.beginAttempt("group-payment", SCOPE);
    expect(page.attemptIdFor("group-payment", SCOPE, "pay")).not.toBe(id);
  });

  it("keeps an unanswered id begun again after another tab emptied the storage", () => {
    const id = attemptIdFor("group-payment", SCOPE, "pay");
    localStorage.removeItem(storedKey("group-payment", SCOPE));
    beginAttempt("group-payment", SCOPE);
    expect(attemptIdFor("group-payment", SCOPE, "pay")).toBe(id);
  });

  it("starts a new id after a reload once the ledger showed the write to the page that sent it", async () => {
    const id = attemptIdFor("group-payment", SCOPE, "pay");
    forgetLandedAttemptIds(ME, GROUP, ledgerWith([id]));
    const page = await reloadPage();
    expect(page.attemptIdFor("group-payment", SCOPE, "pay")).not.toBe(id);
  });

  it("keeps this page's id when another tab empties the storage", () => {
    const id = attemptIdFor("group-payment", SCOPE, "pay");
    localStorage.removeItem(storedKey("group-payment", SCOPE));
    expect(attemptIdFor("group-payment", SCOPE, "pay")).toBe(id);
  });

  it("keeps this page's id when another tab stores a different write", () => {
    const id = attemptIdFor("group-payment", SCOPE, "pay");
    const other = JSON.stringify({ input: "pay carol", id: "5d0e4c1e-8a57-4a52-9d0c-1f2f6a2b7c11" });
    localStorage.setItem(storedKey("group-payment", SCOPE), other);
    expect(attemptIdFor("group-payment", SCOPE, "pay")).toBe(id);
    forgetAttemptId("group-payment", SCOPE, id);
    expect(localStorage.getItem(storedKey("group-payment", SCOPE))).toBe(other);
  });

  it.each([
    ["fact_rejected", true],
    ["expense_deleted", true],
    ["settlement_voided", true],
    ["network", false],
    ["group_locked", false],
    ["invalid_argument", false],
  ] as const)("treats %s as the end of an attempt: %s", (code, ends) => {
    expect(endsAttempt(new RequestError(code))).toBe(ends);
  });

  it("does not end an attempt on an error that is not a ledger answer", () => {
    expect(endsAttempt(new TypeError("Failed to fetch"))).toBe(false);
  });

  describe("an id whose first request can still arrive", () => {
    it("is kept for the next write, also after a reload, until that write is acknowledged", async () => {
      const id = attemptIdFor("dm-charge", SCOPE, "charge 20");
      expect(lateAttemptId("dm-charge", SCOPE)).toBeNull();
      keepLateAttemptId("dm-charge", SCOPE, id);
      expect(lateAttemptId("dm-charge", SCOPE)).toBe(id);

      const page = await reloadPage();
      expect(page.lateAttemptId("dm-charge", SCOPE)).toBe(id);
      page.forgetAttemptId("dm-charge", SCOPE, id);
      expect(page.lateAttemptId("dm-charge", SCOPE)).toBeNull();
    });

    it("is dropped when the next write begins after the ledger showed it", () => {
      const id = attemptIdFor("dm-charge", SCOPE, "charge 20");
      keepLateAttemptId("dm-charge", SCOPE, id);
      beginAttempt("dm-charge", SCOPE);
      expect(lateAttemptId("dm-charge", SCOPE)).toBe(id);

      forgetLandedAttemptIds(ME, GROUP, ledgerWith([], [id]));
      expect(lateAttemptId("dm-charge", SCOPE)).toBe(id);
      beginAttempt("dm-charge", SCOPE);
      expect(lateAttemptId("dm-charge", SCOPE)).toBeNull();
    });

    it("is only the one this page sent last", () => {
      const first = attemptIdFor("dm-charge", SCOPE, "charge 20");
      attemptIdFor("dm-charge", SCOPE, "charge 30");
      keepLateAttemptId("dm-charge", SCOPE, first);
      expect(lateAttemptId("dm-charge", SCOPE)).toBeNull();
    });
  });

  it("forgets landed payments and charges a previous page left behind", async () => {
    const paid = attemptIdFor("group-payment", SCOPE, "pay");
    const charged = attemptIdFor("dm-charge", SCOPE, "charge");
    const page = await reloadPage();
    page.forgetLandedAttemptIds(ME, GROUP, ledgerWith([paid], [charged]));
    expect(page.attemptIdFor("group-payment", SCOPE, "pay")).not.toBe(paid);
    expect(page.attemptIdFor("dm-charge", SCOPE, "charge")).not.toBe(charged);
  });

  it("keeps landed ids from other groups and other members", async () => {
    const otherGroup = attemptIdFor("group-payment", attemptScope(ME, "group-2"), "pay");
    const carol = attemptIdFor("group-payment", attemptScope("user-carol", GROUP), "pay");
    const page = await reloadPage();
    page.forgetLandedAttemptIds(ME, GROUP, ledgerWith([otherGroup, carol]));
    expect(page.attemptIdFor("group-payment", attemptScope(ME, "group-2"), "pay")).toBe(otherGroup);
    expect(page.attemptIdFor("group-payment", attemptScope("user-carol", GROUP), "pay")).toBe(carol);
  });

  it.each(["not json", JSON.stringify({ input: "pay" })])(
    "replaces a corrupt stored value %s",
    (raw) => {
      localStorage.setItem(storedKey("group-payment", SCOPE), raw);
      const id = attemptIdFor("group-payment", SCOPE, "pay");
      expect(id).toMatch(UUID);
      expect(attemptIdFor("group-payment", SCOPE, "pay")).toBe(id);
    },
  );

  it("keeps the id for a retry when the browser refuses to store it", () => {
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("quota exceeded", "QuotaExceededError");
    });
    const id = attemptIdFor("group-payment", SCOPE, "pay");
    expect(id).toMatch(UUID);
    expect(attemptIdFor("group-payment", SCOPE, "pay")).toBe(id);
  });

  it("clears only this deployment's attempt ids", () => {
    attemptIdFor("group-payment", SCOPE, "pay");
    const foreign = `dividimos-attempt-v1:group-payment:https://other.example.supabase.co:${SCOPE}`;
    const foreignValue = JSON.stringify({ input: "pay", id: "foreign-id" });
    localStorage.setItem(foreign, foreignValue);
    clearAttemptIds();
    expect(localStorage.getItem(storedKey("group-payment", SCOPE))).toBeNull();
    expect(localStorage.getItem(foreign)).toBe(foreignValue);
  });
});
