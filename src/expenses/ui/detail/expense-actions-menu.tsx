"use client";

import { Receipt, Share2, Trash2, UserPlus } from "lucide-react";
import type { RefObject } from "react";
import toast from "react-hot-toast";
import type { ExpenseDetail, RoomExpenseMetadata } from "@/ledger/domain/expense-record";
import { copyText } from "@/shared/device/clipboard";
import { haptics } from "@/shared/device/haptics";
import { shareLink } from "@/shared/device/share";
import { Button } from "@/shared/ui/button";
import { Popover, PopoverContent, PopoverTitle } from "@/shared/ui/popover";
import { useOpenExpenseRoom } from "./use-open-expense-room";

export function ExpenseActionsMenu({
  detail,
  open,
  onOpenChange,
  menuAnchor,
  isDeleted,
  canManage,
  assignmentRoom,
  onInvite,
  onDelete,
}: {
  detail: ExpenseDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  menuAnchor: RefObject<HTMLButtonElement | null>;
  isDeleted: boolean;
  canManage: boolean;
  assignmentRoom: RoomExpenseMetadata | undefined;
  onInvite: (participantIndex: number) => void;
  onDelete: () => void;
}) {
  const { opening, openRoom } = useOpenExpenseRoom({ groupId: detail.group.id, menuOpen: open });
  const unclaimedGuest = detail.participants.find((p) => p.guest?.claimedBy === null);

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverContent anchor={menuAnchor.current} align="end">
        <PopoverTitle>Opções da conta</PopoverTitle>
        <Button
          variant="ghost"
          className="w-full justify-start"
          onClick={() => {
            onOpenChange(false);
            void shareLink({
              title: detail.current.title,
              text: `Olha a conta "${detail.current.title}" no Dividimos:`,
              url: window.location.href,
            })
              .then(async (outcome) => {
                if (outcome === "unsupported") {
                  if (await copyText(window.location.href)) {
                    haptics.success();
                    toast.success("Link copiado");
                  } else toast.error("Não deu pra copiar o link.");
                }
              })
              .catch(() => toast.error("Não deu pra compartilhar a conta."));
          }}
        >
          <Share2 className="size-4" />
          Compartilhar conta
        </Button>
        {!isDeleted && unclaimedGuest && (
          <Button
            variant="ghost"
            className="w-full justify-start"
            onClick={() => {
              onOpenChange(false);
              onInvite(unclaimedGuest.participantIndex);
            }}
          >
            <UserPlus className="size-4" />
            Convidar participante
          </Button>
        )}
        {canManage && !isDeleted && (
          <Button
            variant="ghost"
            className="w-full justify-start text-destructive-text"
            onClick={() => {
              onOpenChange(false);
              onDelete();
            }}
          >
            <Trash2 className="size-4" />
            Excluir conta
          </Button>
        )}
        {assignmentRoom && (
          <Button
            variant="ghost"
            className="w-full justify-start"
            pending={opening}
            pendingLabel="Abrindo…"
            onClick={() => openRoom(assignmentRoom)}
          >
            <Receipt className="size-4" />
            Ver sala
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
