"use client";

import { loadExpense } from "@/expenses/application/load-expenses";
import { selectMoneyRead, type MoneyRead } from "@/groups/application/money-read";
import type { GroupSnapshot } from "@/groups/domain/group";
import { acceptedMembers } from "@/groups/domain/membership";
import { useRefreshGroups } from "@/groups/ui/use-refresh-groups";
import { isRefundBill } from "@/ledger/domain/refund-bill";
import { displayNames } from "@/people/domain/display-name";
import { useMe } from "@/people/ui/use-me";
import { billLeftCents, billPaymentState, billSide, type OwnBill } from "@/settlements/domain/bill-payment";
import { BillPaymentBlock, type BillPaymentBlockProps } from "@/settlements/ui/pay/bill-payment-block";
import { useDebtPayment } from "@/settlements/ui/pay/use-debt-payment";
import { useAppStore } from "@/store/app-store";
import { expenseReadKey } from "@/store/read-keys";

interface OwnBillPaymentProps {
  bill: OwnBill;
  groupId: string;
  snapshot: GroupSnapshot | undefined;
  read: MoneyRead;
  /** The detail the bill was read from is not the version the balances come from. */
  outdated: boolean;
}

function shownState(
  { bill, snapshot, read, outdated }: OwnBillPaymentProps,
  detailFailed: boolean,
): BillPaymentBlockProps["state"] {
  if (read !== "ready") return { kind: read };
  if (outdated) return { kind: detailFailed ? "error" : "loading" };
  return snapshot ? billPaymentState(snapshot, bill) : { kind: "loading" };
}

function OwnBillPayment(props: OwnBillPaymentProps) {
  const {
    bill: { meId, expenseId },
    groupId,
    snapshot,
    read,
    outdated,
  } = props;
  const { refreshing, refresh } = useRefreshGroups();
  const detailFailed = useAppStore((state) => state.reads[expenseReadKey(expenseId)]?.status === "error");
  const state = shownState(props, detailFailed);
  const payment = useDebtPayment({
    meId,
    debts: state.kind === "open" ? state.debts : [],
    ready: read === "ready" && !outdated,
    by: "person",
    title: "Cobrar de quem?",
    bill: { expenseId, leftCents: (userId) => (snapshot ? billLeftCents(snapshot, props.bill, userId) : 0) },
    billOutdated: outdated,
  });
  const retry = () => {
    if (read === "ready" && outdated) void loadExpense(expenseId).catch(() => undefined);
    else refresh([groupId]);
  };
  const names = displayNames(
    acceptedMembers(snapshot?.members).map(({ user }) => ({ id: user.id, name: user.name, handle: user.handle })),
    { style: "short", viewerId: meId },
  );
  return (
    <div>
      <BillPaymentBlock
        state={state}
        nameOf={(userId) => names.get(userId) ?? "outra pessoa"}
        groupHref={`/app/groups/${groupId}`}
        retrying={refreshing}
        onRetry={retry}
        onStart={payment.start}
      />
      {payment.surfaces}
    </div>
  );
}

/** `completedVersionNo`: a version the bill is known to have reached, which both reads must reach too. */
export function BillPayment({ expenseId, completedVersionNo }: { expenseId: string; completedVersionNo?: number }) {
  const me = useMe();
  const detail = useAppStore((state) => state.expenseDetails[expenseId]);
  const groupId = detail?.group.id;
  const snapshot = useAppStore((state) => (groupId === undefined ? undefined : state.groups[groupId]));
  const read = useAppStore((state) => (groupId === undefined ? "loading" : selectMoneyRead(state, groupId)));
  // A record of money given back is not a debt of its own: whoever got it pays nothing back for it.
  if (!me || !detail || detail.expense.status === "deleted" || isRefundBill(expenseId)) return null;
  const versions = read === "ready" ? snapshot?.expenseVersions : undefined;
  const outdated =
    (versions !== undefined && versions[expenseId] !== detail.expense.currentVersionNo) ||
    (completedVersionNo !== undefined && detail.expense.currentVersionNo < completedVersionNo);
  // Members older than the bill cannot say who on it left the group.
  const side = billSide(detail.participants, me.id, outdated ? undefined : snapshot?.members);
  if (!side) return null;
  return (
    <OwnBillPayment
      bill={{ meId: me.id, expenseId, billedAt: detail.expense.createdAt, side }}
      groupId={detail.group.id}
      snapshot={snapshot}
      read={read}
      outdated={outdated}
    />
  );
}
