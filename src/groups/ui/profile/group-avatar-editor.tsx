"use client";

import { ImagePlus } from "lucide-react";
import { useState } from "react";
import { changeGroupPhoto, type GroupAvatarUpdate } from "@/groups/application/change-group-photo";
import { renameGroup } from "@/groups/application/rename-group";
import { UNOPENED_GROUP_NAME } from "@/groups/domain/group-snapshot";
import {
  AVATAR_EMOJI,
  selectionFromAvatar,
  toAvatarUpdate,
  type Selection,
} from "@/groups/ui/profile/avatar-selection";
import { GroupAvatar, GroupAvatarImage } from "@/groups/ui/profile/group-avatar";
import { useAvatarPreview } from "@/groups/ui/profile/use-avatar-preview";
import { haptics } from "@/shared/device/haptics";
import { clipGroupName } from "@/shared/kernel/group-name";
import { AutosaveField, whenFocusLeaves } from "@/shared/ui/autosave-field";
import { Button, buttonVariants } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import { Input } from "@/shared/ui/input";
import { Popover, PopoverContent, PopoverTitle } from "@/shared/ui/popover";
import { useAutosave, useLastSent } from "@/shared/ui/use-autosave";
import { useAppStore } from "@/store/app-store";

type GroupEdit = { name: string } | { avatar: GroupAvatarUpdate; picked: Selection };

function EmojiChoice({
  selection,
  onChoose,
}: {
  selection: Selection;
  onChoose: (emoji: (typeof AVATAR_EMOJI)[number]["emoji"]) => void;
}) {
  return (
    <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="Emoji do grupo">
      {AVATAR_EMOJI.map(({ emoji, label }) => {
        const selected = selection.kind === "emoji" && selection.emoji === emoji;
        return (
          <label
            key={emoji}
            className={cn(
              buttonVariants({ variant: "outline" }),
              "relative cursor-pointer text-2xl focus-within:ring-2 focus-within:ring-ring",
              selected && "border-primary bg-primary/10",
            )}
          >
            <input
              type="radio"
              name="group-avatar-emoji"
              className="absolute inset-0 m-0 size-full cursor-pointer opacity-0"
              aria-label={label}
              checked={selected}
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

export interface GroupAvatarEditorProps {
  groupId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchor?: HTMLElement | null;
}

export function GroupAvatarEditor({ groupId, open, onOpenChange, anchor }: GroupAvatarEditorProps) {
  const savedName = useAppStore((state) => state.groups[groupId]?.group.name ?? "");
  const savedAvatar = useAppStore((state) => state.groups[groupId]?.overview?.avatar);
  const [typedName, setTypedName] = useState<string | null>(null);
  const [picked, setPicked] = useState<Selection | null>(null);
  const selection = picked ?? selectionFromAvatar(savedAvatar);
  const name = typedName ?? savedName;
  const cleanName = name.trim();
  useAvatarPreview(selection);
  const sentName = useLastSent();

  const autosave = useAutosave<GroupEdit>(
    async (edit) => {
      if ("name" in edit) {
        try {
          await renameGroup(groupId, edit.name);
        } catch (error) {
          sentName.fail(edit.name, error);
          throw error;
        }
        sentName.settle(edit.name);
        setTypedName((current) => (current?.trim() === edit.name ? null : current));
        return;
      }
      await changeGroupPhoto(groupId, edit.avatar);
      setPicked((current) => (current === edit.picked ? null : current));
    },
    { target: groupId, unfinished: open && cleanName !== savedName, onScreen: open },
  );
  const nameState = autosave.stateOf("name");
  const pictureState = autosave.stateOf("picture");

  function finishName() {
    const untouched = cleanName === "" || cleanName === savedName;
    if (untouched && savedName === UNOPENED_GROUP_NAME) sentName.forget();
    const next = sentName.toSend(cleanName, savedName);
    if (next !== null) {
      sentName.remember(next);
      setTypedName(next);
      autosave.save("name", { name: next });
    } else if (untouched) setTypedName(null);
  }

  function choose(next: Selection) {
    const avatar = toAvatarUpdate(next);
    if (avatar === null) return;
    setPicked(next);
    autosave.save("picture", { avatar, picked: next });
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!next) finishName();
        onOpenChange(next);
      }}
    >
      <PopoverContent anchor={anchor} data-testid="group-avatar-editor">
        <PopoverTitle className="sr-only">Nome e foto</PopoverTitle>
        <div className="flex items-start gap-3">
          {selection.kind === "photo" && selection.previewUrl !== "" ? (
            <GroupAvatarImage name={name} src={selection.previewUrl} size="lg" eager />
          ) : (
            <GroupAvatar
              name={cleanName || savedName}
              avatar={selection.kind === "photo" ? savedAvatar : selection}
              groupId={groupId}
              size="lg"
            />
          )}
          <AutosaveField
            className="min-w-0 flex-1"
            label="Nome"
            htmlFor="group-name"
            state={nameState}
            messageId="group-name-message"
            onRetry={() => autosave.retry("name")}
          >
            <Input
              id="group-name"
              value={name}
              autoComplete="off"
              enterKeyHint="done"
              aria-invalid={nameState.status === "failed"}
              aria-describedby="group-name-message"
              onChange={(event) => {
                setTypedName(clipGroupName(event.target.value));
                if (nameState.status === "failed") sentName.reset();
                autosave.forget("name");
              }}
              onBlur={whenFocusLeaves(finishName)}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
            />
          </AutosaveField>
        </div>

        <AutosaveField label="Foto" state={pictureState} onRetry={() => autosave.retry("picture")}>
          <div className="grid gap-2">
            <EmojiChoice selection={selection} onChoose={(emoji) => choose({ kind: "emoji", emoji })} />
            <div className="flex flex-wrap gap-2">
              <label
                className={cn(
                  buttonVariants({ variant: "outline" }),
                  "relative flex-1 cursor-pointer focus-within:ring-2 focus-within:ring-ring",
                )}
              >
                <ImagePlus aria-hidden="true" />
                {selection.kind === "photo" ? "Trocar foto" : "Escolher foto"}
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) choose({ kind: "photo", file, previewUrl: URL.createObjectURL(file), photoId: null });
                    event.target.value = "";
                  }}
                />
              </label>
              {selection.kind !== "initials" && (
                <Button
                  variant="outline"
                  className="flex-1"
                  onClick={() => {
                    haptics.selectionChanged();
                    choose({ kind: "initials" });
                  }}
                >
                  Usar iniciais
                </Button>
              )}
            </div>
          </div>
        </AutosaveField>
      </PopoverContent>
    </Popover>
  );
}
