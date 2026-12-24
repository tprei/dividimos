"use client";

import { Mic, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { GroupMember } from "@/groups/domain/group";
import { useShallow } from "zustand/react/shallow";
import toast from "react-hot-toast";
import { VoiceExpenseButton } from "@/expenses/ui/voice/voice-expense-button";
import { VoiceReview } from "@/expenses/ui/voice/voice-review";
import { useGroupVoiceExpense } from "@/expenses/ui/list/use-group-voice-expense";
import { EmptyState } from "@/shared/ui/empty-state";
import { Button } from "@/shared/ui/button";
import { Money } from "@/shared/ui/money";
import { DateTile } from "@/shared/ui/date-tile";
import { MyPart } from "@/shared/ui/my-part";
import { ListRow } from "@/shared/ui/list-row";
import { SectionCard } from "@/shared/ui/section-card";
import { haptics } from "@/shared/device/haptics";
import type { ExpenseSummary } from "@/ledger/domain/expense-record";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { loadMoreExpenses } from "@/expenses/application/load-expenses";
import { useAppStore } from "@/store/app-store";
import { selectExpenseList } from "@/expenses/application/expense-rows";
import { DiscardDraftDialog } from "@/expenses/ui/wizard/discard-draft-dialog";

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
  const user = useAppStore((state) => (state.hydrated ? state.me : null));
  const {
    showVoiceInput,
    voiceResult,
    voiceError,
    voiceMembers,
    modalMembers,
    discardDialogOpen,
    draftSnapshot,
    toggleVoiceInput,
    handleVoiceResult,
    handleVoiceRecordStart,
    handleVoiceError,
    handleVoiceConfirm,
    handleVoiceCancel,
    handleDiscardVoiceConfirm,
    handleDiscardVoiceKeep,
  } = useGroupVoiceExpense({ groupId, members, user });
  const [loadingMore, setLoadingMore] = useState(false);

  const expenses = useAppStore(useShallow((s) => selectExpenseList(s, groupId)));
  const complete = useAppStore((s) => s.expenseLists[groupId]?.complete ?? true);

  const months = byMonth(expenses);

  const handleLoadMore = async () => {
    if (loadingMore) return;
    setLoadingMore(true);
    try {
      await loadMoreExpenses(groupId);
    } catch (e) {
      toast.error(requestErrorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  };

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
            onClick={toggleVoiceInput}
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
                <VoiceReview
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
            miniature="pizza"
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
            pending={loadingMore}
            pendingLabel="Carregando…"
          >
            Carregar mais
          </Button>
        )}
      </div>
    </section>
  );
}
