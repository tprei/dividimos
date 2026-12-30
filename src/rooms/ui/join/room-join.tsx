"use client";

import { type FormEvent, useId, useState } from "react";
import type { RoomBillName } from "@/rooms/domain/room-number";
import { haptics } from "@/shared/device/haptics";
import { useBackHandler } from "@/shared/device/use-back-handler";
import { useUnsavedWarning } from "@/shared/device/use-unsaved-warning";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { InviteScreen } from "@/shared/ui/invite-screen";
import { Label } from "@/shared/ui/label";
import { Miniature } from "@/shared/ui/miniature";
import { Skeleton } from "@/shared/ui/skeleton";
import { useConfirmation } from "@/shared/ui/use-confirmation";
import { roomJoinFirstName } from "./room-join-name";

export type RoomJoinIdentity =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "guest" }
  | { status: "account"; name: string | null };

interface RoomJoinProps {
  /** What a typed number led to. A wrong digit can lead to someone else's bill, so it is shown before joining. */
  bill?: RoomBillName | null;
  identity: RoomJoinIdentity;
  onRetryIdentity: () => void;
  pending: boolean;
  errorMessage?: string | null;
  onJoin: (displayName: string) => void;
  onBack?: () => void;
}

export function RoomJoin({
  bill = null,
  identity,
  onRetryIdentity,
  pending,
  errorMessage = null,
  onJoin,
  onBack,
}: RoomJoinProps) {
  const id = useId();
  const [displayName, setDisplayName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const dirty = displayName.trim().length > 0;
  const { confirm, confirmation } = useConfirmation();
  const leave = async () => {
    if (pending || (dirty && !(await confirm({ title: "Sair sem entrar na sala?", confirmLabel: "Sair" })))) return;
    onBack?.();
  };
  useBackHandler(Boolean(onBack) && dirty, leave);
  useUnsavedWarning(dirty);

  function join(name: string) {
    haptics.tap();
    onJoin(name);
  }

  function handleGuestSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = displayName.trim();
    if (normalized.length === 0 || normalized.length > 80) {
      setNameError("O nome precisa ter de 1 a 80 caracteres.");
      return;
    }
    setNameError(null);
    join(normalized);
  }

  const guest = identity.status === "guest";
  const firstName = identity.status === "account" ? roomJoinFirstName(identity.name) : null;

  return (
    <main className="h-full" aria-busy={pending || undefined}>
      <InviteScreen
        face={<Miniature kind="notinha" className="[--size:9rem] compact:[--size:6rem]" />}
        title={bill?.title ?? "Te chamaram pra dividir uma conta"}
        from={
          bill ? `${bill.host} te chamou pra dividir essa conta.` : "Cada um marca o que consumiu, no próprio celular."
        }
        error={identity.status === "error" ? identity.message : errorMessage}
        about={guest}
        onBack={onBack && (!guest || bill) ? () => void leave() : undefined}
        actions={
          <>
            {identity.status === "loading" && (
              <div role="status" aria-label="Vendo se você já tem conta…">
                <Skeleton className="h-11 w-full rounded-panel" />
              </div>
            )}
            {identity.status === "error" && (
              <Button size="lg" onClick={onRetryIdentity}>
                Tentar novamente
              </Button>
            )}
            {(guest || identity.status === "account") && (
              <Button
                size="lg"
                type={guest ? "submit" : "button"}
                form={guest ? id : undefined}
                aria-label="Entrar na sala"
                pending={pending}
                pendingLabel="Entrando…"
                onClick={guest ? undefined : () => join("")}
              >
                <span className="truncate">{firstName ? `Entrar como ${firstName}` : "Entrar na sala"}</span>
              </Button>
            )}
            {guest && <p className="text-center text-sm text-muted-foreground">Não precisa criar conta.</p>}
            {identity.status === "account" && (
              <p className="text-center text-sm text-pretty text-muted-foreground">
                Quando a conta for registrada, você entra no grupo dela.
              </p>
            )}
          </>
        }
      >
        {guest && (
          <form id={id} noValidate onSubmit={handleGuestSubmit} className="space-y-2">
            <Label htmlFor={`${id}-name`}>Seu nome</Label>
            <Input
              id={`${id}-name`}
              placeholder="Como te chamam?"
              value={displayName}
              maxLength={80}
              autoComplete="name"
              disabled={pending}
              aria-invalid={nameError !== null}
              aria-describedby={nameError ? `${id}-error` : undefined}
              onChange={(event) => {
                setDisplayName(event.target.value);
                setNameError(null);
              }}
            />
            {nameError && (
              <p id={`${id}-error`} role="alert" className="text-sm text-destructive-text">
                {nameError}
              </p>
            )}
          </form>
        )}
      </InviteScreen>
      {confirmation}
    </main>
  );
}
