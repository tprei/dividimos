import { describe, expect, it, vi } from "vitest";
import type * as ClientModule from "./client";
import { rpc } from "./client";
import * as encryptedExpenseMutations from "./encrypted-expense-mutations";
import * as encryptedGuestClaims from "./encrypted-guest-claims";
import type * as EncryptedLedgerRefreshModule from "./encrypted-ledger-refresh";
import * as encryptedLedgerRefresh from "./encrypted-ledger-refresh";
import * as encryptedPix from "./encrypted-pix";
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
  recordSettlement,
  restoreExpense,
  voidSettlement,
} from "./mutations";
import { claimGuest, createGuestClaimToken, revokeGuestClaimToken } from "./mutations-group";
import { generatePixCode, generateSelfPixCode, saveProfilePix, selectOwnPix } from "./pix";
import * as pixVaultSync from "./pix-vault-sync";
import {
  loadActivity,
  loadConversation,
  loadMoreExpenses,
  loadMyExpenses,
  refreshExpense,
  refreshGroup,
  refreshSettlement,
  refreshSharedSpending,
} from "./refresh";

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
    expect(refreshExpense).toBe(ledgerExpenseRead.refreshLedgerExpense);
    expect(refreshSettlement).toBe(ledgerSettlementRead.refreshLedgerSettlement);
    expect(refreshSharedSpending).toBe(ledgerSharedSpending.refreshLedgerSharedSpending);
    expect(loadMoreExpenses).toBe(ledgerExpenseRead.loadMoreLedgerExpenses);
    expect(loadMyExpenses).toBe(ledgerExpenseRead.loadMyLedgerExpenses);
    expect(loadActivity).toBe(ledgerEvents.loadLedgerActivity);
    expect(loadConversation).toBe(ledgerConversationRead.loadLedgerConversation);
  });

  it("re-exports the guest claim adapters under their facade names", () => {
    expect(claimGuest).toBe(encryptedGuestClaims.claimGuest);
    expect(createGuestClaimToken).toBe(encryptedGuestClaims.issueGuestClaimFor);
    expect(revokeGuestClaimToken).toBe(encryptedGuestClaims.revokeGuestClaim);
  });

  it("re-exports the encrypted pix adapters and the vault pix sync", () => {
    expect(generatePixCode).toBe(encryptedPix.generatePixCode);
    expect(generateSelfPixCode).toBe(encryptedPix.generateSelfPixCode);
    expect(saveProfilePix).toBe(pixVaultSync.saveVaultProfilePix);
    expect(selectOwnPix).toBe(pixVaultSync.selectVaultOwnPix);
  });

  it("refreshGroup refreshes the projection and the group's open assignment rooms", async () => {
    await refreshGroup("g1");

    expect(encryptedLedgerRefresh.refreshLedgerProjection).toHaveBeenCalledWith("g1");
    await vi.waitFor(() =>
      expect(rpc).toHaveBeenCalledWith("list_open_assignment_rooms", { p_group_id: "g1" }, expect.any(Function)),
    );
  });
});
