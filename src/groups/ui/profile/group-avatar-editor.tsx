"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Button, buttonVariants } from "@/shared/ui/button";
import { Popover, PopoverContent, PopoverTitle } from "@/shared/ui/popover";
import { haptics } from "@/shared/device/haptics";
import { cn } from "@/shared/ui/cn";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { changeGroupPhoto } from "@/groups/application/change-group-photo";
import { useAppStore } from "@/store/app-store";
import { AVATAR_EMOJI, selectionFromAvatar, toAvatarUpdate, type Selection } from "@/groups/ui/profile/avatar-selection";
import { useAvatarPreview } from "@/groups/ui/profile/use-avatar-preview";

function EmojiChoice({ selection, disabled, onChoose }: {
  selection: Selection;
  disabled: boolean;
  onChoose: (emoji: (typeof AVATAR_EMOJI)[number]["emoji"]) => void;
}) {
  return (
    <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="Emoji do grupo">
      {AVATAR_EMOJI.map(({ emoji, label }) => {
        const selected = selection.kind === "emoji" && selection.emoji === emoji;
        return (
          <label key={emoji} className={cn(buttonVariants({ variant: "outline" }), "cursor-pointer text-2xl focus-within:ring-2 focus-within:ring-ring", selected && "border-primary bg-primary/10")}>
            <input
              type="radio"
              name="group-avatar-emoji"
              className="absolute inset-0 m-0 size-full cursor-pointer opacity-0"
              aria-label={label}
              checked={selected}
              disabled={disabled}
              onChange={() => {
                haptics.selectionChanged();
                onChoose(emoji);
              }}
            />
            {emoji}
          </label>
        );
      })}
    </div>
  );
}

export function GroupAvatarEditor({
  groupId,
  open,
  onOpenChange,
  anchor,
}: {
  groupId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchor?: HTMLElement | null;
}) {
  const group = useAppStore((state) => state.groups[groupId]);
  const [selection, setSelection] = useState<Selection>({ kind: "initials" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);

  const current = group?.overview?.avatar ?? { kind: "initials" };
  const dirty = selection.kind !== current.kind ||
    (selection.kind === "emoji" && current.kind === "emoji" && selection.emoji !== current.emoji) ||
    (selection.kind === "photo" && selection.file !== null);

  useEffect(() => {
    if (!open || !dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [open, dirty]);
  useEffect(() => {
    if (!open) return;
    setSelection(selectionFromAvatar(group?.overview?.avatar));
    setError(null);
    setDiscardOpen(false);
  }, [open, group?.overview?.avatar]);

  useAvatarPreview(selection);

  const handleFile = (file: File | undefined) => {
    if (!file) return;
    setSelection({
      kind: "photo",
      file,
      previewUrl: URL.createObjectURL(file),
      photoId: null,
    });
    setError(null);
  };

  const handleSave = async () => {
    if (saving) return;
    const update = toAvatarUpdate(selection);
    if (update === null) {
      onOpenChange(false);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await changeGroupPhoto(groupId, update);
      haptics.success();
      onOpenChange(false);
    } catch (cause) {
      haptics.error();
      const message = requestErrorMessage(cause);
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const name = group?.group.name ?? "Grupo";

  return (
    <Popover
      open={open}
      dismissable={!saving}
      onOpenChange={(next) => {
        if (!next && dirty) setDiscardOpen(true);
        else onOpenChange(next);
      }}
    >
      <PopoverContent anchor={anchor}>
      {discardOpen ? (
        <>
          <PopoverTitle>Descartar alterações?</PopoverTitle>
          <Button variant="outline" onClick={() => setDiscardOpen(false)}>Continuar editando</Button>
          <Button variant="destructive" onClick={() => onOpenChange(false)}>Descartar</Button>
        </>
      ) : <div data-testid="group-avatar-editor">
        <PopoverTitle>Foto do grupo</PopoverTitle>

        <div className="mt-3 grid gap-3">
          {selection.kind === "photo" && selection.previewUrl !== "" && (
            <Image src={selection.previewUrl} alt={name} width={64} height={64} unoptimized className="mx-auto size-16 rounded-group-mark object-cover" />
          )}

          <EmojiChoice
            selection={selection}
            disabled={saving}
            onChoose={(emoji) => {
              setSelection({ kind: "emoji", emoji });
              setError(null);
            }}
          />

          <label className="flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-dashed px-3 text-sm font-semibold focus-within:ring-2 focus-within:ring-ring">
            Trocar foto
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={(event) => handleFile(event.target.files?.[0])}
            />
          </label>

          {error && (
            <p className="text-sm text-destructive-text" role="alert">
              {error}
            </p>
          )}
        </div>

        <div className="mt-3 flex gap-2">
          <Button
            type="button"
            variant="outline"
            className="flex-1"
            onClick={() => {
              haptics.selectionChanged();
              setSelection({ kind: "initials" });
              setError(null);
            }}
            disabled={saving}
          >
            Remover
          </Button>
          <Button
            type="button"
            className="flex-1"
            onClick={() => void handleSave()}
            pending={saving}
            pendingLabel="Salvando…"
          >
            Salvar
          </Button>
        </div>
      </div>}
      </PopoverContent>
    </Popover>
  );
}
