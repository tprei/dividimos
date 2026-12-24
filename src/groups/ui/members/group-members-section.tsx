"use client";

import { Archive, ArchiveRestore, ChevronRight, Clock, Crown, LogOut, QrCode, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import toast from "react-hot-toast";
import { UserAvatar } from "@/people/ui/user-avatar";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { PersonLabel } from "@/people/ui/person-label";
import { Chip } from "@/shared/ui/chip";
import { displayNames } from "@/people/domain/display-name";
import { cn } from "@/shared/ui/cn";
import { GuestClaimShareModal } from "@/groups/ui/guests/guest-claim-share-modal";
import type { ClaimCredential } from "@/groups/domain/claim-link";
import { Button } from "@/shared/ui/button";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle } from "@/shared/ui/popover";
import { haptics } from "@/shared/device/haptics";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { canDeleteGroup, groupArchiveAction } from "@/groups/domain/group-policy";
import { groupNetCents } from "@/groups/domain/position";
import { archiveGroup, unarchiveGroup } from "@/groups/application/archive-group";
import { deleteGroup } from "@/groups/application/delete-group";
import { removeMember } from "@/groups/application/remove-member";
import { leaveGroup } from "@/groups/application/leave-group";
import { createGuestClaimToken } from "@/groups/application/claim-guest";
import { isCurrentSeal, type ClaimLinkSeal } from "@/keys/infrastructure/claim-link-storage";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import type { GroupSnapshot } from "@/groups/domain/group";
import { currentSession } from "@/shared/backend/session";
import { isAcceptedMember } from "@/groups/domain/membership";



interface GroupMembersSectionProps {
  snapshot: GroupSnapshot;
  meId: string;
  onDepart: () => void;
  settingsOnly?: boolean;
}

