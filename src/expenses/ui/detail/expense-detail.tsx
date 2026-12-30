"use client";

import { useRef, useState, type ReactNode } from "react";
import { ExpenseActionsMenu } from "./expense-actions-menu";
import { ExpenseDeleteConfirm } from "./expense-delete-confirm";
import { ExpenseDeletedStatus } from "./expense-deleted-status";
import { ExpenseDetailBody } from "./expense-detail-body";
import { ExpenseDetailHeader } from "./expense-detail-header";
import {
  ExpenseAccessPendingView,
  ExpenseLoadErrorView,
  ExpenseUnavailableView,
} from "./expense-detail-states";
import { ExpenseDetailSkeleton } from "./expense-detail-skeleton";
import { ExpenseSummaryCard } from "./expense-summary-card";
import { GuestInviteDialog } from "./guest-invite-dialog";
import { useExpenseDeletionNotice } from "./use-expense-deletion-notice";
import { useExpenseLoad } from "./use-expense-load";
import { useExpensePeople } from "./use-expense-people";
import { useExpenseWriteActions } from "./use-expense-write-actions";
import { Money } from "@/shared/ui/money";
import { useMe } from "@/people/ui/use-me";
import { attributePayers, ownPart } from "@/expenses/domain/expense-attribution";
import { canManageExpense, canRestoreExpense } from "@/expenses/domain/expense-policy";
import type { Participant } from "@/ledger/domain/expense-record";
import { displayNames } from "@/people/domain/display-name";
import { fullDate, shortDate } from "@/shared/kernel/dates";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { expenseReadKey } from "@/store/read-keys";
import { IDLE_READ } from "@/shared/kernel/read-state";

export function ExpenseDetail({ expenseId, payment }: { expenseId: string; payment?: ReactNode }) {
  const me = useMe();
  const detail = useAppStore((s) => s.expenseDetails[expenseId]);
  const assignmentRoom = useAppStore(
    (s) => s.assignmentRoomsByExpenseId[expenseId],
  );
  const snapshot = useAppStore((s) =>
    detail ? s.groups[detail.group.id] : undefined,
  );
  const writes = useExpenseWriteActions(expenseId);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuAnchor = useRef<HTMLButtonElement>(null);
  const [invited, setInvited] = useState<Participant | null>(null);
  const [roomSection, setRoomSection] = useState({ expenseId, value: "people" });
  const activeRoomSection = roomSection.expenseId === expenseId ? roomSection.value : "people";
  const read = useAppStore((s) => s.reads[expenseReadKey(expenseId)] ?? IDLE_READ);
  const { unavailable, accessPending, retrying, retryFailure, retry } = useExpenseLoad(expenseId);
  const people = useExpensePeople({ expenseId, detail, snapshot });
  useExpenseDeletionNotice({ expenseId, detail, me, read, nameOf: people.nameOf });

  if (unavailable) return <ExpenseUnavailableView />;

  if (accessPending) return <ExpenseAccessPendingView />;

  // A failed read is not a missing expense: never show the skeleton forever or
  // claim the bill is gone.
  const failure = read.status === "error" ? requestErrorMessage(new RequestError(read.code)) : retryFailure;
  if (!detail && failure !== null) {
    return (
      <ExpenseLoadErrorView
        message={failure}
        retrying={retrying}
        onRetry={() => retry(failure)}
      />
    );
  }

  if (!detail) return <ExpenseDetailSkeleton />;

  const { expense, current } = detail;
  const payers = attributePayers(current.payload.payers, current.totalCents);
  const isDeleted = expense.status === "deleted";
  const canManage = canManageExpense(assignmentRoom, me?.id);
  const canRestore = canRestoreExpense(detail, assignmentRoom, me?.id);
  // Once a guest claims their place the bill lists their account, so the invite keeps who it was opened for.
  const inviting = detail.participants.find((p) => p.guest !== null && p.guest.id === invited?.guest?.id) ?? invited;
  const names = displayNames(
    detail.participants.map((p) => ({
      id: people.participantId(p.participantIndex),
      name: people.participantName(p.participantIndex),
      handle: p.user?.handle,
      isGuest: p.kind === "guest",
    })),
    { style: "short", viewerId: me?.id },
  );
  const paidBy = payers.length === 1
    ? names.get(people.participantId(payers[0].participantIndex)) ?? people.participantName(payers[0].participantIndex)
    : `${payers.length} pessoas`;

  return (
    <div className="mx-auto flex min-h-full w-full max-w-lg flex-col md:max-w-2xl">
      <ExpenseDetailHeader
        expenseId={expenseId}
        detail={detail}
        isDeleted={isDeleted}
        canManage={canManage}
        menuAnchor={menuAnchor}
        onOpenMenu={() => setMenuOpen(true)}
      />
      {isDeleted && (
        <ExpenseDeletedStatus
          deletedByName={expense.deletedBy ? people.nameOf(expense.deletedBy) : "Alguém"}
          deletedByMe={expense.deletedBy === me?.id}
          deletedAt={expense.deletedAt}
          canRestore={canRestore}
          restoring={writes.restoring}
          onRestore={writes.handleRestore}
        />
      )}
      {isDeleted ? (
        <div className="px-4 py-4">
          <p className="mb-1 text-sm text-muted-foreground">Total original</p>
          <Money cents={current.totalCents} size="lg" className="text-muted-foreground" />
          <p className="mt-1 text-sm text-muted-foreground">{fullDate(current.occurredOn)}</p>
        </div>
      ) : (
        <div className="px-4 pt-2">
          <ExpenseSummaryCard
            totalCents={current.totalCents}
            date={shortDate(current.occurredOn)}
            paidBy={paidBy}
            mine={ownPart(detail.participants, me?.id)}
            payment={payment}
          />
        </div>
      )}
      <ExpenseActionsMenu
        detail={detail}
        open={menuOpen}
        onOpenChange={setMenuOpen}
        menuAnchor={menuAnchor}
        isDeleted={isDeleted}
        canManage={canManage}
        assignmentRoom={assignmentRoom}
        onInvite={setInvited}
        onDelete={writes.openDeleteConfirm}
      />
      <ExpenseDetailBody
        detail={detail}
        payers={payers}
        isDeleted={isDeleted}
        me={me}
        assignmentRoom={assignmentRoom}
        activeRoomSection={activeRoomSection}
        onRoomSectionChange={(value) => setRoomSection({ expenseId, value })}
        onInvite={setInvited}
        people={people}
      />

      <ExpenseDeleteConfirm
        open={writes.confirmOpen}
        onOpenChange={writes.setConfirmOpen}
        anchor={writes.deleteAnchor}
        working={writes.working}
        onDelete={writes.handleDelete}
      />

      {!isDeleted && inviting?.guest && (
        <GuestInviteDialog
          open
          onOpenChange={(open) => {
            if (!open) setInvited(null);
          }}
          guest={inviting.guest}
          shareCents={inviting.shareCents}
          expenseTitle={current.title}
          expenseId={expenseId}
          billVersionNo={detail.expense.currentVersionNo}
          groupId={detail.group.id}
        />
      )}
    </div>
  );
}
