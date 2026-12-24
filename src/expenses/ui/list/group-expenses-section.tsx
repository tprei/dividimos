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
import { ListRow } from "@/shared/ui/list-row";
import { haptics } from "@/shared/device/haptics";
import { groupBy } from "@/shared/kernel/group-by";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { loadMoreExpenses } from "@/expenses/application/load-expenses";
import { useAppStore } from "@/store/app-store";
import { selectExpenseList } from "@/expenses/application/expense-rows";
import { DiscardDraftDialog } from "@/expenses/ui/wizard/discard-draft-dialog";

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

  const today = new Date().toLocaleDateString("en-CA");
  const yesterdayDate = new Date();
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterday = yesterdayDate.toLocaleDateString("en-CA");
  const days = groupBy(
    [...expenses].sort((a, b) => b.occurredOn.localeCompare(a.occurredOn)),
    (expense) => expense.occurredOn.slice(0, 10),
  );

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
          [...days].map(([day, entries]) => (
            <section key={day} aria-label={day} className="space-y-2 pt-3">
              <h3 className="px-1 text-sm font-semibold text-muted-foreground">
                {day === today ? "Hoje" : day === yesterday ? "Ontem" : new Date(`${day}T12:00:00`).toLocaleDateString("pt-BR", { day: "numeric", month: "short" })}
              </h3>
              <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
                {entries.map((expense) => (
                  <ListRow
                    key={expense.id}
                    href={`/app/bill/${expense.id}`}
                    title={expense.title}
                    subtitle={expense.status === "deleted" ? "Conta excluída" : expense.myPaidCents > 0 ? "Você pagou" : undefined}
                    className={expense.status === "deleted" ? "text-muted-foreground" : undefined}
                    trailing={
                      <span className="flex flex-col items-end gap-1">
                        <Money cents={expense.totalCents} className="text-base" />
                        {expense.myShareCents > 0 && expense.status !== "deleted" && (
                          <span className="text-xs text-muted-foreground">sua parte <Money cents={expense.myShareCents} className="text-xs" /></span>
                        )}
                      </span>
                    }
                  />
                ))}
              </div>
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
