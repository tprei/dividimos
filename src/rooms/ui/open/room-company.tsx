"use client";

import { Bell } from "lucide-react";
import { useEffect, useState, type MouseEvent } from "react";
import { BillHead } from "@/expenses/ui/wizard/bill-head";
import type { GroupSnapshot } from "@/groups/domain/group";
import { otherAcceptedMembers } from "@/groups/domain/membership";
import { GroupPickList, MOST_ROWS_AT_FIRST, NewGroupRow } from "@/groups/ui/list/group-pick-list";
import { useBackHandler } from "@/shared/device/use-back-handler";
import { haptics } from "@/shared/device/haptics";
import { clipGroupName } from "@/shared/kernel/group-name";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { SectionCard } from "@/shared/ui/section-card";

const CREATING = "Criando sala…";
const DOUBLE_TAP_MS = 350;

export interface RoomCompanyProps {
  bill: { title: string; occurredOn: string; totalCents: number } | null;
  meId: string;
  groups: GroupSnapshot[];
  groupsPending: boolean;
  suggestedName: string;
  pending: { kind: "group"; groupId: string } | { kind: "new" } | null;
  error: string | null;
  onPickGroup: (groupId: string) => void;
  onCreateGroup: (name: string) => void;
  onBack: () => void;
}

function dropRepeatedTap(event: MouseEvent) {
  if (event.detail > 1) event.stopPropagation();
}

function reveal(node: HTMLElement | null) {
  node?.scrollIntoView?.({ block: "nearest" });
}

export function RoomCompany({
  bill,
  meId,
  groups,
  groupsPending,
  suggestedName,
  pending,
  error,
  onPickGroup,
  onCreateGroup,
  onBack,
}: RoomCompanyProps) {
  const [name, setName] = useState<string | null>(null);
  const [takesTaps, setTakesTaps] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setTakesTaps(true), DOUBLE_TAP_MS);
    return () => clearTimeout(timer);
  }, []);
  const naming = name !== null;
  const giveUp = () => setName(null);
  useBackHandler(true, naming && pending === null ? giveUp : onBack);
  const readingGroupsFirst = bill === null && !naming && groupsPending && groups.length === 0;
  const someoneToTell = groupsPending || groups.some(({ members }) => otherAcceptedMembers(members, meId).length > 0);
  const notifies = bill !== null && !naming && someoneToTell;
  const busy =
    pending === null ? null : { groupId: pending.kind === "group" ? pending.groupId : null, label: CREATING };

  function create() {
    if (name === null || pending !== null) return;
    haptics.tap();
    onCreateGroup(name.trim() || suggestedName);
  }

  return (
    <>
      <ScreenHeader back onBack={onBack} title="Sala de divisão" />
      <div className={cn("space-y-4 px-4 pt-3", !takesTaps && "pointer-events-none")} onClickCapture={dropRepeatedTap}>
        {bill && (
          <SectionCard className="gradient-mesh">
            <BillHead {...bill} />
          </SectionCard>
        )}
        <div className="mb-3 space-y-1 px-1 pt-2">
          <h2 tabIndex={-1} data-question className="text-xl leading-7 font-bold outline-none">
            Com quem?
          </h2>
          {notifies && (
            <p className="flex items-start gap-1.5 text-sm leading-5 text-muted-foreground">
              <Bell aria-hidden="true" className="mt-0.5 size-4 shrink-0" />O grupo recebe um aviso na hora.
            </p>
          )}
        </div>
        {error && (
          <p ref={reveal} role="alert" className="scroll-mt-4 px-1 text-sm leading-5 text-destructive-text">
            {error}
          </p>
        )}
        <GroupPickList
          meId={meId}
          groups={groups}
          groupsPending={groupsPending}
          skeletonRows={MOST_ROWS_AT_FIRST}
          busy={busy}
          onPick={onPickGroup}
          className={cn("@container", naming && "keyboard:[&>button]:hidden")}
        >
          {!readingGroupsFirst && (
            <NewGroupRow
              name={name}
              placeholder={suggestedName || undefined}
              autoFocus
              disabled={pending !== null}
              onStart={() => setName(suggestedName)}
              onNameChange={(typed) => setName(clipGroupName(typed))}
              onGiveUp={giveUp}
              onSubmit={create}
            >
              <Button
                type="button"
                className="w-full text-base"
                pending={pending?.kind === "new"}
                pendingLabel={CREATING}
                disabled={pending !== null}
                onClick={create}
              >
                {bill ? "Criar sala" : "Escanear nota"}
              </Button>
            </NewGroupRow>
          )}
        </GroupPickList>
      </div>
    </>
  );
}
