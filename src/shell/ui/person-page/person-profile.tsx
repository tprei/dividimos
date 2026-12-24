"use client";

import { UserX } from "lucide-react";
import { useEffect, useMemo, type JSX } from "react";
import {
  PersonProfileView,
  type SharedSpendingView,
} from "@/shell/ui/person-page/person-profile-view";
import { Button } from "@/shared/ui/button";
import { personDebtRows, selectDebtRows } from "@/groups/domain/debts";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { loadSharedSpending } from "@/groups/application/load-shared-spending";
import { selectKnownUser, sharedGroupsWith } from "@/groups/application/known-people";
import { personMoneyGroupIds, selectPersonMoneyRead, selectMoneyRead } from "@/groups/application/money-read";
import { useAppStore } from "@/store/app-store";
import { sharedSpendingReadKey } from "@/store/read-keys";
import { IDLE_READ } from "@/shared/kernel/read-state";
import { Skeleton } from "@/shared/ui/skeleton";
import { useRefreshGroups } from "@/groups/ui/use-refresh-groups";
import { findDmGroup } from "@/groups/application/direct-group";

export interface PersonProfileProps {
  userId: string;
  onBack: () => void;
  onMessage: () => void;
  messagePending?: boolean;
  heroLayoutId?: string;
}

export function PersonProfile({
  userId,
  onBack,
  onMessage,
  messagePending = false,
  heroLayoutId,
}: PersonProfileProps): JSX.Element | null {
  const me = useAppStore((s) => s.me);
  const person = useAppStore((s) => selectKnownUser(s, userId));
  const blocked = useAppStore((s) => s.blockedUsers.some((user) => user.id === userId));
  const debtRows = useAppStore(selectDebtRows);
  const balanceRead = useAppStore((s) => selectPersonMoneyRead(s, userId));
  const groups = useAppStore((s) => s.groups);
  const groupOrder = useAppStore((s) => s.groupOrder);
  const spending = useAppStore((s) => s.sharedSpending[userId]);
  const read = useAppStore((s) => s.reads[sharedSpendingReadKey(userId)] ?? IDLE_READ);
  const bootstrapPending = useAppStore(
    (s) => s.bootstrapStatus === "idle" || s.bootstrapStatus === "loading",
  );

  const { refreshing, refresh } = useRefreshGroups();

  const conversation = useAppStore((s) => (s.me === null ? null : findDmGroup(s, s.me.id, userId)));

  const known = person !== null;
  useEffect(() => {
    if (!known) return;
    void loadSharedSpending(userId).catch(() => {});
  }, [known, userId]);

  const meId = me?.id ?? null;
  const sharedGroups = useMemo(
    () => (meId === null ? [] : sharedGroupsWith(groups, groupOrder, meId, userId)),
    [meId, groups, groupOrder, userId],
  );
  const balance = useMemo(() => personDebtRows(debtRows, userId), [debtRows, userId]);

  if (me === null) return null;

  if (person === null) {
    if (bootstrapPending) {
      return (
        <div
          role="status"
          aria-label="Carregando"
          className="mx-auto flex max-w-lg flex-col items-center gap-4 px-4 py-20 md:max-w-2xl"
        >
          <Skeleton variant="shimmer" className="size-20 rounded-full" />
          <Skeleton variant="shimmer" className="h-6 w-40" />
          <Skeleton variant="shimmer" className="h-24 w-full rounded-2xl" />
        </div>
      );
    }
    return (
      <div className="mx-auto flex max-w-lg flex-col items-center gap-4 px-4 py-20 text-center md:max-w-2xl">
        <span
          aria-hidden="true"
          className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground"
        >
          <UserX className="size-6" />
        </span>
        <p className="text-base font-semibold">Não encontramos esse perfil.</p>
        <Button size="lg" onClick={onBack}>
          Voltar
        </Button>
      </div>
    );
  }

  const retryBalance = () => {
    const state = useAppStore.getState();
    refresh(personMoneyGroupIds(state, userId).filter((groupId) => selectMoneyRead(state, groupId) === "error"));
  };

  let spendingView: SharedSpendingView;
  if (spending !== undefined) {
    spendingView = { status: "ready", spending };
  } else if (read.status === "error") {
    spendingView = { status: "error", message: requestErrorMessage(new RequestError(read.code)) };
  } else {
    spendingView = { status: "loading" };
  }

  return (
    <PersonProfileView
      person={person}
      meId={me.id}
      blocked={blocked}
      balance={balance}
      balanceRead={balanceRead}
      balanceRetrying={refreshing}
      onRetryBalance={retryBalance}
      sharedGroups={sharedGroups}
      conversation={conversation}
      spending={spendingView}
      onRetrySpending={() => {
        void loadSharedSpending(userId).catch(() => {});
      }}
      onBack={onBack}
      onMessage={onMessage}
      messagePending={messagePending}
      heroLayoutId={heroLayoutId}
    />
  );
}
