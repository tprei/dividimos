"use client";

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
import { groupNetCents } from "@/groups/domain/position";
import type { GroupSnapshot } from "@/groups/domain/group";

interface GroupMembersOverlaysProps {
  snapshot: GroupSnapshot;
  meId: string;
  actions: GroupMemberActions;
  onShowBalances: () => void;
}

export function GroupMembersOverlays({ snapshot, meId, actions, onShowBalances }: GroupMembersOverlaysProps) {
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
  const removedHasBalance = confirmRemove !== null && groupNetCents(snapshot, confirmRemove.userId) !== 0;
  const leaverHasBalance = groupNetCents(snapshot, meId) !== 0;

  return (
    <>
      <Popover open={confirmRemove !== null} dismissable={!removing} onOpenChange={(open) => { if (!open) setConfirmRemove(null); }}>
        <PopoverContent anchor={confirmRemove?.anchor} align="end">
          <PopoverTitle className="wrap-anywhere">
            {confirmRemove?.pending ? `Cancelar o convite de ${confirmRemove.name}?` : `Remover ${confirmRemove?.name} do grupo?`}
          </PopoverTitle>
          {removedHasBalance ? (
            <>
              <PopoverDescription>Ainda tem saldo aberto nesse grupo. Acertem as contas antes.</PopoverDescription>
              <Button
                onClick={() => {
                  setConfirmRemove(null);
                  onShowBalances();
                }}
              >
                Ver saldos
              </Button>
            </>
          ) : (
            <>
              {!confirmRemove?.pending && <PopoverDescription>Essa pessoa perde o acesso ao grupo.</PopoverDescription>}
              <Button variant="destructive" onClick={handleRemoveMember} pending={removing} pendingLabel="Removendo…">
                {confirmRemove?.pending ? "Cancelar convite" : "Remover"}
              </Button>
            </>
          )}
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
            {leaverHasBalance ? (
              <Button
                onClick={() => {
                  setConfirmLeave(false);
                  onShowBalances();
                }}
              >
                Ver saldos
              </Button>
            ) : (
              <Button
                variant="destructive"
                onClick={handleLeaveGroup}
                pending={leaving}
                pendingLabel="Saindo…"
              >
                Sair
              </Button>
            )}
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
    </>
  );
}
