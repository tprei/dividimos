"use client";

import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  LogIn,
  Receipt,
  UserCheck,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { AmountHeroCard } from "@/components/shared/amount-hero-card";
import { useLinkRecipient } from "@/hooks/use-link-recipient";
import { claimGuest } from "@/lib/sync/mutations-group";
import { ledgerErrorMessage } from "@/lib/sync/errors";
import { previewGuestClaim, type ClaimPreview } from "./claim-preview-actions";
import { GuestAvatar } from "@/components/shared/guest-avatar";
import { haptics } from "@/hooks/use-haptics";

export function ClaimPageClient() {
  const router = useRouter();
  const { view, matches, verify, signIn } = useLinkRecipient({ kind: "claim" });
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ id: number; attempt: number; preview: ClaimPreview } | null>(null);
  const [action, setAction] = useState<{ id: number; claiming?: boolean; error?: string } | null>(null);

  const recipient = view === "reopen" ? null : view;
  const credential = recipient?.link?.kind === "claim" ? recipient.link.credential : null;
  const preview: ClaimPreview | null = recipient === null ? null : credential === null ? { kind: "not_found" }
    : result?.id === recipient.id && result.attempt === attempt ? result.preview : null;
  const { claiming, error: claimError } = action && action.id === recipient?.id ? action : {};

  useEffect(() => {
    if (!recipient || !credential) return;
    let active = true;
    void previewGuestClaim(credential.token).catch((): ClaimPreview => ({ kind: "unavailable" })).then((preview) => {
      if (active && matches(recipient)) setResult({ id: recipient.id, attempt, preview });
    });
    return () => { active = false; };
  }, [recipient, credential, matches, attempt]);

  const handleSignIn = async () => {
    if (!recipient || !credential) return;
    await signIn(recipient, (path) => router.replace(path));
  };

  const handleClaim = async () => {
    if (!recipient || !credential || preview?.kind !== "ready" || recipient.userId === null
        || !(await verify(recipient)) || !matches(recipient)) return;
    setAction({ id: recipient.id, claiming: true });
    try {
      const ack = await claimGuest(credential, { keyring: preview, isCurrent: () => matches(recipient) });
      if (!(await verify(recipient)) || !matches(recipient)) return;
      haptics.success();
      router.replace(`/app/bill/${ack.expenseId}`);
    } catch (err) {
      if (!(await verify(recipient)) || !matches(recipient)) return;
      haptics.error();
      setAction({ id: recipient.id, error: ledgerErrorMessage(err) });
    }
  };

  return (
    <div className="mx-auto flex min-h-[80vh] max-w-lg flex-col justify-center px-4 py-6">
      {view === "reopen" ? (
        <p role="alert" className="text-center text-sm text-destructive-text">Reabra o link do convite.</p>
      ) : preview === null ? (
        <div className="flex flex-col items-center text-center">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          <p className="mt-3 text-sm text-muted-foreground">
            Carregando convite…
          </p>
        </div>
      ) : preview.kind === "not_found" ? (
        <div className="flex flex-col items-center rounded-2xl border bg-card p-8 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-muted">
            <AlertCircle className="h-6 w-6 text-muted-foreground" />
          </div>
          <h1 className="mt-4 text-lg font-bold">Convite inválido</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            O link do convite é inválido ou expirou.
          </p>
        </div>
      ) : preview.kind === "unavailable" ? (
        <div className="flex flex-col items-center rounded-2xl border bg-card p-8 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-muted">
            <AlertCircle className="h-6 w-6 text-muted-foreground" />
          </div>
          <h1 className="mt-4 text-lg font-bold">Não deu pra abrir o convite</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Tente de novo em alguns instantes.
          </p>
          <Button className="mt-5 w-full" size="lg" onClick={() => setAttempt((count) => count + 1)}>
            Tentar de novo
          </Button>
        </div>
      ) : preview.kind === "sign_in_required" ? (
        <div className="flex flex-col items-center rounded-2xl border bg-card p-8 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
            <LogIn className="h-6 w-6 text-primary-text" />
          </div>
          <h1 className="mt-4 text-lg font-bold">Entre para confirmar</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {recipient?.userId === null ? "Você precisa entrar na sua conta para participar desta conta." : "Reabra o link do convite."}
          </p>
          {recipient?.userId === null && (
            <Button className="mt-5 w-full gap-2" size="lg" onClick={handleSignIn}>
              <LogIn className="h-4 w-4" />
              Entrar
            </Button>
          )}
        </div>
      ) : preview.kind === "already_claimed" ? (
        <div className="flex flex-col items-center rounded-2xl border bg-card p-8 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-success/15">
            <CheckCircle2 className="h-6 w-6 text-success" />
          </div>
          <h1 className="mt-4 text-lg font-bold">Convite já utilizado</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Este convite já foi confirmado.
          </p>
        </div>
      ) : (
        <>
          <AmountHeroCard
            label="Sua parte na conta"
            cents={preview.shareCents}
            eyebrow={<><Receipt className="size-4 shrink-0" aria-hidden="true" /><span className="truncate">{preview.expenseTitle}</span></>}
          />

          <div className="mt-6 rounded-2xl border border-border bg-card p-5">
            <div className="flex min-w-0 items-center gap-3">
              <GuestAvatar id={preview.guestId} name={preview.displayName} />
              <div className="min-w-0">
                <h1 className="break-words text-xl font-bold">{preview.displayName}</h1>
                <p className="truncate text-sm text-muted-foreground" title={preview.groupName}>{preview.groupName}</p>
              </div>
            </div>
            <p className="mt-4 text-base text-muted-foreground">Essa parte da conta vai ficar no seu perfil.</p>
          </div>

          <div className="mt-5 space-y-3">
            <Button
              className="w-full gap-2"
              size="lg"
              onClick={recipient?.userId === null ? handleSignIn : handleClaim}
              disabled={claiming}
            >
              {claiming ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : recipient?.userId === null ? (
                <LogIn className="h-4 w-4" />
              ) : (
                <UserCheck className="h-4 w-4" />
              )}
              {recipient?.userId === null ? "Entrar" : claiming ? "Confirmando…" : "Confirmar participação"}
            </Button>
            {claimError && (
              <p role="alert" className="text-center text-sm text-destructive-text">{claimError}</p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
