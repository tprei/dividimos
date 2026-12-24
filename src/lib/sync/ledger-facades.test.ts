import { describe, expect, it, vi } from "vitest";
import "@/account/application/connect-contexts";
import type * as ClientModule from "./client";
import { rpc } from "./client";
import * as encryptedExpenseMutations from "./encrypted-expense-mutations";
import * as encryptedGuestClaims from "./encrypted-guest-claims";
import type * as EncryptedLedgerRefreshModule from "./encrypted-ledger-refresh";
import * as encryptedLedgerRefresh from "./encrypted-ledger-refresh";
import * as encryptedSettlementMutations from "./encrypted-settlement-mutations";
import * as ledgerConversationRead from "./ledger-conversation-read";
import * as ledgerEvents from "./ledger-events";
import * as ledgerExpenseRead from "./ledger-expense-read";
import * as ledgerSettlementRead from "./ledger-settlement-read";
import * as ledgerSharedSpending from "./ledger-shared-spending";
import {
  createExpense,
  deleteExpense,
  editExpense,
  restoreExpense,
} from "@/lib/sync/encrypted-expense-mutations";
import { recordSettlement, voidSettlement } from "@/lib/sync/encrypted-settlement-mutations";
import { claimGuest, createGuestClaimToken, revokeGuestClaimToken } from "@/lib/sync/encrypted-guest-claims";
import { refreshGroup } from "@/groups/application/refresh-group";
import { loadActivity } from "@/lib/sync/ledger-events";
import { loadConversation } from "@/lib/sync/ledger-conversation-read";
import { loadMoreExpenses, loadMyExpenses, refreshExpense } from "@/lib/sync/ledger-expense-read";
import { refreshSettlement } from "@/lib/sync/ledger-settlement-read";
import { refreshSharedSpending } from "@/lib/sync/ledger-shared-spending";

vi.mock("./client", async (importOriginal) => ({
  ...(await importOriginal<typeof ClientModule>()),
  rpc: vi.fn(async () => []),
}));

vi.mock("./encrypted-ledger-refresh", async (importOriginal) => ({
  ...(await importOriginal<typeof EncryptedLedgerRefreshModule>()),
  refreshLedgerProjection: vi.fn(async () => {}),
}));
// Breaks the chat-reconcile -> refresh import cycle, which otherwise bypasses the mock above.
vi.mock("./chat-reconcile", () => ({ reconcileChat: vi.fn() }));
// Breaks the room-ledger-version -> assignment-rooms -> refresh cycle, which otherwise bypasses the mock above.
vi.mock("./room-ledger-version", () => ({ readRoomKey: vi.fn() }));

describe("ledger facades", () => {
  it("re-exports the encrypted expense and settlement mutations", () => {
    expect(createExpense).toBe(encryptedExpenseMutations.createExpense);
    expect(editExpense).toBe(encryptedExpenseMutations.editExpense);
    expect(deleteExpense).toBe(encryptedExpenseMutations.deleteExpense);
    expect(restoreExpense).toBe(encryptedExpenseMutations.restoreExpense);
    expect(recordSettlement).toBe(encryptedSettlementMutations.recordSettlement);
    expect(voidSettlement).toBe(encryptedSettlementMutations.voidSettlement);
  });

  it("re-exports the encrypted ledger reads under their facade names", () => {
    expect(refreshExpense).toBe(ledgerExpenseRead.refreshExpense);
    expect(refreshSettlement).toBe(ledgerSettlementRead.refreshSettlement);
    expect(refreshSharedSpending).toBe(ledgerSharedSpending.refreshSharedSpending);
    expect(loadMoreExpenses).toBe(ledgerExpenseRead.loadMoreExpenses);
    expect(loadMyExpenses).toBe(ledgerExpenseRead.loadMyExpenses);
    expect(loadActivity).toBe(ledgerEvents.loadActivity);
    expect(loadConversation).toBe(ledgerConversationRead.loadConversation);
  });

  it("re-exports the guest claim adapters under their facade names", () => {
    expect(claimGuest).toBe(encryptedGuestClaims.claimGuest);
    expect(createGuestClaimToken).toBe(encryptedGuestClaims.createGuestClaimToken);
    expect(revokeGuestClaimToken).toBe(encryptedGuestClaims.revokeGuestClaimToken);
  });

  it("refreshGroup refreshes the projection and the group's open assignment rooms", async () => {
    await refreshGroup("g1");

    expect(encryptedLedgerRefresh.refreshLedgerProjection).toHaveBeenCalledWith("g1");
    await vi.waitFor(() =>
      expect(rpc).toHaveBeenCalledWith("list_open_assignment_rooms", { p_group_id: "g1" }, expect.any(Function)),
    );
  });
});