export function GroupMembersSection({ snapshot, meId, onDepart, settingsOnly = false }: GroupMembersSectionProps) {
  const router = useRouter();
  const meIdNow = useAppStore((s) => s.me?.id ?? null);
  const epochs = useKeyStore((s) => s.groupEpochs);
  const [confirmRemove, setConfirmRemove] = useState<{
    userId: string;
    name: string;
    anchor: HTMLButtonElement;
    pending: boolean;
  } | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [archiving, setArchiving] = useState<"archive" | "unarchive" | null>(null);
  const [shareGuest, setShareGuest] = useState<{
    guestId: string;
    guestName: string;
    credential: ClaimCredential;
    sealedAt: ClaimLinkSeal;
    ownerId: string;
    expenseTitle: string;
  } | null>(null);
  const [shareGeneration, setShareGeneration] = useState(0);
  const [issuingGuestId, setIssuingGuestId] = useState<string | null>(null);

  const creatorId = snapshot.group.creatorId;
  const isCreator = meId === creatorId;
  const archiveAction = groupArchiveAction(snapshot, meId);
  const leaverHasBalance = groupNetCents(snapshot, meId) !== 0;
  const removedHasBalance = confirmRemove !== null && groupNetCents(snapshot, confirmRemove.userId) !== 0;
  const viewerAccepted = isAcceptedMember(snapshot.members, meId);
  const labels = displayNames([
    ...snapshot.members.map((member) => member.user),
    ...snapshot.guests.map((guest) => ({ id: guest.id, name: guest.displayName, isGuest: true })),
  ], { style: "full" });

  const handleRemoveMember = async () => {
    if (!confirmRemove) return;
    setRemoving(true);
    try {
      await removeMember(snapshot.group.id, confirmRemove.userId);
      haptics.success();
      toast.success(confirmRemove.pending ? "Convite cancelado" : "Membro removido");
      setConfirmRemove(null);
    } catch (e) {
      haptics.error();
      toast.error(requestErrorMessage(e));
    } finally {
      setRemoving(false);
    }
  };

  const handleLeaveGroup = async () => {
    setLeaving(true);
    try {
      await leaveGroup(snapshot.group.id);
      haptics.success();
      toast.success("Você saiu do grupo.");
      onDepart();
      router.replace("/app/groups");
    } catch (e) {
      setLeaving(false);
      haptics.error();
      toast.error(requestErrorMessage(e));
      setConfirmLeave(false);
    }
  };

  const handleShareGuest = async (guest: {
    id: string;
    displayName: string;
    expenseId: string;
  }) => {
    const owner = useAppStore.getState().me?.id ?? null;
    const session = currentSession();
    if (owner === null) return;
    setIssuingGuestId(guest.id);
    haptics.tap();
    try {
      const issued = await createGuestClaimToken({ guestId: guest.id, groupId: snapshot.group.id });
      if (useAppStore.getState().me?.id !== owner || !session.isCurrent()) return;
      const expense = snapshot.recentExpenses.find((e) => e.id === guest.expenseId);
      setShareGuest({
        guestId: guest.id,
        guestName: guest.displayName,
        credential: { token: issued.token, linkKey: issued.linkKey },
        sealedAt: issued.sealedAt,
        ownerId: owner,
        expenseTitle: expense?.title ?? snapshot.group.name,
      });
      setShareGeneration((g) => g + 1);
    } catch (error) {
      if (useAppStore.getState().me?.id === owner && session.isCurrent()) {
        haptics.error();
        toast.error(requestErrorMessage(error));
      }
    } finally {
      setIssuingGuestId(null);
    }
  };

  const handleDeleteGroup = async () => {
    setDeleting(true);
    try {
      await deleteGroup(snapshot.group.id);
      haptics.success();
      toast.success("Grupo excluído.");
      onDepart();
      router.replace("/app/groups");
    } catch (e) {
      setDeleting(false);
      haptics.error();
      toast.error(requestErrorMessage(e));
      setConfirmDelete(false);
    }
  };

  const handleArchive = async () => {
    if (archiveAction !== "archive" && archiveAction !== "unarchive") return;
    const action = archiveAction;
    setArchiving(action);
    haptics.tap();
    try {
      if (action === "archive") {
        await archiveGroup(snapshot.group.id);
        toast.success("Grupo arquivado");
        router.replace("/app/groups");
      } else {
        await unarchiveGroup(snapshot.group.id);
        toast.success("Grupo desarquivado");
        setArchiving(null);
      }
    } catch (error) {
      setArchiving(null);
      haptics.error();
      toast.error(requestErrorMessage(error));
    }
  };

  return (
    <section>
      <div className="space-y-2">
        {!settingsOnly && snapshot.members.map((member) => {
          const identity = (
            <>
              <UserAvatar
                id={member.userId}
                name={member.user.name}
                avatarUrl={member.user.avatarUrl}
                size="sm"
                isBot={member.user.isBot}
              />
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-2">
                  <PersonLabel name={member.user.name} overrideName={labels.get(member.userId)} nameClassName="text-base" />
                  {member.userId === creatorId && (
                    <Chip tone="primary" icon={<Crown />}>Criador</Chip>
                  )}
                  {member.userId === meId && (
                    <Chip tone="primary">Você</Chip>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <p title={`@${member.user.handle}`} className="truncate text-xs text-muted-foreground">
                    @{member.user.handle}
                  </p>
                  {member.status === "invited" && (
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      <Clock className="h-3 w-3" />
                      Pendente
                    </span>
                  )}
                </div>
              </div>
            </>
          );
          const canRemove = isCreator && member.userId !== meId;
          return (
            <div
              key={member.userId}
              className="flex items-center overflow-hidden rounded-2xl border border-border bg-card"
            >
              {member.userId === meId ? (
                <div className="flex min-w-0 flex-1 items-center gap-3 p-3">{identity}</div>
              ) : (
                <Link
                  href={`/app/people/${member.userId}`}
                  className={cn(
                    "flex min-h-14 min-w-0 flex-1 items-center gap-3 p-3 outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring active:bg-muted/60",
                    canRemove && "pr-1",
                  )}
                >
                  {identity}
                  {!canRemove && <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
                </Link>
              )}
              {canRemove && (
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={(event) => {
                    haptics.tap();
                    setConfirmRemove({ userId: member.userId, name: member.user.name, anchor: event.currentTarget, pending: member.status === "invited" });
                  }}
                  aria-label={member.status === "invited" ? `Cancelar convite de ${member.user.name}` : `Remover ${member.user.name}`}
                  className="mr-3 ml-2 shrink-0 text-muted-foreground hover:text-destructive-text"
                >
                  <Trash2 className="size-4" />
                </Button>
              )}
            </div>
          );
        })}


        {!settingsOnly && snapshot.guests.length > 0 && (
          <div className="pt-2">
            <div className="space-y-2">
              {snapshot.guests.map((guest) => (
                <div
                  key={guest.id}
                  className="rounded-xl border border-dashed bg-card p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-3">
                      <GuestAvatar id={guest.id} name={guest.displayName} size="sm" />
                      <PersonLabel name={guest.displayName} overrideName={labels.get(guest.id)} nameClassName="text-sm" />
                    </div>
                    <Chip tone="guest">Convidado</Chip>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-2 w-full gap-1.5 text-xs"
                    pending={issuingGuestId === guest.id}
                    pendingLabel="Compartilhando…"
                    onClick={() => handleShareGuest(guest)}
                    aria-label={`Compartilhar convite de ${guest.displayName}`}
                  >
                    <QrCode className="h-3.5 w-3.5" />
                    Compartilhar convite
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}

        {settingsOnly && archiveAction !== null && (
          <div className="space-y-2">
            <Button
              variant="outline"
              className="w-full gap-2"
              disabled={archiveAction === "blocked_by_balance"}
              pending={archiving !== null}
              pendingLabel={archiving === "unarchive" ? "Desarquivando…" : "Arquivando…"}
              aria-describedby={archiveAction === "blocked_by_balance" ? "archive-balance-reason" : undefined}
              onClick={() => void handleArchive()}
            >
              {archiveAction === "unarchive" ? <ArchiveRestore className="size-4" /> : <Archive className="size-4" />}
              {archiveAction === "unarchive" ? "Desarquivar grupo" : "Arquivar grupo"}
            </Button>
            {archiveAction === "blocked_by_balance" && (
              <p id="archive-balance-reason" className="text-center text-sm text-muted-foreground">
                Acerte as contas antes de arquivar.
              </p>
            )}
          </div>
        )}
        {settingsOnly && (canDeleteGroup(snapshot, meId) ? (
          <Button
            variant="outline"
            onClick={() => setConfirmDelete(true)}
            className="w-full gap-2 border-destructive/30 text-destructive-text hover:bg-destructive/10"
          >
            <Trash2 className="h-4 w-4" />
            Excluir grupo
          </Button>
        ) : (
          !isCreator && viewerAccepted && (
            <Button
              variant="outline"
              onClick={() => setConfirmLeave(true)}
              className="w-full gap-2 border-destructive/30 text-destructive-text hover:bg-destructive/10"
            >
              <LogOut className="h-4 w-4" />
              Sair do grupo
            </Button>
          )
        ))}
      </div>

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
    </section>
  );
}
