"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { X } from "lucide-react";
import { UserAvatar } from "@/people/ui/user-avatar";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { Chip } from "@/shared/ui/chip";
import { SelectionMark } from "@/shared/ui/selection-mark";
import { haptics } from "@/shared/device/haptics";
import { fade, popIn } from "@/shared/ui/animations";
import type { Person, Me } from "@/people/domain/person";
import type { GroupSnapshot } from "@/groups/domain/group";

interface ParticipantsListProps {
  me: Me;
  participants: Person[];
  guests: { id: string; name: string }[];
  selectedGroup: GroupSnapshot | null;
  memberRows: GroupSnapshot["members"];
  addedRows: Person[];
  showGroupPicker: boolean;
  onAddParticipant: (user: Person) => void;
  onRemoveParticipant: (id: string) => void;
  onRemoveGuest: (id: string) => void;
}

export function ParticipantsList({
  me,
  participants,
  guests,
  selectedGroup,
  memberRows,
  addedRows,
  showGroupPicker,
  onAddParticipant,
  onRemoveParticipant,
  onRemoveGuest,
}: ParticipantsListProps) {
  const reduceMotion = useReducedMotion();

  return (
    <div className="space-y-1.5">
      {showGroupPicker && selectedGroup && (
        <p className="px-1 text-xs font-semibold text-muted-foreground">
          Quem participou desta conta?
        </p>
      )}
      <div className="divide-y divide-border overflow-hidden rounded-panel border border-border bg-card">
        <div className="flex min-h-12 items-center gap-2.5 px-3">
          <UserAvatar id={me.id} name={me.name} avatarUrl={me.avatarUrl} size="sm" isBot={me.isBot} />
          <p className="min-w-0 flex-1 truncate text-sm font-semibold" title={me.name}>
            {me.name}
          </p>
          <Chip>Você</Chip>
          {selectedGroup && <SelectionMark selected />}
        </div>
        {memberRows.map((m) => {
          const isChecked = participants.some((p) => p.id === m.userId);
          const isInvited = m.status === "invited";
          return (
            <button
              key={m.userId}
              type="button"
              aria-pressed={isChecked}
              onClick={() => {
                haptics.selectionChanged();
                if (isChecked) onRemoveParticipant(m.userId);
                else onAddParticipant(m.user);
              }}
              className="flex min-h-12 w-full items-center gap-2.5 px-3 text-left transition-colors hover:bg-muted/40"
            >
              <UserAvatar id={m.userId} name={m.user.name} avatarUrl={m.user.avatarUrl} size="sm" isBot={m.user.isBot} />
              <span className="min-w-0 flex-1 truncate text-sm font-semibold" title={m.user.name}>
                {m.user.name}
              </span>
              {isInvited && <Chip tone="warning">Convite pendente</Chip>}
              <SelectionMark selected={isChecked} />
            </button>
          );
        })}
        {addedRows.map((p) => (
          <div key={p.id} className="flex min-h-12 items-center gap-2.5 px-3">
            <UserAvatar id={p.id} name={p.name} avatarUrl={p.avatarUrl} size="sm" />
            <p className="min-w-0 flex-1 truncate text-sm font-semibold" title={p.name}>
              {p.name}
            </p>
            <button
              type="button"
              onClick={() => {
                haptics.selectionChanged();
                onRemoveParticipant(p.id);
              }}
              aria-label={`Remover ${p.name}`}
              className="flex size-11 items-center justify-center rounded-lg text-muted-foreground hover:text-destructive-text"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
        ))}
        <AnimatePresence initial={false}>
          {guests.map((g) => (
            <motion.div
              key={g.id}
              variants={reduceMotion ? fade : popIn}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="flex min-h-12 items-center gap-2.5 px-3"
            >
              <GuestAvatar id={g.id} name={g.name} size="sm" />
              <p className="min-w-0 flex-1 truncate text-sm font-semibold" title={g.name}>
                {g.name}
              </p>
              <Chip tone="guest">Convidado</Chip>
              <button
                type="button"
                onClick={() => {
                  haptics.selectionChanged();
                  onRemoveGuest(g.id);
                }}
                aria-label={`Remover ${g.name}`}
                className="flex size-11 items-center justify-center rounded-lg text-muted-foreground hover:text-destructive-text"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}
