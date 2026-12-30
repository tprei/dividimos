"use client";

import { Check, ChevronDown, ChevronRight, Plus, X } from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { GroupSnapshot } from "@/groups/domain/group";
import { otherAcceptedMembers } from "@/groups/domain/membership";
import { GroupAvatar } from "@/groups/ui/profile/group-avatar";
import { AvatarStack } from "@/people/ui/avatar-stack";
import { haptics } from "@/shared/device/haptics";
import { BrandMark } from "@/shared/ui/brand-mark";
import { cn } from "@/shared/ui/cn";
import { IconButton } from "@/shared/ui/icon-button";
import { Input } from "@/shared/ui/input";
import { SectionCard } from "@/shared/ui/section-card";
import { Skeleton } from "@/shared/ui/skeleton";

const GROUPS_AT_FIRST = 4;

export const MOST_ROWS_AT_FIRST = GROUPS_AT_FIRST + 1;

const ROW_CLASS =
  "flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left outline-none transition-colors hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-muted/60 disabled:pointer-events-none disabled:opacity-50 aria-busy:opacity-100";

export interface GroupPickListProps {
  meId: string;
  groups: GroupSnapshot[];
  groupsPending?: boolean;
  skeletonRows?: number;
  groupId?: string | null;
  busy?: { groupId: string | null; label: string } | null;
  onPick: (groupId: string) => void;
  children?: ReactNode;
  className?: string;
}

export function GroupPickList({
  meId,
  groups,
  groupsPending = false,
  skeletonRows = 3,
  groupId = null,
  busy = null,
  onPick,
  children,
  className,
}: GroupPickListProps) {
  const [showsAll, setShowsAll] = useState(false);
  const current = groups.filter(({ group }) => group.id === groupId);
  const ordered = [...current, ...groups.filter(({ group }) => group.id !== groupId)];
  const visible = showsAll || groups.length <= MOST_ROWS_AT_FIRST ? ordered : ordered.slice(0, GROUPS_AT_FIRST);
  const hiddenCount = ordered.length - visible.length;
  return (
    <SectionCard className={cn("divide-y divide-border", className)}>
      {visible.map(({ group, members, overview }) => {
        const pending = busy?.groupId === group.id;
        return (
          <GroupPickRow
            key={group.id}
            mark={<GroupAvatar name={group.name} avatar={overview?.avatar} groupId={group.id} size="sm" />}
            name={group.name}
            note={pending ? busy.label : undefined}
            faces={
              <AvatarStack
                people={otherAcceptedMembers(members, meId).map((member) => member.user)}
                className="shrink-0 @max-[19rem]:order-last @max-[19rem]:basis-full @max-[19rem]:pl-11 large-text:hidden"
              />
            }
            current={group.id === groupId}
            pending={pending}
            disabled={busy !== null}
            onPick={() => onPick(group.id)}
          />
        );
      })}
      {groups.length === 0 && groupsPending && (
        <div role="status" aria-label="Carregando grupos" className="divide-y divide-border">
          {Array.from({ length: skeletonRows }, (_, row) => (
            <div key={row} className="flex min-h-14 items-center gap-3 px-3 py-2 @max-[19rem]:min-h-19">
              <Skeleton className="size-8 shrink-0 rounded-group-mark" />
              <Skeleton className="h-4 w-32" />
            </div>
          ))}
        </div>
      )}
      {hiddenCount > 0 && (
        <button
          type="button"
          className={cn(ROW_CLASS, "justify-center text-sm font-semibold text-primary-text")}
          disabled={busy !== null}
          onClick={() => setShowsAll(true)}
        >
          Ver mais {hiddenCount} grupos
          <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
        </button>
      )}
      {children}
    </SectionCard>
  );
}

function GroupPickRow({
  mark,
  name,
  note,
  faces,
  current,
  pending,
  disabled,
  onPick,
}: {
  mark: ReactNode;
  name: string;
  note: string | undefined;
  faces: ReactNode;
  current: boolean;
  pending: boolean;
  disabled: boolean;
  onPick: () => void;
}) {
  const noteId = useId();
  return (
    <button
      type="button"
      aria-label={name}
      aria-describedby={note ? noteId : undefined}
      aria-current={current || undefined}
      aria-busy={pending || undefined}
      disabled={disabled}
      onClick={() => {
        haptics.selectionChanged();
        onPick();
      }}
      className={cn(ROW_CLASS, "@max-[19rem]:flex-wrap @max-[19rem]:gap-y-1")}
    >
      {mark}
      <span className="min-w-0 flex-1 text-base leading-5 font-semibold wrap-break-word">
        {name}
        {note && (
          <span id={noteId} className="block text-sm leading-5 font-normal text-muted-foreground">
            {note}
          </span>
        )}
      </span>
      {faces}
      <RowEnd current={current} pending={pending} />
    </button>
  );
}

function RowEnd({ current, pending }: { current: boolean; pending: boolean }) {
  if (pending) return <BrandMark state="working" className="-mx-0.5" />;
  if (current) return <Check aria-hidden="true" className="size-4 shrink-0 text-primary-text" />;
  return <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />;
}

export function NewGroupMark() {
  return (
    <span
      aria-hidden="true"
      className="flex size-8 shrink-0 items-center justify-center rounded-group-mark border border-dashed border-muted-foreground/60 text-primary-text"
    >
      <Plus className="size-4" />
    </span>
  );
}

export interface NewGroupRowProps {
  name: string | null;
  placeholder?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  onStart: () => void;
  onNameChange: (name: string) => void;
  onGiveUp: () => void;
  onSubmit?: () => void;
  children?: ReactNode;
}

export function NewGroupRow({
  name,
  placeholder = "Nome do grupo",
  autoFocus = false,
  disabled = false,
  onStart,
  onNameChange,
  onGiveUp,
  onSubmit,
  children,
}: NewGroupRowProps) {
  const rowRef = useRef<HTMLButtonElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);

  if (name === null) {
    return (
      <button
        ref={rowRef}
        type="button"
        disabled={disabled}
        onClick={() => {
          haptics.selectionChanged();
          flushSync(onStart);
          fieldRef.current?.select();
        }}
        className={ROW_CLASS}
      >
        <NewGroupMark />
        <span className="min-w-0 flex-1 text-base leading-5 font-semibold">Criar um novo grupo</span>
      </button>
    );
  }
  return (
    <div>
      <div className="flex min-h-14 items-center gap-3 py-1.5 pr-1 pl-3">
        <NewGroupMark />
        <Input
          ref={fieldRef}
          aria-label="Nome do grupo"
          placeholder={placeholder}
          value={name}
          disabled={disabled}
          onChange={(event) => onNameChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.currentTarget.blur();
            onSubmit?.();
          }}
          autoFocus={autoFocus}
          autoComplete="off"
          enterKeyHint={onSubmit ? "go" : "done"}
          className={cn("min-w-0 flex-1 selection:bg-primary/30 selection:text-foreground", children && "scroll-mb-18")}
        />
        <IconButton
          type="button"
          aria-label="Desistir do grupo novo"
          disabled={disabled}
          onClick={() => {
            flushSync(onGiveUp);
            rowRef.current?.focus();
          }}
        >
          <X aria-hidden="true" className="size-4" />
        </IconButton>
      </div>
      {children && <div className="px-3 pt-1 pb-3">{children}</div>}
    </div>
  );
}
