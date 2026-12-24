import { useEffect, useRef, useState } from "react";
import type { ClaimMode } from "@/expenses/domain/claim-mode";
import type { AssignmentItemShare, RoomItem } from "@/rooms/domain/room";
import { haptics } from "@/shared/device/haptics";
import { discardChoice, useConfirmation } from "@/shared/ui/use-confirmation";

type BoardEditingInput = {
  boardId: string;
  items: readonly RoomItem[];
  pendingItemIds: readonly string[];
  splitError: { itemId: string } | null;
  onDismissSplitError: () => void;
  onSwitchSplitMode: (itemId: string, splitMode: ClaimMode, expectedItemRevision: number) => Promise<boolean>;
  onSplit: (itemId: string, shares: AssignmentItemShare[], expectedItemRevision: number) => Promise<boolean>;
};

function marked(ids: ReadonlySet<string>, id: string, present: boolean): ReadonlySet<string> {
  if (ids.has(id) === present) return ids;
  const next = new Set(ids);
  if (present) next.add(id);
  else next.delete(id);
  return next;
}

/** Which item the host has open, and what would be lost by leaving it. */
export function useBoardEditing({
  boardId,
  items,
  pendingItemIds,
  splitError,
  onDismissSplitError,
  onSwitchSplitMode,
  onSplit,
}: BoardEditingInput) {
  const { confirm, confirmation } = useConfirmation();
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [expandedItemIds, setExpandedItemIds] = useState<ReadonlySet<string>>(new Set());
  const [dirtyItemIds, setDirtyItemIds] = useState<ReadonlySet<string>>(new Set());
  const [savingItemIds, setSavingItemIds] = useState<ReadonlySet<string>>(new Set());
  const disclosureId = (itemId: string) => `${boardId}-item-${itemId}`;

  const [switchingItemIds, setSwitchingItemIds] = useState<ReadonlySet<string>>(new Set());

  // Switching modes moves the item to the other list, which drops its focus.
  const switchFocus = useRef<{ itemId: string; mode: ClaimMode } | null>(null);
  useEffect(() => {
    const target = switchFocus.current;
    if (!target || switchingItemIds.has(target.itemId) || pendingItemIds.includes(target.itemId)) return;
    if (!items.some(({ id, splitMode }) => id === target.itemId && splitMode === target.mode)) return;
    switchFocus.current = null;
    if (document.activeElement === document.body) {
      document.getElementById(`${boardId}-menu-${target.itemId}`)?.focus();
    }
  }, [boardId, items, pendingItemIds, switchingItemIds]);

  function setDirty(itemId: string, dirty: boolean) {
    setDirtyItemIds((current) => marked(current, itemId, dirty));
  }

  function close(itemId: string, restoreFocus = false) {
    setEditingItemId((current) => (current === itemId ? null : current));
    setDirty(itemId, false);
    if (splitError?.itemId === itemId) onDismissSplitError();
    if (restoreFocus) document.getElementById(disclosureId(itemId))?.focus({ preventScroll: true });
  }

  /** Runs the action unless something is saving, asking first when it would drop an unsaved split. */
  async function leave(action: (() => void) | undefined, itemId?: string) {
    const busy = itemId
      ? savingItemIds.has(itemId) || pendingItemIds.includes(itemId)
      : savingItemIds.size > 0 || pendingItemIds.length > 0;
    if (busy) return;
    const dirty = itemId ? dirtyItemIds.has(itemId) : dirtyItemIds.size > 0;
    if (dirty && !(await confirm(discardChoice("Descartar as divisões não salvas?")))) return;
    action?.();
  }

  function toggleDetails(itemId: string) {
    haptics.selectionChanged();
    if (editingItemId === itemId) {
      void leave(() => close(itemId, true), itemId);
      return;
    }
    setExpandedItemIds((current) => marked(current, itemId, !current.has(itemId)));
  }

  async function switchItemSplitMode(item: RoomItem, mode: ClaimMode) {
    setSwitchingItemIds((current) => marked(current, item.id, true));
    try {
      return await onSwitchSplitMode(item.id, mode, item.revision);
    } finally {
      setSwitchingItemIds((current) => marked(current, item.id, false));
    }
  }

  function adjustValues(item: RoomItem) {
    if (editingItemId === item.id) return;
    void leave(async () => {
      if (item.splitMode === "shared" && !(await switchItemSplitMode(item, "per_unit"))) return;
      if (editingItemId) close(editingItemId);
      setEditingItemId(item.id);
    }, editingItemId ?? item.id);
  }

  function switchMode(item: RoomItem, mode: ClaimMode) {
    void leave(async () => {
      const target = { itemId: item.id, mode };
      switchFocus.current = target;
      if (!(await switchItemSplitMode(item, mode))) {
        if (switchFocus.current === target) switchFocus.current = null;
        return;
      }
      if (editingItemId === item.id) close(item.id);
      setExpandedItemIds((current) => marked(current, item.id, false));
    }, item.id);
  }

  async function save(itemId: string, shares: AssignmentItemShare[], revision: number) {
    setSavingItemIds((current) => marked(current, itemId, true));
    try {
      return await onSplit(itemId, shares, revision);
    } finally {
      setSavingItemIds((current) => marked(current, itemId, false));
    }
  }

  return {
    editingItemId,
    /** Nothing open and nothing waiting to be saved. */
    idle: editingItemId === null && dirtyItemIds.size === 0 && savingItemIds.size === 0,
    isSwitching: (itemId: string) => switchingItemIds.has(itemId),
    isExpanded: (itemId: string) => expandedItemIds.has(itemId),
    disclosureId,
    menuTriggerId: (itemId: string) => `${boardId}-menu-${itemId}`,
    setDirty,
    close,
    leave,
    toggleDetails,
    adjustValues,
    switchMode,
    save,
    confirmation,
  };
}

export type BoardEditing = ReturnType<typeof useBoardEditing>;
