import { describe, expect, it, vi } from "vitest";
import "@/account/application/connect-contexts";
import type * as ClientModule from "@/shared/backend/rpc";
import { rpc } from "@/shared/backend/rpc";
import * as encryptedExpenseMutations from "@/expenses/application/save-expense";
import * as encryptedGuestClaims from "./claim-guest";
import type * as EncryptedLedgerRefreshModule from "./load-group";
import * as encryptedLedgerRefresh from "./load-group";
import * as encryptedSettlementMutations from "@/settlements/application/save-payment";
import * as ledgerConversationRead from "@/conversations/application/load-conversation";
import * as ledgerEvents from "@/shell/application/load-activity";
import * as ledgerExpenseRead from "@/expenses/application/load-expenses";
import * as ledgerSettlementRead from "@/settlements/application/load-payment";
import * as ledgerSharedSpending from "./load-shared-spending";
import {
  createExpense,
  deleteExpense,
  editExpense,
  restoreExpense,
} from "@/expenses/application/save-expense";
import { recordSettlement, voidSettlement } from "@/settlements/application/save-payment";
import { claimGuest, createGuestClaimToken, revokeGuestClaimToken } from "@/groups/application/claim-guest";
import { refreshGroup } from "@/groups/application/refresh-group";
import { loadActivity } from "@/shell/application/load-activity";
import { loadConversation } from "@/conversations/application/load-conversation";
import { loadMoreExpenses, loadMyExpenses, refreshExpense } from "@/expenses/application/load-expenses";
import { refreshSettlement } from "@/settlements/application/load-payment";
import { refreshSharedSpending } from "@/groups/application/load-shared-spending";

vi.mock("@/shared/backend/rpc", async (importOriginal) => ({
  ...(await importOriginal<typeof ClientModule>()),
  rpc: vi.fn(async () => []),
}));

vi.mock("./load-group", async (importOriginal) => ({
  ...(await importOriginal<typeof EncryptedLedgerRefreshModule>()),
  refreshLedgerProjection: vi.fn(async () => {}),
}));
// Breaks the chat-reconcile -> refresh import cycle, which otherwise bypasses the mock above.
vi.mock("@/conversations/application/catch-up-chat", () => ({ reconcileChat: vi.fn() }));
// Breaks the room-ledger-version -> assignment-rooms -> refresh cycle, which otherwise bypasses the mock above.
vi.mock("@/rooms/application/room-expense-version", () => ({ readRoomKey: vi.fn() }));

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
