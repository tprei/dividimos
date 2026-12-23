"use client";

import { Loader2, Mic, Plus, Receipt } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import type { ExpenseSummary, GroupMember } from "@/types/ledger";
import { useShallow } from "zustand/react/shallow";
import toast from "react-hot-toast";
import { VoiceExpenseButton } from "@/components/bill/voice-expense-button";
import { VoiceBillReview, type ResolvedParticipant } from "@/components/bill/voice-bill-review";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { useUser } from "@/hooks/use-auth";
import { Money } from "@/components/shared/money";
import { DateTile } from "@/components/shared/date-tile";
import { MyPart } from "@/components/shared/my-part";
import { ListRow } from "@/components/ui/list-row";
import { SectionCard } from "@/components/ui/section-card";
import { haptics } from "@/hooks/use-haptics";
import { ledgerErrorMessage } from "@/lib/sync/errors";
import { loadMoreExpenses } from "@/lib/sync/refresh";
import { useAppStore } from "@/stores/app-store";
import { selectExpenseList } from "@/stores/app-selectors";
import { useBillStore } from "@/stores/bill-store";
import type { VoiceExpenseResult } from "@/lib/voice-expense-parser";
import { hasMeaningfulDraft } from "@/lib/bill-draft";
import { DiscardDraftDialog } from "@/components/bill/wizard/discard-draft-dialog";
import { writeDraftIntent } from "@/lib/draft-intent";

