"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useLinkRecipient } from "@/account/ui/links/use-link-recipient";
import { claimGuest, previewGuestClaim, type GuestClaimPreviewOutcome } from "@/groups/application/claim-guest";
import { claimFragment } from "@/groups/domain/claim-link";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { haptics } from "@/shared/device/haptics";
import { RequestError, requestErrorMessage, type RequestErrorCode } from "@/shared/kernel/request-error";
import { Button } from "@/shared/ui/button";
import { InviteExit, InviteScreen, InviteScreenSkeleton } from "@/shared/ui/invite-screen";
import { InviteUnavailable } from "@/shared/ui/invite-unavailable";
import { Money } from "@/shared/ui/money";

const TAKEN: Partial<Record<RequestErrorCode, true>> = {
  already_claimed: true,
  guest_already_claimed: true,
  guest_claimed: true,
};

const CHANGED = "As contas mudaram agora. Confira de novo.";

type ReadyPreview = Extract<GuestClaimPreviewOutcome, { kind: "ready" }>;

interface ClaimAction {
  id: number;
  claiming?: boolean;
  signingIn?: boolean;
  error?: string;
  code?: RequestErrorCode;
}

/**
 * Names the guest's only bill, or the group once they are on several, because the link is for all of them. A guest with
 * no part in their only bill reads what they owe in the group.
 */
function inviteOf({ displayName, groupName, billCount, numbers }: ReadyPreview) {
  const name = <bdi>{displayName}</bdi>;
  if (billCount > 1 || numbers === null || numbers.shareCents === 0) {
    return {
      title: groupName,
      from: <>Convite pra {name}</>,
      body: <OwedInGroup billCount={billCount} owedCents={numbers?.owedCents ?? null} />,
    };
  }
  return {
    title: numbers.expenseTitle,
    from: (
      <>
        Convite pra {name}
        {groupName && (
          <>
            , do grupo <bdi>{groupName}</bdi>
          </>
        )}
      </>
    ),
    body: (
      <dl className="text-center">
        <dt className="text-sm text-muted-foreground">Sua parte</dt>
        <dd>
          <Money cents={numbers.shareCents} size="hero" className="max-[360px]:text-3xl" />
        </dd>
      </dl>
    ),
  };
}

/** `owedCents` is null while the link does not know it. */
function OwedInGroup({ billCount, owedCents }: { billCount: number; owedCents: number | null }) {
  const bills = billCount === 1 ? "1 conta" : `${billCount} contas`;
  if (owedCents === null) return <p className="text-center text-base font-semibold">{bills}</p>;
  return (
    <dl className="text-center">
      <dt className="text-sm text-muted-foreground">{owedCents === 0 ? bills : `Falta acertar em ${bills}`}</dt>
      <dd className="text-base font-semibold">
        {owedCents === 0 ? (
          "Tudo acertado"
        ) : (
          <Money cents={owedCents} size="hero" tone="negative" className="max-[360px]:text-3xl" />
        )}
      </dd>
    </dl>
  );
}

export function ClaimPageClient() {
  const router = useRouter();
  const { view, matches, verify, signIn, unlock } = useLinkRecipient({ kind: "claim" });
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ id: number; attempt: number; preview: GuestClaimPreviewOutcome } | null>(null);
  const [action, setAction] = useState<ClaimAction | null>(null);

  const recipient = view === "reopen" ? null : view;
  const credential = recipient?.link?.kind === "claim" ? recipient.link.credential : null;
  const preview: GuestClaimPreviewOutcome | null =
    recipient === null
      ? null
      : credential === null
        ? { kind: "invalid_link" }
        : result?.id === recipient.id && result.attempt === attempt
          ? result.preview
          : null;
  const current = action && action.id === recipient?.id ? action : null;

  useEffect(() => {
    if (!recipient || !credential) return;
    let active = true;
    void previewGuestClaim(claimFragment(credential))
      .catch((): GuestClaimPreviewOutcome => ({ kind: "unavailable" }))
      .then((preview) => {
        if (active && matches(recipient)) setResult({ id: recipient.id, attempt, preview });
      });
    return () => {
      active = false;
    };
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
      const ack = await claimGuest(credential, preview.shownAtSeq);
      if (!(await verify(recipient)) || !matches(recipient)) return;
      haptics.success();
      router.replace(preview.billCount > 1 ? `/app/groups/${ack.groupId}` : `/app/bill/${ack.expenseId}`);
    } catch (err) {
      if (err instanceof RequestError && err.code === "account_locked") {
        await unlock(recipient, (path) => router.replace(path));
        return;
      }
      if (!(await verify(recipient)) || !matches(recipient)) return;
      haptics.error();
      const code = err instanceof RequestError ? err.code : undefined;
      const changed = code === "stale_version";
      if (changed) setAttempt((count) => count + 1);
      setAction({ id: recipient.id, error: changed ? CHANGED : requestErrorMessage(err), code });
    }
  };

  if (view === "reopen")
    return <InviteUnavailable problem="reopen" signedIn={false} onBack={() => router.push("/app")} />;
  if (recipient === null) return <InviteScreenSkeleton ownCircle />;

  const signedIn = recipient.userId !== null;
  const onBack = signedIn ? () => router.push("/app") : undefined;
  if (preview === null) return <InviteScreenSkeleton onBack={onBack} ownCircle />;
  if (preview.kind === "not_found") return <InviteUnavailable problem="expired" signedIn={signedIn} onBack={onBack} />;
  if (preview.kind === "invalid_link")
    return <InviteUnavailable problem="incomplete" signedIn={signedIn} onBack={onBack} />;
  if (preview.kind === "unavailable") {
    return (
      <InviteScreen
        title="Não deu pra abrir o convite"
        from="Pode ser a conexão."
        actions={
          <Button size="lg" onClick={() => setAttempt((count) => count + 1)}>
            Tentar de novo
          </Button>
        }
        about={!signedIn}
        onBack={onBack}
      />
    );
  }
  if (preview.kind === "already_claimed" || (current?.code && TAKEN[current.code])) {
    return (
      <InviteScreen
        title="Essa parte já foi confirmada"
        from="Se foi você, ela está nas suas contas."
        actions={<InviteExit signedIn={signedIn} />}
        about={!signedIn}
        onBack={onBack}
      />
    );
  }

  const { title, from, body } = inviteOf(preview);
  return (
    <InviteScreen
      face={<GuestAvatar id={preview.guestId} name={preview.displayName} size="lg" lit className="size-26" />}
      ownCircle
      title={title}
      from={from}
      error={current?.error}
      actions={
        <Button
          size="lg"
          onClick={signedIn ? handleClaim : handleSignIn}
          pending={current?.claiming || current?.signingIn}
          pendingLabel={signedIn ? "Confirmando…" : "Entrando…"}
        >
          {signedIn ? "Confirmar minha parte" : "Entrar pra confirmar"}
        </Button>
      }
      about={!signedIn}
      onBack={onBack}
    >
      {body}
    </InviteScreen>
  );
}
