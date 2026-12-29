"use client";

import { selectMoneyRead, type MoneyRead } from "@/groups/application/money-read";
import type { GroupSnapshot } from "@/groups/domain/group";
import { acceptedMembers } from "@/groups/domain/membership";
import { useRefreshGroups } from "@/groups/ui/use-refresh-groups";
import { displayNames } from "@/people/domain/display-name";
import { useMe } from "@/people/ui/use-me";
import { billLeftCents, billPaymentState, billSide, type OwnBill } from "@/settlements/domain/bill-payment";
import { BillPaymentBlock, type BillPaymentBlockProps } from "@/settlements/ui/pay/bill-payment-block";
import { useDebtPayment } from "@/settlements/ui/pay/use-debt-payment";
import { useAppStore } from "@/store/app-store";

interface OwnBillPaymentProps {
  bill: OwnBill;
  groupId: string;
  snapshot: GroupSnapshot | undefined;
  read: MoneyRead;
}

function shownState({ bill, snapshot, read }: OwnBillPaymentProps): BillPaymentBlockProps["state"] {
  if (read !== "ready") return { kind: read };
  return snapshot ? billPaymentState(snapshot, bill) : { kind: "loading" };
}

function OwnBillPayment(props: OwnBillPaymentProps) {
  const { bill: { meId, expenseId }, groupId, snapshot, read } = props;
  const { refreshing, refresh } = useRefreshGroups();
  const state = shownState(props);
  const payment = useDebtPayment({
    meId,
    debts: state.kind === "open" ? state.debts : [],
    ready: read === "ready",
    by: "person",
    title: "Cobrar de quem?",
    bill: { expenseId, leftCents: (userId) => (snapshot ? billLeftCents(snapshot, props.bill, userId) : 0) },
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
      bill={{ meId: me.id, expenseId, billedAt: detail.expense.createdAt, side }}
      groupId={detail.group.id}
      snapshot={snapshot}
      read={read}
    />
  );
}
