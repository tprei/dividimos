import { beforeEach, describe, expect, it } from "vitest";
import { getDraftOwner, openAccountDraft, removeAccountDraft, setDraftOwner } from "./draft-owner";
import { useDraftStore } from "@/expenses/application/draft-store";

const liveKey = useDraftStore.persist.getOptions().name ?? "dividimos-draft";

describe("openAccountDraft", () => {
  const draft = () => useDraftStore.getState();

  beforeEach(() => {
    draft().reset();
    window.localStorage.clear();
  });

  it("gives each account back its own draft", () => {
    openAccountDraft("user-a");
    draft().createExpense("Gasolina", "single_amount");
    draft().updateExpense({ totalAmountInput: 6890 });

    openAccountDraft("user-b");
    expect(draft().expense).toBeNull();
    draft().createExpense("Farmácia", "single_amount");

    openAccountDraft("user-a");
    expect(draft().expense?.title).toBe("Gasolina");
    expect(draft().totalAmountInput).toBe(6890);
    openAccountDraft("user-b");
    expect(draft().expense?.title).toBe("Farmácia");
  });

  it("changes nothing in the draft being written when the same account opens again", () => {
    openAccountDraft("user-a");
    draft().createExpense("Gasolina", "single_amount");
    const written = draft();

    openAccountDraft("user-a");

    expect(draft()).toBe(written);
  });

  it("loads the draft another tab already brought back", () => {
    openAccountDraft("user-a");
    draft().createExpense("Gasolina", "single_amount");
    const broughtBack = window.localStorage.getItem(liveKey) ?? "";
    draft().reset();
    window.localStorage.setItem(liveKey, broughtBack);

    openAccountDraft("user-a");

    expect(draft().expense?.title).toBe("Gasolina");
  });

  it("keeps a draft that never had an owner over an older one set aside", () => {
    openAccountDraft("user-a");
    draft().createExpense("Gasolina", "single_amount");
    openAccountDraft("user-b");
    window.localStorage.removeItem("dividimos-draft-owner");
    draft().createExpense("Cobrança - Bia", "single_amount");

    openAccountDraft("user-a");

    expect(draft().expense?.title).toBe("Cobrança - Bia");
    expect(getDraftOwner()).toBe("user-a");
  });
});

describe("removeAccountDraft", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("drops a live draft written before owners were tracked", () => {
    window.localStorage.setItem(liveKey, "{\"state\":{}}");
    window.localStorage.setItem(`${liveKey}:user-a`, "{\"state\":{}}");

    removeAccountDraft("user-a");

    expect(window.localStorage.getItem(liveKey)).toBeNull();
    expect(window.localStorage.getItem(`${liveKey}:user-a`)).toBeNull();
  });

  it("keeps another account's live draft", () => {
    window.localStorage.setItem(liveKey, "{\"state\":{}}");
    setDraftOwner("user-b");

    removeAccountDraft("user-a");

    expect(window.localStorage.getItem(liveKey)).toBe("{\"state\":{}}");
  });
});
