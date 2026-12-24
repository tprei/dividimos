"use client";

import { GuestClaimShareModal } from "@/groups/ui/guests/guest-claim-share-modal";
import type { GuestShareState } from "@/groups/ui/members/use-guest-share";
import type { GroupMemberActions } from "@/groups/ui/members/use-group-member-actions";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle } from "@/shared/ui/popover";
import { isCurrentSeal } from "@/keys/infrastructure/claim-link-storage";
import { groupNetCents } from "@/groups/domain/position";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import type { GroupSnapshot } from "@/groups/domain/group";

interface GroupMembersOverlaysProps {
  snapshot: GroupSnapshot;
  meId: string;
  actions: GroupMemberActions;
  guest: GuestShareState;
}

export function GroupMembersOverlays({ snapshot, meId, actions, guest }: GroupMembersOverlaysProps) {
  const {
    confirmRemove,
    setConfirmRemove,
    confirmLeave,
    setConfirmLeave,
    confirmDelete,
    setConfirmDelete,
    removing,
    leaving,
    deleting,
    handleRemoveMember,
    handleLeaveGroup,
    handleDeleteGroup,
  } = actions;
  const { shareGuest, setShareGuest, shareGeneration, issuingGuestId, handleShareGuest } = guest;
  const meIdNow = useAppStore((s) => s.me?.id ?? null);
  const epochs = useKeyStore((s) => s.groupEpochs);
  const removedHasBalance = confirmRemove !== null && groupNetCents(snapshot, confirmRemove.userId) !== 0;
  const leaverHasBalance = groupNetCents(snapshot, meId) !== 0;

  return (
    <>
      <Popover open={confirmRemove !== null} dismissable={!removing} onOpenChange={(open) => { if (!open) setConfirmRemove(null); }}>
        <PopoverContent anchor={confirmRemove?.anchor} align="end">
          <PopoverTitle>{confirmRemove?.pending ? "Cancelar convite?" : "Remover membro?"}</PopoverTitle>
          <PopoverDescription>
            {removedHasBalance
              ? `${confirmRemove?.name} ainda tem saldo nesse grupo. Acertem as contas antes.`
              : confirmRemove?.pending ? `Cancelar o convite de ${confirmRemove.name}?` : `${confirmRemove?.name} perderá o acesso ao grupo.`}
          </PopoverDescription>
          <Button variant="destructive" onClick={handleRemoveMember} pending={removing} pendingLabel="Removendo…">
            {confirmRemove?.pending ? "Cancelar convite" : "Remover"}
          </Button>
        </PopoverContent>
      </Popover>

      <Dialog
        open={confirmLeave}
        onOpenChange={(open) => {
          if (!open) setConfirmLeave(false);
        }}
      >
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Sair do grupo</DialogTitle>
            <DialogDescription>
              {leaverHasBalance
                ? "Você ainda tem saldo nesse grupo. Acertem as contas antes de sair."
                : <>Tem certeza que deseja sair de <strong>{snapshot.group.name}</strong>? Você precisará de um novo convite para voltar.</>}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setConfirmLeave(false)}
              disabled={leaving}
            >
              Cancelar
            </Button>
            <Button
              variant="destructive"
              onClick={handleLeaveGroup}
              pending={leaving}
              pendingLabel="Saindo…"
            >
              Sair
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={confirmDelete}
        onOpenChange={(open) => {
          if (!open) setConfirmDelete(false);
        }}
      >
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Excluir grupo</DialogTitle>
            <DialogDescription>
              Tem certeza que deseja excluir <strong>{snapshot.group.name}</strong>? Todos os membros perderão o acesso e as contas ficarão indisponíveis.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setConfirmDelete(false)}
              disabled={deleting}
            >
              Cancelar
            </Button>
            <Button
              variant="destructive"
              onClick={handleDeleteGroup}
              pending={deleting}
              pendingLabel="Excluindo…"
            >
              Excluir
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <GuestClaimShareModal
        key={shareGeneration}
        open={shareGuest !== null}
        onClose={() => setShareGuest(null)}
        guestName={shareGuest?.guestName ?? ""}
        credential={
          shareGuest !== null && shareGuest.ownerId === meIdNow && isCurrentSeal(shareGuest.sealedAt, epochs)
            ? shareGuest.credential
            : null
        }
        expenseTitle={shareGuest?.expenseTitle ?? ""}
        footer={
          shareGuest !== null ? (
            <Button
              variant="outline"
              className="w-full gap-2"
              pending={issuingGuestId === shareGuest.guestId}
              pendingLabel="Gerando…"
              onClick={() =>
                handleShareGuest({
                  id: shareGuest.guestId,
                  displayName: shareGuest.guestName,
                  expenseId:
                    snapshot.guests.find((g) => g.id === shareGuest.guestId)?.expenseId ?? "",
                })
              }
            >
              Gerar novo link
            </Button>
          ) : null
        }
      />
    </>
  );
}
