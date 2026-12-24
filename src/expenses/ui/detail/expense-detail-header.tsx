"use client";

import { MoreHorizontal, Pencil } from "lucide-react";
import { useRouter } from "next/navigation";
import type { RefObject } from "react";
import type { PayerAttribution } from "@/expenses/domain/expense-attribution";
import type { ExpenseDetail } from "@/ledger/domain/expense-record";
import type { Me } from "@/people/domain/person";
import { displayNames } from "@/people/domain/display-name";
import { formatOccurredOn } from "@/shared/kernel/dates";
import { Button } from "@/shared/ui/button";
import { ScreenHeader } from "@/shared/ui/screen-header";
import type { ExpensePeople } from "./use-expense-people";

export function ExpenseDetailHeader({
  expenseId,
  detail,
  payers,
  people,
  me,
  isDeleted,
  canManage,
  menuAnchor,
  onOpenMenu,
}: {
  expenseId: string;
  detail: ExpenseDetail;
  payers: PayerAttribution[];
  people: ExpensePeople;
  me: Me | null;
  isDeleted: boolean;
  canManage: boolean;
  menuAnchor: RefObject<HTMLButtonElement | null>;
  onOpenMenu: () => void;
}) {
  const router = useRouter();
  const { current } = detail;
  const names = displayNames(detail.participants.map((p) => ({
    id: people.participantId(p.participantIndex), name: people.participantName(p.participantIndex),
    handle: p.user?.handle, isGuest: p.kind === "guest",
  })), { style: "full", viewerId: me?.id, selfLabel: "você" });
  const payerNames = payers.map((payer) => names.get(people.participantId(payer.participantIndex))).join(", ");

  return (
    <ScreenHeader
      back
      title={current.title}
      subtitle={`${detail.group.name} · ${formatOccurredOn(current.occurredOn)}${isDeleted ? "" : ` · pago por ${payerNames}`}`}
      action={<>
        {canManage && !isDeleted && <Button variant="ghost" size="icon" aria-label="Editar conta" onClick={() => router.push(`/app/bill/new?edit=${expenseId}`)}><Pencil className="size-5" /></Button>}
        <Button ref={menuAnchor} variant="ghost" size="icon" aria-label="Mais opções" onClick={onOpenMenu}><MoreHorizontal className="size-5" /></Button>
      </>}
    />
  );
}
