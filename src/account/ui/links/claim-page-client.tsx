"use client";

import { AlertCircle, CheckCircle2, LogIn, Receipt, UserCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/shared/ui/button";
import { AmountHeroCard } from "@/shared/ui/amount-hero-card";
import { useLinkRecipient } from "@/account/ui/links/use-link-recipient";
import { claimGuest } from "@/groups/application/claim-guest";
import { ledgerErrorMessage } from "@/shared/kernel/request-error";
import { claimFragment } from "@/groups/domain/claim-link";
import { previewGuestClaim, type GuestClaimPreviewOutcome } from "@/groups/application/claim-guest";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { haptics } from "@/shared/device/haptics";
import { Skeleton } from "@/shared/ui/skeleton";

export function ClaimPageClient() {
  const router = useRouter();
  const { view, matches, verify, signIn } = useLinkRecipient({ kind: "claim" });
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ id: number; attempt: number; preview: GuestClaimPreviewOutcome } | null>(null);
  const [action, setAction] = useState<{ id: number; claiming?: boolean; signingIn?: boolean; error?: string } | null>(null);

  const recipient = view === "reopen" ? null : view;
  const credential = recipient?.link?.kind === "claim" ? recipient.link.credential : null;
  const preview: GuestClaimPreviewOutcome | null = recipient === null ? null : credential === null ? { kind: "not_found" }
    : result?.id === recipient.id && result.attempt === attempt ? result.preview : null;
  const { claiming, signingIn, error: claimError } = action && action.id === recipient?.id ? action : {};

  useEffect(() => {
    if (!recipient || !credential) return;
    let active = true;
    void previewGuestClaim(claimFragment(credential)).catch((): GuestClaimPreviewOutcome => ({ kind: "unavailable" })).then((preview) => {
      if (active && matches(recipient)) setResult({ id: recipient.id, attempt, preview });
    });
    return () => { active = false; };
  }, [recipient, credential, matches, attempt]);

  const handleSignIn = async () => {
    if (!recipient || !credential) return;
    setAction({ id: recipient.id, signingIn: true });
    await signIn(recipient, (path) => router.replace(path));
  };

  const handleClaim = async () => {
    if (!recipient || !credential || preview?.kind !== "ready" || recipient.userId === null) return;
    setAction({ id: recipient.id, claiming: true });
    if (!(await verify(recipient)) || !matches(recipient)) return;
    try {
      const ack = await claimGuest(credential);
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
    <div className="mx-auto flex min-h-[80svh] max-w-lg flex-col justify-center px-4 py-6">
      {view === "reopen" ? (
        <p role="alert" className="text-center text-sm text-destructive-text">Reabra o link do convite.</p>
      ) : preview === null ? (
        <div role="status" aria-label="Carregando convite…" className="flex flex-col">
          <div className="flex flex-col items-center gap-3 py-2">
            <Skeleton variant="shimmer" className="h-4 w-36" />
            <Skeleton variant="shimmer" className="h-10 w-44 max-w-full" />
            <Skeleton variant="shimmer" className="h-4 w-40 max-w-full" />
          </div>
          <div className="mt-6 rounded-2xl border border-border bg-card p-5">
            <div className="flex min-w-0 items-center gap-3">
              <Skeleton variant="shimmer" className="size-10 shrink-0 rounded-full" />
              <div className="min-w-0 flex-1 space-y-2">
                <Skeleton variant="shimmer" className="h-6 w-40 max-w-full" />
                <Skeleton variant="shimmer" className="h-4 w-28 max-w-full" />
              </div>
            </div>
            <Skeleton variant="shimmer" className="mt-4 h-5 w-full" />
          </div>
          <Skeleton variant="shimmer" className="mt-5 h-11 w-full" />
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
      ) : preview.kind === "invalid_link" ? (
        <div className="flex flex-col items-center rounded-2xl border bg-card p-8 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-muted">
            <AlertCircle className="h-6 w-6 text-muted-foreground" />
          </div>
          <h1 className="mt-4 text-lg font-bold">Convite inválido</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Esse link está incompleto. Peça o link completo a quem te convidou.
          </p>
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
                <h1 dir="auto" className="text-xl font-bold wrap-anywhere">{preview.displayName}</h1>
                {preview.groupName && (
                  <p dir="auto" className="text-sm text-muted-foreground wrap-anywhere">{preview.groupName}</p>
                )}
              </div>
            </div>
            <p className="mt-4 text-base text-muted-foreground">Essa parte da conta vai ficar no seu perfil.</p>
          </div>

          <div className="mt-5 space-y-3">
            <Button
              className="w-full gap-2"
              size="lg"
              onClick={recipient?.userId === null ? handleSignIn : handleClaim}
              pending={claiming || signingIn}
              pendingLabel={signingIn ? "Entrando…" : "Confirmando…"}
            >
              {recipient?.userId === null ? <LogIn className="h-4 w-4" /> : <UserCheck className="h-4 w-4" />}
              {recipient?.userId === null ? "Entrar" : "Confirmar participação"}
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
