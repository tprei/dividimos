"use client";

import { useEffect, useEffectEvent, useState, type KeyboardEvent } from "react";
import { PROFILE_NAME_MAX, useProfileEditor } from "@/account/ui/profile/use-profile-editor";
import type { Me } from "@/people/domain/person";
import { AutosaveField, whenFocusLeaves } from "@/shared/ui/autosave-field";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

export interface ProfileEditFormProps {
  me: Me;
  onDone: () => void;
}

function leaveOnEnter(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key === "Enter") event.currentTarget.blur();
}

export function ProfileEditForm({ me, onDone }: ProfileEditFormProps) {
  const { name, handle, progress } = useProfileEditor(me);
  const [leaving, setLeaving] = useState(false);
  const done = leaving && progress === "settled";
  const leave = useEffectEvent(onDone);
  useEffect(() => {
    if (done) leave();
  }, [done]);

  return (
    <div className="grid gap-3">
      <AutosaveField
        label="Nome"
        htmlFor="profile-name"
        state={name.state}
        messageId="profile-name-message"
        onRetry={name.retry}
      >
        <Input
          id="profile-name"
          placeholder="Seu nome"
          value={name.value}
          maxLength={PROFILE_NAME_MAX}
          autoComplete="name"
          enterKeyHint="done"
          autoFocus
          aria-invalid={name.state.status === "failed"}
          aria-describedby="profile-name-message"
          onChange={(event) => {
            setLeaving(false);
            name.change(event.target.value);
          }}
          onBlur={whenFocusLeaves(name.finish)}
          onKeyDown={leaveOnEnter}
        />
      </AutosaveField>
      <AutosaveField
        label="Handle"
        htmlFor="profile-handle"
        state={handle.state}
        problem={handle.problem}
        hint={handle.hint}
        messageId="profile-handle-message"
        onRetry={handle.retry}
      >
        <div className="relative">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-base text-muted-foreground fine-only:text-sm"
          >
            @
          </span>
          <Input
            id="profile-handle"
            className="pl-8"
            placeholder="seu_usuario"
            value={handle.value}
            maxLength={30}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
            aria-invalid={handle.problem !== undefined}
            aria-describedby="profile-handle-message"
            onChange={(event) => {
              setLeaving(false);
              handle.change(event.target.value);
            }}
            onBlur={whenFocusLeaves(handle.finish)}
            onKeyDown={leaveOnEnter}
          />
        </div>
      </AutosaveField>
      <Button
        variant="secondary"
        className="justify-self-end"
        pending={leaving && progress === "waiting"}
        pendingLabel="Salvando…"
        onClick={() => {
          name.finish();
          handle.finish();
          setLeaving(true);
        }}
      >
        Pronto
      </Button>
    </div>
  );
}
