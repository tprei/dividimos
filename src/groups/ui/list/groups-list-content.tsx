"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Archive, Bot, ChevronRight, Plus, X } from "lucide-react";
import toast from "react-hot-toast";
import { useMemo, useState, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { BrandMark } from "@/shared/ui/brand-mark";
import { GroupAvatar } from "@/groups/ui/profile/group-avatar";
import { LockedGroupNotice } from "@/keys/ui/locked-group-notice";
import { lockedGroupName } from "@/groups/domain/event-names";
import { IconButton } from "@/shared/ui/icon-button";
import { ListRow } from "@/shared/ui/list-row";
import { SectionCard } from "@/shared/ui/section-card";
import { haptics } from "@/shared/device/haptics";
import { EmptyState } from "@/shared/ui/empty-state";
import { InvitationCard } from "@/groups/ui/list/invitation-card";
import { Money } from "@/shared/ui/money";
import { MoneyReadState } from "@/groups/ui/money-read-state";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { GroupsSkeleton } from "@/groups/ui/list/groups-skeleton";
import { SwipeableArchiveRow } from "@/shared/ui/swipeable-archive-row";
import { UnreadBadge } from "@/shared/ui/unread-badge";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { isBotGroup } from "@/groups/domain/bot-group";
import { formatBRL } from "@/shared/kernel/cents";
import { groupArchiveAction } from "@/groups/domain/group-policy";
import { groupNetCents } from "@/groups/domain/position";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { archiveGroup, unarchiveGroup } from "@/groups/application/archive-group";
import { createGroup } from "@/groups/application/create-group";
import { useInvitationActions } from "@/groups/ui/list/use-invitation-actions";
import { selectGroupListSections, selectPendingInvitations } from "@/groups/application/group-lists";
import { selectMoneyRead } from "@/groups/application/money-read";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import type { GroupSnapshot } from "@/groups/domain/group";
import { acceptedMembers } from "@/groups/domain/membership";

function GroupRow({
  snapshot,
  meId,
  busy,
  showArchiveWarning,
}: {
  snapshot: GroupSnapshot;
  meId: string;
  busy: boolean;
  showArchiveWarning: boolean;
}) {
  const accepted = acceptedMembers(snapshot.members);
  const netCents = groupNetCents(snapshot, meId);
  const balanceLabel =
    netCents < 0 ? "a pagar" : netCents > 0 ? "a receber" : "em dia";
  const botGroup = isBotGroup(snapshot.members, meId);
  const locked = useKeyStore((state) => state.lockedGroupIds.includes(snapshot.group.id));
  const moneyRead = useAppStore((state) => selectMoneyRead(state, snapshot.group.id));
  const name = locked ? lockedGroupName(snapshot, meId) : snapshot.group.name;
  const people = `${accepted.length + snapshot.guests.length} pessoas`;
  let trailing: ReactNode;
  if (busy) {
    trailing = <BrandMark state="working" className="size-4" />;
  } else if (locked) {
    trailing = <LockedGroupNotice variant="row" />;
  } else if (moneyRead !== "ready") {
    trailing = <MoneyReadState status={moneyRead} variant="inline" />;
  } else {
    trailing = (
      <span className="flex flex-col items-end gap-1">
        <Money
          cents={Math.abs(netCents)}
          size="sm"
          tone={netCents < 0 ? "negative" : "auto"}
          label={`${balanceLabel} ${formatBRL(Math.abs(netCents))}`}
        />
        <span className="text-xs text-muted-foreground">{balanceLabel}</span>
      </span>
    );
  }

  return (
    <ListRow
      href={`/app/groups/${snapshot.group.id}`}
      title={name}
      subtitle={
        locked || moneyRead !== "ready"
          ? people
          : showArchiveWarning
            ? "Arquivado com saldo"
            : `${people} · ${snapshot.expenseCount} conta${snapshot.expenseCount !== 1 ? "s" : ""}`
      }
      leading={
        <span aria-hidden="true">
          <GroupAvatar
            name={snapshot.group.name}
            avatar={snapshot.overview?.avatar}
            groupId={snapshot.group.id}
          />
        </span>
      }
      meta={
        botGroup ? (
          <Bot className="size-4 text-gold" aria-label="Grupo de bots" />
        ) : undefined
      }
      trailing={trailing}
    />
  );
}

function GroupListRow({
  snapshot,
  meId,
  archivedView,
  onArchive,
  onUnarchive,
}: {
  snapshot: GroupSnapshot;
  meId: string;
  archivedView: boolean;
  onArchive: () => Promise<void>;
  onUnarchive: () => void;
}) {
  const action = groupArchiveAction(snapshot, meId);
  const [archiving, setArchiving] = useState(false);
  const archive = async () => {
    setArchiving(true);
    try {
      await onArchive();
    } finally {
      setArchiving(false);
    }
  };
  return (
    <SwipeableArchiveRow action={action} onArchive={() => void archive()} onUnarchive={onUnarchive}>
      <GroupRow
        snapshot={snapshot}
        meId={meId}
        busy={archiving}
        showArchiveWarning={!archivedView && action === "unarchive"}
      />
    </SwipeableArchiveRow>
  );
}

export function GroupsListContent() {
  const router = useRouter();
  const archivedView = useSearchParams().get("view") === "archived";
  const sections = useAppStore(selectGroupListSections);
  const { hydrated, meId } = useAppStore(
    useShallow((state) => ({
      hydrated: state.hydrated,
      meId: state.me?.id ?? null,
    }))
  );
  const pendingInvitations = useAppStore(selectPendingInvitations);
  const invitations = useMemo(
    () => pendingInvitations.filter((snapshot) => snapshot.group.kind === "group"),
    [pendingInvitations],
  );
  const { accept, decline, pendingGroupId, declineDialog } = useInvitationActions();
  const [showCreate, setShowCreate] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [creating, setCreating] = useState(false);

  const joined = archivedView ? sections.archived : sections.active;

  const setArchivedView = (show: boolean) => {
    const url = new URL(window.location.href);
    if (show) {
      url.searchParams.set("view", "archived");
      window.history.pushState({ archivedGroups: true }, "", `${url.pathname}${url.search}`);
    } else if (window.history.state?.archivedGroups === true) {
      window.history.back();
    } else {
      url.searchParams.delete("view");
      window.history.replaceState(null, "", `${url.pathname}${url.search}`);
    }
  };

  const changeArchive = async (groupId: string, archived: boolean) => {
    try {
      await (archived ? archiveGroup(groupId) : unarchiveGroup(groupId));
      toast.success(archived ? "Grupo arquivado" : "Grupo desarquivado");
    } catch (error) {
      haptics.error();
      toast.error(requestErrorMessage(error));
    }
  };

  const handleCreateGroup = async (): Promise<void> => {
    const name = newGroupName.trim();
    if (!name || creating) return;
    haptics.tap();
    setCreating(true);
    try {
      const ack = await createGroup(name, []);
      haptics.success();
      useKeyStore.getState().setBackupOfferGroupId(ack.groupId);
      router.push(`/app/groups/${ack.groupId}`);
    } catch (error) {
      setCreating(false);
      haptics.error();
      toast.error(requestErrorMessage(error));
    }
  };

  if (!hydrated) {
    return <GroupsSkeleton />;
  }

  return (
    <>
      {declineDialog}
      <ScreenHeader
        title={archivedView ? "Arquivadas" : "Grupos"}
        subtitle={archivedView ? "Grupos arquivados" : undefined}
        back={archivedView}
        onBack={() => setArchivedView(false)}
        action={!archivedView &&
          <IconButton
            aria-label="Novo grupo"
            aria-expanded={showCreate}
            onClick={() => {
              haptics.tap();
              setShowCreate((current) => !current);
            }}
          >
            <Plus className="size-5" />
          </IconButton>
        }
      />
      <div className="mx-auto max-w-lg space-y-6 px-4 pb-6 md:max-w-2xl">
        {!archivedView && sections.archived.length > 0 && (
          <SectionCard>
            <ListRow
              title="Arquivadas"
              trailingAlign="center"
              onClick={() => setArchivedView(true)}
              leading={
                <span className="relative flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                  <Archive className="size-5" aria-hidden="true" />
                  <UnreadBadge count={sections.archivedUnreadCount} />
                </span>
              }
              trailing={
                <span className="flex items-center gap-2 text-sm tabular-nums text-muted-foreground">
                  {sections.archived.length}
                  <ChevronRight className="size-4" aria-hidden="true" />
                </span>
              }
            />
          </SectionCard>
        )}
        {!archivedView && showCreate && (
          <div className="rounded-2xl border bg-card p-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold">Novo grupo</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Fechar criação de grupo"
                onClick={() => setShowCreate(false)}
              >
                <X className="size-4" />
              </Button>
            </div>
            <Input
              className="mt-3 min-h-11"
              placeholder="Nome do grupo"
              aria-label="Nome do grupo"
              value={newGroupName}
              onChange={(event) => setNewGroupName(event.target.value)}
              autoFocus
              onKeyDown={(event) => {
                if (event.key === "Enter") void handleCreateGroup();
              }}
            />
            <Button
              type="button"
              className="mt-3 w-full"
              onClick={() => void handleCreateGroup()}
              pending={creating}
              pendingLabel="Criando…"
              disabled={!newGroupName.trim()}
            >
              Criar grupo
            </Button>
          </div>
        )}

        {!archivedView && meId !== null && invitations.length > 0 && (
          <div className="space-y-2">
            {invitations.map((snapshot) => (
              <InvitationCard
                key={snapshot.group.id}
                snapshot={snapshot}
                meId={meId}
                busy={pendingGroupId !== null}
                onAccept={() => accept(snapshot.group.id)}
                onDecline={() => decline(snapshot.group.id)}
              />
            ))}
          </div>
        )}

        {meId !== null && joined.length > 0 && (
          <SectionCard>
            {joined.map((snapshot) => (
              <GroupListRow
                key={snapshot.group.id}
                snapshot={snapshot}
                meId={meId}
                archivedView={archivedView}
                onArchive={() => changeArchive(snapshot.group.id, true)}
                onUnarchive={() => void changeArchive(snapshot.group.id, false)}
              />
            ))}
          </SectionCard>
        )}

        {joined.length === 0 && archivedView && (
          <EmptyState
            icon={Archive}
            title="Nenhum grupo arquivado"
            description="Os grupos que você arquivar ficam aqui."
            actionLabel="Voltar aos grupos"
            onAction={() => setArchivedView(false)}
          />
        )}

        {joined.length === 0 && !archivedView && invitations.length === 0 && (
          <EmptyState
            miniature="kombi"
            title="Nenhum grupo ainda"
            description="As contas compartilhadas ficam juntas por aqui."
            actionLabel="Criar grupo"
            onAction={() => setShowCreate(true)}
          />
        )}
      </div>
    </>
  );
}
