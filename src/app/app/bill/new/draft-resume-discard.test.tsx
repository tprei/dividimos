import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useDraftStore } from "@/expenses/application/draft-store";
import { hasMeaningfulDraft } from "@/expenses/domain/draft-content";
import { DraftResumeBanner } from "@/expenses/ui/wizard/draft-resume-banner";
import { DiscardDraftDialog } from "@/expenses/ui/wizard/discard-draft-dialog";
import { selectDraftForType } from "@/expenses/ui/wizard/use-wizard-init";
import {
  clearDraftIntent,
  readDraftIntent,
  writeDraftIntent,
} from "@/expenses/infrastructure/draft-intent-storage";
import type { Person } from "@/people/domain/person";
import type { VoiceExpenseResult } from "@/expenses/server/parse-spoken-expense";

const me: Person = {
  id: "user-me",
  handle: "me",
  name: "Eu Mesmo",
  avatarUrl: null,
  isBot: false,
};

const otherUser: Person = {
  id: "user-other",
  handle: "other",
  name: "Outro Usuário",
  avatarUrl: null,
  isBot: false,
};

describe("Draft resume and discard behaviors", () => {
  beforeEach(() => {
    localStorage.clear();
    useDraftStore.getState().reset();
    useDraftStore.setState({ currentUser: me });
  });

  it("renders resume banner with Money total when only payers and billSplits are edited, and keeps edits intact on continue", async () => {
    const store = useDraftStore.getState();
    store.createExpense("", "single_amount");
    store.updateExpense({ totalAmountInput: 8900 });
    store.addParticipant(me);
    store.addParticipant(otherUser);
    store.splitBillEqually([me.id, otherUser.id]);
    store.setPayerFull(me.id);

    const liveState = useDraftStore.getState();
    expect(hasMeaningfulDraft(liveState, me.id)).toBe(true);

    const onContinue = vi.fn();
    const onDiscardRequest = vi.fn();

    render(
      <DraftResumeBanner
        title={liveState.expense?.title || null}
        itemCount={liveState.items.length}
        totalCents={liveState.totalAmountInput}
        onContinue={onContinue}
        onDiscardRequest={onDiscardRequest}
      />,
    );

    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByText("R$ 89,00")).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Continuar" }));
    expect(onContinue).toHaveBeenCalledOnce();

    const stateAfter = useDraftStore.getState();
    expect(stateAfter.payers).toMatchObject([{ userId: me.id, amountCents: 8900 }]);
    expect(stateAfter.billSplits).toHaveLength(2);
    expect(stateAfter.totalAmountInput).toBe(8900);
  });

  it("prompts dialog on meaningful draft type switch, preserving draft on keep and resetting on discard", async () => {
    const store = useDraftStore.getState();
    store.createExpense("Pizzaria", "itemized");
    store.addItem({
      description: "Pizza Calabresa",
      quantity: 1,
      unitPriceCents: 4500,
      totalPriceCents: 4500,
    });
    writeDraftIntent({ kind: "create", draftKey: store.draftKey });

    const preSwitchExpense = useDraftStore.getState().expense;
    expect(hasMeaningfulDraft(useDraftStore.getState(), me.id)).toBe(true);

    let dialogOpen = true;
    const handleKeep = vi.fn(() => {
      dialogOpen = false;
    });
    const handleDiscard = vi.fn(() => {
      clearDraftIntent();
      selectDraftForType(useDraftStore.getState(), "single_amount", null);
      dialogOpen = false;
    });

    const { rerender } = render(
      <DiscardDraftDialog
        open={dialogOpen}
        draftTitle={preSwitchExpense?.title || "Nova conta"}
        itemCount={useDraftStore.getState().items.length}
        totalCents={useDraftStore.getState().getGrandTotal()}
        mode="type-switch"
        isItemized={true}
        onDiscard={handleDiscard}
        onKeep={handleKeep}
      />,
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Manter rascunho" }));
    expect(handleKeep).toHaveBeenCalledOnce();

    expect(useDraftStore.getState().expense).toBe(preSwitchExpense);
    expect(useDraftStore.getState().items).toHaveLength(1);
    expect(readDraftIntent()).not.toBeNull();

    dialogOpen = true;
    rerender(
      <DiscardDraftDialog
        open={dialogOpen}
        draftTitle={preSwitchExpense?.title || "Nova conta"}
        itemCount={useDraftStore.getState().items.length}
        totalCents={useDraftStore.getState().getGrandTotal()}
        mode="type-switch"
        isItemized={true}
        onDiscard={handleDiscard}
        onKeep={handleKeep}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Descartar rascunho" }));
    expect(handleDiscard).toHaveBeenCalledOnce();

    const stateAfterDiscard = useDraftStore.getState();
    expect(stateAfterDiscard.expense?.expenseType).toBe("single_amount");
    expect(stateAfterDiscard.items).toHaveLength(0);
    expect(readDraftIntent()).toBeNull();
  });

  it("prompts dialog on voice parse over meaningful draft, preserves draftKey on cancel, and hydrates on confirm", async () => {
    const store = useDraftStore.getState();
    store.createExpense("Almoço Antigo", "single_amount");
    store.updateExpense({ totalAmountInput: 5000 });
    store.setOccurredOn("2026-09-10");

    const preVoiceDraftKey = useDraftStore.getState().draftKey;
    const preOccurredOn = useDraftStore.getState().occurredOn;
    expect(hasMeaningfulDraft(useDraftStore.getState(), me.id)).toBe(true);

    let dialogOpen = true;
    const handleVoiceCancel = vi.fn(() => {
      dialogOpen = false;
    });

    const voiceResult: VoiceExpenseResult = {
      title: "Churrasco de Domingo",
      amountCents: 6000,
      expenseType: "itemized",
      items: [{ description: "Carne", quantity: 1, unitPriceCents: 6000, totalCents: 6000 }],
      participants: [],
      merchantName: null,
    };

    const handleVoiceConfirm = vi.fn(() => {
      store.hydrateFromVoice(voiceResult, "group-1");
      writeDraftIntent({ kind: "create", draftKey: store.draftKey });
      dialogOpen = false;
    });

    const { rerender } = render(
      <DiscardDraftDialog
        open={dialogOpen}
        draftTitle={store.expense?.title || "Nova conta"}
        itemCount={store.items.length}
        totalCents={store.totalAmountInput}
        mode="voice"
        onDiscard={handleVoiceConfirm}
        onKeep={handleVoiceCancel}
      />,
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Manter rascunho" }));
    expect(handleVoiceCancel).toHaveBeenCalledOnce();

    const stateAfterCancel = useDraftStore.getState();
    expect(stateAfterCancel.draftKey).toBe(preVoiceDraftKey);
    expect(stateAfterCancel.occurredOn).toBe(preOccurredOn);
    expect(stateAfterCancel.expense?.title).toBe("Almoço Antigo");

    dialogOpen = true;
    rerender(
      <DiscardDraftDialog
        open={dialogOpen}
        draftTitle={store.expense?.title || "Nova conta"}
        itemCount={store.items.length}
        totalCents={store.totalAmountInput}
        mode="voice"
        onDiscard={handleVoiceConfirm}
        onKeep={handleVoiceCancel}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Descartar rascunho" }));
    expect(handleVoiceConfirm).toHaveBeenCalledOnce();

    const stateAfterConfirm = useDraftStore.getState();
    expect(stateAfterConfirm.expense?.title).toBe("Churrasco de Domingo");
    expect(stateAfterConfirm.expense?.expenseType).toBe("itemized");
  });

  it("switches type silently without dialog when current draft is baseline and empty", () => {
    const store = useDraftStore.getState();
    store.createExpense("", "itemized");

    expect(hasMeaningfulDraft(store, me.id)).toBe(false);

    selectDraftForType(store, "single_amount", null);

    const stateAfter = useDraftStore.getState();
    expect(stateAfter.expense?.expenseType).toBe("single_amount");
  });
});
