import { useEffect, useRef, useState } from "react";
import { claimTicksForFraction, ROOM_TICKS_PER_UNIT } from "@/rooms/domain/claim-ticks";
import { changedShares, splitDraftStatus, splitTicksEvenly } from "@/rooms/domain/claims";
import type { AssignmentItemShare } from "@/rooms/domain/room";
import { capacityOf, initialSplitMode, splitPeople, ticksForSlider, type SplitMode } from "@/rooms/domain/split-draft";
import type { RoomItemSplitProps } from "@/rooms/ui/split/room-item-split";
import { haptics } from "@/shared/device/haptics";
import { discardChoice, useConfirmation } from "@/shared/ui/use-confirmation";

export type SplitHelper = "unit" | "rest" | 2 | 3 | 4;

const SAVE_FAILED_MESSAGE = "Não deu pra salvar. Tente de novo.";

/** Tells the room, and the browser, that leaving now would lose the split. */
function useUnsavedWarning(dirty: boolean, saving: boolean, onDirtyChange: (dirty: boolean) => void) {
  const onDirtyChangeRef = useRef(onDirtyChange);
  useEffect(() => {
    onDirtyChangeRef.current = onDirtyChange;
    onDirtyChange(dirty || saving);
  }, [dirty, saving, onDirtyChange]);

  useEffect(() => () => onDirtyChangeRef.current(false), []);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
}

/** One item's split while the host edits it, over the claims the room already has. */
export function useItemSplit({
  item,
  participants,
  claims,
  selfParticipantId,
  labels,
  focusParticipantId,
  pending,
  disabled,
  previewCents,
  onSave,
  onClose,
  onDirtyChange,
  onDismissError,
}: RoomItemSplitProps) {
  const { confirm, confirmation } = useConfirmation();
  const capacity = capacityOf(item);
  const saved = claims.map(({ participantId, ticks }) => ({ participantId, ticks }));
  const [base, setBase] = useState({ revision: item.revision, shares: saved });
  const [draft, setDraft] = useState<AssignmentItemShare[]>(saved);
  const [mode, setMode] = useState<SplitMode>(() => initialSplitMode(capacity, saved, focusParticipantId));
  const [lastTouched, setLastTouched] = useState<string | null>(focusParticipantId ?? saved[0]?.participantId ?? null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const savingRef = useRef(false);

  const activeIds = new Set(participants.map((person) => person.id));
  const shares = draft.filter((share) => activeIds.has(share.participantId));
  const changes = changedShares(
    base.shares.filter((share) => activeIds.has(share.participantId)),
    shares,
  );
  const dirty = changes.length > 0;
  const busy = pending || saving;
  const stale = base.revision !== item.revision;
  const locked = disabled || busy || stale;
  const status = splitDraftStatus(capacity, shares);
  const amounts = previewCents(changedShares(saved, shares));
  const people = splitPeople({ item, participants, shares, labels, selfParticipantId, amounts });
  const selectedPeople = people.filter((person) => person.selected);
  const selectedIds = selectedPeople.map(({ person }) => person.id);
  const activeId = selectedIds.includes(lastTouched ?? "") ? lastTouched : selectedIds[0];
  const canSave = dirty && !locked && status.overTicks === 0 && amounts !== null;
  useUnsavedWarning(dirty, saving, onDirtyChange);

  function refresh() {
    setBase({ revision: item.revision, shares: saved });
    setDraft(saved);
    setMode((current) => (current === "custom" ? "custom" : initialSplitMode(capacity, saved, null)));
    setSaveError(null);
  }

  if (stale && !dirty && !busy) refresh();

  function choosePeople(ids: string[]) {
    if (locked) return;
    const orderedIds = participants.filter((person) => ids.includes(person.id)).map((person) => person.id);
    setDraft(
      mode === "equal"
        ? splitTicksEvenly(capacity, orderedIds)
        : orderedIds.map((participantId) => ({
            participantId,
            ticks: draft.find((share) => share.participantId === participantId)?.ticks ?? 0,
          })),
    );
    setSaveError(null);
  }

  function setTicks(participantId: string, ticks: number) {
    if (locked) return;
    setLastTouched(participantId);
    setDraft(draft.map((share) => (share.participantId === participantId ? { participantId, ticks } : share)));
    setSaveError(null);
  }

  function applyHelper(helper: SplitHelper) {
    const active = shares.find((share) => share.participantId === activeId);
    if (!active || locked) return;
    haptics.selectionChanged();
    if (helper === "unit") {
      setTicks(active.participantId, Math.min(capacity, active.ticks + ROOM_TICKS_PER_UNIT));
    } else if (helper === "rest") {
      setTicks(active.participantId, Math.max(0, active.ticks + status.remainingTicks - status.overTicks));
    } else {
      const result = claimTicksForFraction(item.quantityMilliunits, 1, helper);
      if (result.ok) setTicks(active.participantId, result.value);
    }
  }

  async function save() {
    if (!canSave || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      if (await onSave(changes, base.revision)) {
        haptics.success();
        onClose();
      } else {
        setSaveError(SAVE_FAILED_MESSAGE);
        haptics.error();
      }
    } catch {
      setSaveError(SAVE_FAILED_MESSAGE);
      haptics.error();
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return {
    mode,
    changeMode: (next: SplitMode) => {
      haptics.selectionChanged();
      setMode(next);
      if (next === "equal") setDraft(splitTicksEvenly(capacity, selectedIds));
    },
    people,
    selectedPeople,
    activeName: people.find(({ person }) => person.id === activeId)?.label ?? null,
    status,
    remainingCents: amounts && Math.max(0, item.totalPriceCents - [...amounts.values()].reduce((sum, cents) => sum + cents, 0)),
    busy,
    stale,
    locked,
    canSave,
    /** Saving now would give the whole item back. */
    releasing: dirty && shares.every((share) => share.ticks === 0),
    saveError,
    touch: setLastTouched,
    togglePerson: (participantId: string) => {
      setLastTouched(participantId);
      choosePeople(
        selectedIds.includes(participantId)
          ? selectedIds.filter((id) => id !== participantId)
          : [...selectedIds, participantId],
      );
    },
    chooseEveryone: () => choosePeople(participants.map((person) => person.id)),
    chooseNobody: () => choosePeople([]),
    changeSlider: (participantId: string, value: number) =>
      setTicks(participantId, ticksForSlider(item, shares, participantId, value)),
    equalize: () => setDraft(splitTicksEvenly(capacity, selectedIds)),
    applyHelper,
    refresh: () => {
      refresh();
      onDismissError();
    },
    save,
    close: async () => {
      if (busy) return;
      if (dirty && !(await confirm(discardChoice("Descartar as divisões não salvas?")))) return;
      onDismissError();
      onClose();
    },
    confirmation,
  };
}
