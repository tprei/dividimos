"use client";

import { MoreHorizontal, Pencil } from "lucide-react";
import { useRouter } from "next/navigation";
import type { RefObject } from "react";
import type { ExpenseDetail } from "@/ledger/domain/expense-record";
import { Button } from "@/shared/ui/button";
import { ScreenHeader } from "@/shared/ui/screen-header";

export function ExpenseDetailHeader({
  expenseId,
  detail,
  isDeleted,
  canManage,
  menuAnchor,
  onOpenMenu,
}: {
  expenseId: string;
  detail: ExpenseDetail;
  isDeleted: boolean;
  canManage: boolean;
  menuAnchor: RefObject<HTMLButtonElement | null>;
  onOpenMenu: () => void;
}) {
  const router = useRouter();
  const { current } = detail;
  return (
    <ScreenHeader
      back
      title={current.title}
      subtitle={detail.group.name}
      action={
        <>
          {canManage && !isDeleted && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Editar conta"
              onClick={() => router.push(`/app/bill/new?edit=${expenseId}`)}
            >
              <Pencil className="size-5" />
            </Button>
          )}
          <Button ref={menuAnchor} variant="ghost" size="icon" aria-label="Mais opções" onClick={onOpenMenu}>
            <MoreHorizontal className="size-5" />
          </Button>
        </>
      }
    />
  );
}
