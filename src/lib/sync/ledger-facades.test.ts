import { describe, expect, it, vi } from "vitest";
import type * as ClientModule from "./client";
import { rpc } from "./client";
import * as encryptedExpenseMutations from "./encrypted-expense-mutations";
import * as encryptedGuestClaims from "./encrypted-guest-claims";
import type * as EncryptedLedgerRefreshModule from "./encrypted-ledger-refresh";
import * as encryptedLedgerRefresh from "./encrypted-ledger-refresh";
import * as encryptedPix from "./encrypted-pix";
import * as encryptedSettlementMutations from "./encrypted-settlement-mutations";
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
    expect(refreshExpense).toBe(encryptedLedgerRefresh.refreshLedgerExpense);
    expect(refreshSettlement).toBe(encryptedLedgerRefresh.refreshLedgerSettlement);
    expect(refreshSharedSpending).toBe(encryptedLedgerRefresh.refreshLedgerSharedSpending);
    expect(loadMoreExpenses).toBe(encryptedLedgerRefresh.loadMoreLedgerExpenses);
    expect(loadMyExpenses).toBe(encryptedLedgerRefresh.loadMyLedgerExpenses);
    expect(loadActivity).toBe(encryptedLedgerRefresh.loadLedgerActivity);
    expect(loadConversation).toBe(encryptedLedgerRefresh.loadLedgerConversation);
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
