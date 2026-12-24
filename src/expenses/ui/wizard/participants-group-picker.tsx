"use client";

import { Users2, X } from "lucide-react";
import { haptics } from "@/shared/device/haptics";
import type { GroupSnapshot } from "@/groups/domain/group";

interface ParticipantsGroupPickerProps {
  showGroupPicker: boolean;
  groups: GroupSnapshot[];
  selectedGroup: GroupSnapshot | null;
  onSelectGroup: (groupId: string | null) => void;
}

export function ParticipantsGroupPicker({
  showGroupPicker,
  groups,
  selectedGroup,
  onSelectGroup,
}: ParticipantsGroupPickerProps) {
  return (
    <>
      {showGroupPicker && selectedGroup && (
        <div className="flex min-h-12 items-center gap-2.5 rounded-panel border border-border bg-card px-3">
          <Users2 className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold" title={selectedGroup.group.name}>
              {selectedGroup.group.name}
            </p>
            <p className="text-xs text-muted-foreground">
              {selectedGroup.members.length}{" "}
              {selectedGroup.members.length === 1 ? "pessoa" : "pessoas"}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onSelectGroup(null)}
            aria-label="Remover grupo selecionado"
            className="flex size-11 items-center justify-center rounded-lg text-muted-foreground hover:text-destructive-text"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {showGroupPicker && !selectedGroup && groups.length > 0 && (
        <div className="space-y-1.5">
          <p className="px-1 text-xs font-semibold text-muted-foreground">Escolher um grupo existente</p>
          <div className="divide-y divide-border overflow-hidden rounded-panel border border-border bg-card">
            {groups.map((g) => (
              <button
                key={g.group.id}
                type="button"
                onClick={() => {
                  haptics.selectionChanged();
                  onSelectGroup(g.group.id);
                }}
                className="flex min-h-12 w-full items-center gap-2.5 px-3 text-left transition-colors hover:bg-muted/40"
              >
                <Users2 className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-sm font-semibold" title={g.group.name}>
                  {g.group.name}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {g.members.length} {g.members.length === 1 ? "pessoa" : "pessoas"}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