/** "Dezembro" this year, "Dezembro de 2025" otherwise. */
function monthLabel(month: string): string {
  const label = new Date(`${month}-15T12:00:00`).toLocaleDateString("pt-BR", {
    month: "long",
    year: month.slice(0, 4) === String(new Date().getFullYear()) ? undefined : "numeric",
  });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** Newest month first, and newest day first inside it. */
function byMonth(expenses: readonly ExpenseSummary[]): [string, ExpenseSummary[]][] {
  const months = new Map<string, ExpenseSummary[]>();
  for (const expense of [...expenses].sort((a, b) => b.occurredOn.localeCompare(a.occurredOn))) {
    const month = expense.occurredOn.slice(0, 7);
    months.set(month, [...(months.get(month) ?? []), expense]);
  }
  return [...months];
}

interface GroupExpensesSectionProps {
  groupId: string;
  members: GroupMember[];
}

export function GroupExpensesSection({ groupId, members }: GroupExpensesSectionProps) {
  const router = useRouter();
  const user = useUser();
  const [showVoiceInput, setShowVoiceInput] = useState(false);
  const [voiceResult, setVoiceResult] = useState<VoiceExpenseResult | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pendingVoice, setPendingVoice] = useState<{
    result: VoiceExpenseResult;
    resolvedParticipants: ResolvedParticipant[];
  } | null>(null);
  const [discardDialogOpen, setDiscardDialogOpen] = useState(false);
  const [draftSnapshot, setDraftSnapshot] = useState<{
    title: string;
    itemCount: number;
    totalCents: number;
    isItemized: boolean;
  } | null>(null);

  const expenses = useAppStore(useShallow((s) => selectExpenseList(s, groupId)));
  const complete = useAppStore((s) => s.expenseLists[groupId]?.complete ?? true);

  const billStore = useBillStore(
    useShallow((s) => ({
      setCurrentUser: s.setCurrentUser,
      hydrateFromVoice: s.hydrateFromVoice,
      addParticipant: s.addParticipant,
      addGuest: s.addGuest,
    })),
  );

  const { voiceMembers, modalMembers } = useMemo(() => {
    const acceptedMembers = members.filter((m) => m.status === "accepted");
    return {
      voiceMembers: acceptedMembers.map((m) => ({
        handle: m.user.handle,
        name: m.user.name,
      })),
      modalMembers: acceptedMembers.map((m) => ({
        id: m.userId,
        handle: m.user.handle,
        name: m.user.name,
        avatarUrl: m.user.avatarUrl ?? undefined,
      })),
    };
  }, [members]);

  const months = byMonth(expenses);

  const handleLoadMore = async () => {
    if (loadingMore) return;
    setLoadingMore(true);
    try {
      await loadMoreExpenses(groupId);
    } catch (e) {
      toast.error(ledgerErrorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  };

  const handleVoiceResult = useCallback((result: VoiceExpenseResult) => {
    setVoiceResult(result);
    setVoiceError(null);
  }, []);

  const handleVoiceRecordStart = useCallback(() => {
    setVoiceResult(null);
    setVoiceError(null);
  }, []);

  const handleVoiceError = useCallback((message: string) => {
    setVoiceError(message);
  }, []);

  const commitVoiceExpense = useCallback(
    (result: VoiceExpenseResult, resolvedParticipants: ResolvedParticipant[]) => {
      if (!user) return;
      billStore.setCurrentUser(user);
      billStore.hydrateFromVoice(result, groupId);

      for (const rp of resolvedParticipants) {
        if (rp.type === "member") {
          billStore.addParticipant({
            id: rp.userId,
            email: "",
            handle: rp.handle,
            name: rp.name,
            avatarUrl: rp.avatarUrl,
            onboarded: true,
            createdAt: "",
          });
        } else {
          billStore.addGuest(rp.name);
        }
      }

      writeDraftIntent({ kind: "create", draftKey: useBillStore.getState().draftKey });
      setVoiceResult(null);
      setShowVoiceInput(false);
      router.push(`/app/bill/new?groupId=${groupId}&step=payer`);
    },
    [user, billStore, groupId, router],
  );

  const handleVoiceConfirm = useCallback(
    (result: VoiceExpenseResult, resolvedParticipants: ResolvedParticipant[]) => {
      if (!user) return;
      const liveStore = useBillStore.getState();
      if (hasMeaningfulDraft(liveStore, user.id)) {
        setDraftSnapshot({
          title:
            liveStore.expense?.title ||
            (liveStore.expense?.expenseType === "itemized" ? "Nova conta" : "Conta sem título"),
          itemCount: liveStore.items.length,
          totalCents:
            liveStore.expense?.expenseType === "itemized"
              ? liveStore.getGrandTotal()
              : liveStore.totalAmountInput,
          isItemized: liveStore.expense?.expenseType === "itemized",
        });
        setPendingVoice({ result, resolvedParticipants });
        setDiscardDialogOpen(true);
        return;
      }
      commitVoiceExpense(result, resolvedParticipants);
    },
    [user, commitVoiceExpense],
  );

  const handleDiscardVoiceConfirm = useCallback(() => {
    if (!pendingVoice) return;
    commitVoiceExpense(pendingVoice.result, pendingVoice.resolvedParticipants);
    setPendingVoice(null);
    setDiscardDialogOpen(false);
    setDraftSnapshot(null);
  }, [pendingVoice, commitVoiceExpense]);

  const handleDiscardVoiceKeep = useCallback(() => {
    setPendingVoice(null);
    setDiscardDialogOpen(false);
    setDraftSnapshot(null);
  }, []);

  const handleVoiceCancel = useCallback(() => {
    setVoiceResult(null);
    setShowVoiceInput(false);
  }, []);

  return (
    <section>
      <div className="space-y-3">
        <div className="flex gap-2">
          <Button
            variant="outline"
            className="flex-1 gap-2"
            onClick={() => { haptics.tap(); router.push(`/app/bill/new?groupId=${groupId}`); }}
          >
            <Plus className="h-4 w-4" />
            Nova conta
          </Button>
          <Button
            variant="outline"
            className="gap-2"
            aria-label="Adicionar conta por voz"
            aria-expanded={showVoiceInput}
            disabled={voiceResult !== null}
            onClick={() => {
              haptics.selectionChanged();
              const next = !showVoiceInput;
              setShowVoiceInput(next);
              if (!next) setVoiceError(null);
            }}
          >
            <Mic className="h-4 w-4" />
          </Button>
        </div>

        <DiscardDraftDialog
          open={discardDialogOpen}
          draftTitle={draftSnapshot?.title ?? "Nova conta"}
          itemCount={draftSnapshot?.itemCount ?? 0}
          totalCents={draftSnapshot?.totalCents ?? 0}
          mode="voice"
          isItemized={draftSnapshot?.isItemized}
          onDiscard={handleDiscardVoiceConfirm}
          onKeep={handleDiscardVoiceKeep}
        />

        {showVoiceInput && (
          <div className="space-y-2">
            <VoiceExpenseButton
              members={voiceMembers}
              onResult={handleVoiceResult}
              onError={handleVoiceError}
              onRecordStart={handleVoiceRecordStart}
              review={voiceResult && user ? (
                <VoiceBillReview
                  result={voiceResult}
                  me={user}
                  people={modalMembers}
                  inGroup
                  onConfirm={handleVoiceConfirm}
                  onCancel={handleVoiceCancel}
                />
              ) : undefined}
            />
            {voiceError && !voiceResult && (
              <p className="text-center text-sm text-destructive">{voiceError}</p>
            )}
          </div>
        )}

        {expenses.length === 0 ? (
          <EmptyState
            icon={Receipt}
            title="Nenhuma conta ainda"
            description="Os gastos compartilhados ficam aqui."
          />
        ) : (
          months.map(([month, entries]) => (
            <section key={month} aria-label={monthLabel(month)} className="space-y-2">
              <h3 className="px-1 text-sm font-semibold text-muted-foreground">{monthLabel(month)}</h3>
              <SectionCard>
                {entries.map((expense) => {
                  const deleted = expense.status === "deleted";
                  return (
                    <ListRow
                      key={expense.id}
                      href={`/app/bill/${expense.id}`}
                      title={expense.title}
                      subtitle={deleted ? "Conta excluída" : undefined}
                      className={deleted ? "text-muted-foreground" : undefined}
                      leading={<DateTile date={expense.occurredOn} />}
                      amount={<Money cents={expense.totalCents} size="sm" />}
                      note={deleted ? undefined : <MyPart shareCents={expense.myShareCents} paidCents={expense.myPaidCents} />}
                    />
                  );
                })}
              </SectionCard>
            </section>
          ))
        )}

        {!complete && expenses.length > 0 && (
          <Button
            variant="outline"
            className="w-full gap-2"
            onClick={handleLoadMore}
            disabled={loadingMore}
          >
            {loadingMore && <Loader2 className="h-4 w-4 animate-spin" />}
            Carregar mais
          </Button>
        )}
      </div>
    </section>
  );
}
