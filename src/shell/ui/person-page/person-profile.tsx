"use client";

import { UserX } from "lucide-react";
import { useEffect, useMemo, type JSX } from "react";
import { PersonProfileView } from "@/shell/ui/person-page/person-profile-view";
import { personBillRows, personGroupRows } from "@/shell/ui/person-page/person-rows";
import { PersonSkeleton } from "@/shell/ui/person-page/person-skeleton";
import type { SharedSpendingView } from "@/shell/ui/person-page/person-spending-section";
import { useStartExpenseWithPerson } from "@/expenses/ui/wizard/use-start-expense-with-person";
import { Button } from "@/shared/ui/button";
import { personDebtRows, selectDebtRows } from "@/groups/domain/debts";
import { canInviteToGroup } from "@/groups/domain/group-policy";
import { isAcceptedMember } from "@/groups/domain/membership";
import { firstNameOf } from "@/people/domain/display-name";
import type { Person } from "@/people/domain/person";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { selectGroupListSections } from "@/groups/application/group-lists";
import { loadSharedSpending } from "@/groups/application/load-shared-spending";
import { selectKnownUser, sharedGroupsWith } from "@/groups/application/known-people";
import { personMoneyGroupIds, selectPersonMoneyRead, selectMoneyRead } from "@/groups/application/money-read";
import { useAppStore } from "@/store/app-store";
import { sharedSpendingReadKey } from "@/store/read-keys";
import { IDLE_READ } from "@/shared/kernel/read-state";
import { useRefreshGroups } from "@/groups/ui/use-refresh-groups";
import { findDmGroup } from "@/groups/application/direct-group";

export interface PersonProfileProps {
  userId: string;
  profile?: Person;
  onBack: () => void;
  onMessage?: () => void;
  heroLayoutId?: string;
}

export function PersonProfile({
  userId,
  profile,
  onBack,
  onMessage,
  heroLayoutId,
}: PersonProfileProps): JSX.Element | null {
  const me = useAppStore((s) => s.me);
  const knownPerson = useAppStore((s) => selectKnownUser(s, userId));
  const person = knownPerson ?? profile ?? null;
  const debtRows = useAppStore(selectDebtRows);
  const balanceRead = useAppStore((s) => selectPersonMoneyRead(s, userId));
  const groups = useAppStore((s) => s.groups);
  const groupOrder = useAppStore((s) => s.groupOrder);
  const ledgerRead = useAppStore((s) => s.ledgerRead);
  const expenses = useAppStore((s) => s.expenses);
  const myGroups = useAppStore((s) => selectGroupListSections(s).active);
  const spending = useAppStore((s) => s.sharedSpending[userId]);
  const read = useAppStore((s) => s.reads[sharedSpendingReadKey(userId)] ?? IDLE_READ);
  const sharedLedgers = useAppStore((s) =>
    personMoneyGroupIds(s, userId).map((groupId) => {
      const ledger = s.ledgerRead[groupId];
      return ledger?.kind === "ready" || ledger?.kind === "stale" ? `${groupId}:${ledger.lastSeq}` : groupId;
    }).join(),
  );
  const bootstrapPending = useAppStore(
    (s) => s.bootstrapStatus === "idle" || s.bootstrapStatus === "loading",
  );
  const conversation = useAppStore((s) => (s.me === null ? null : findDmGroup(s, s.me.id, userId)));
  const { startBill, openConversation, starting } = useStartExpenseWithPerson();
  const { refreshing, refresh } = useRefreshGroups();

  const known = knownPerson !== null;
  useEffect(() => {
    if (!known) return;
    void loadSharedSpending(userId).catch(() => {});
  }, [known, userId, sharedLedgers]);

  const meId = me?.id ?? null;
  const balance = useMemo(() => personDebtRows(debtRows, userId), [debtRows, userId]);
  const firstName = person === null ? "" : firstNameOf(person.name) || `@${person.handle}`;
  const groupRows = useMemo(
    () => meId === null ? [] : personGroupRows({
      meId,
      firstName,
      sharedGroups: sharedGroupsWith(groups, groupOrder, meId, userId),
      groups,
      debts: balance.rows,
      readOf: (groupId) => selectMoneyRead({ ledgerRead }, groupId),
    }),
    [meId, firstName, groups, groupOrder, userId, balance, ledgerRead],
  );
  const lastBills = useMemo(
    () => spending === undefined ? null : personBillRows({ lastBills: spending.lastBills, expenses, groups }),
    [spending, expenses, groups],
  );
  const invitableGroups = useMemo(
    () => myGroups.filter((group) =>
      canInviteToGroup(group, meId)
      && !isAcceptedMember(group.members, userId)
      && selectMoneyRead({ ledgerRead }, group.group.id) !== "locked"),
    [myGroups, meId, userId, ledgerRead],
  );

  if (me === null) return null;

  if (!known && bootstrapPending) return <PersonSkeleton onBack={onBack} />;
  if (person === null) {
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
      key={`${me.id}:${person.id}`}
      person={person}
      meId={me.id}
      balance={balance}
      balanceRead={balanceRead}
      balanceRetrying={refreshing}
      onRetryBalance={retryBalance}
      nothingShared={!known || (balanceRead === "ready" && balance.rows.length === 0 && spending?.expenseCount === 0)}
      groupRows={groupRows}
      lastBills={spendingView.status === "error" ? [] : lastBills}
      spending={spendingView}
      onRetrySpending={() => {
        void loadSharedSpending(userId).catch(() => {});
      }}
      invitableGroups={invitableGroups}
      conversation={conversation}
      starting={starting}
      onSplit={() => void startBill(userId)}
      onMessage={onMessage ?? (() => void openConversation(userId))}
      onBack={onBack}
      heroLayoutId={heroLayoutId}
    />
  );
}
