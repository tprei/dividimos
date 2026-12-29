"use client";

import { selectMoneyRead, type MoneyRead } from "@/groups/application/money-read";
import type { GroupSnapshot } from "@/groups/domain/group";
import { acceptedMembers } from "@/groups/domain/membership";
import { useRefreshGroups } from "@/groups/ui/use-refresh-groups";
import { displayNames } from "@/people/domain/display-name";
import { useMe } from "@/people/ui/use-me";
import { billPaymentState, billSide, type BillSide } from "@/settlements/domain/bill-payment";
import { BillPaymentBlock, type BillPaymentBlockProps } from "@/settlements/ui/pay/bill-payment-block";
import { useDebtPayment } from "@/settlements/ui/pay/use-debt-payment";
import { useAppStore } from "@/store/app-store";

interface OwnBillPaymentProps {
  meId: string;
  expenseId: string;
  groupId: string;
  billedAt: string;
  side: BillSide;
  snapshot: GroupSnapshot | undefined;
  read: MoneyRead;
}

function shownState({ meId, billedAt, side, snapshot, read }: OwnBillPaymentProps): BillPaymentBlockProps["state"] {
  if (read !== "ready") return { kind: read };
  return snapshot ? billPaymentState(snapshot, meId, billedAt, side) : { kind: "loading" };
}

function OwnBillPayment(props: OwnBillPaymentProps) {
  const { meId, expenseId, groupId, snapshot, read } = props;
  const { refreshing, refresh } = useRefreshGroups();
  const state = shownState(props);
  const payment = useDebtPayment({
    meId,
    debts: state.kind === "open" ? state.debts : [],
    ready: read === "ready",
    by: "person",
    title: "Cobrar de quem?",
    billId: expenseId,
  });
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
        onRetry={() => refresh([groupId])}
        onStart={payment.start}
      />
      {payment.surfaces}
    </div>
  );
}

export function BillPayment({ expenseId }: { expenseId: string }) {
  const me = useMe();
  const detail = useAppStore((state) => state.expenseDetails[expenseId]);
  const groupId = detail?.group.id;
  const snapshot = useAppStore((state) => (groupId === undefined ? undefined : state.groups[groupId]));
  const read = useAppStore((state) => (groupId === undefined ? "loading" : selectMoneyRead(state, groupId)));
  if (!me || !detail || detail.expense.status === "deleted") return null;
  const side = billSide(detail.participants, me.id, snapshot?.members);
  if (!side) return null;
  return (
    <OwnBillPayment
      meId={me.id}
      expenseId={expenseId}
      groupId={detail.group.id}
      billedAt={detail.expense.createdAt}
      side={side}
      snapshot={snapshot}
      read={read}
    />
  );
}
