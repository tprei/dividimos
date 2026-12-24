"use client";

import { CircleAlert, LogIn, UserPlus, UsersRound } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { GroupAvatar, GroupAvatarImage } from "@/groups/ui/profile/group-avatar";
import { Skeleton } from "@/shared/ui/skeleton";
import { Button } from "@/shared/ui/button";
import { buttonVariants } from "@/shared/ui/button-variants";
import { cn } from "@/shared/ui/cn";
import { useLinkRecipient } from "@/account/ui/links/use-link-recipient";
import { joinViaLink } from "@/groups/application/join-by-link";
import { openInviteCapsule } from "@/groups/application/group-profile";
import { ledgerErrorMessage } from "@/shared/kernel/request-error";
import { haptics } from "@/shared/device/haptics";
import { fromBase64Url } from "@/shared/kernel/bytes";
import type { InviteProfileV1 } from "@/groups/infrastructure/group-profile-format";
import type { InvitePreview } from "@/groups/domain/invitation";
import { INVALID_INVITE_MESSAGE } from "./invite-preview";

interface JoinActionsProps {
  token: string;
  userId: string | null;
  preview: InvitePreview | null;
}

function InviteHeader({
  title,
  identity,
  unavailable = false,
  children,
}: {
  title: string;
  identity?: { profile: InviteProfileV1; groupId: string };
  unavailable?: boolean;
  children: ReactNode;
}) {
  return (
    <header role={unavailable ? "alert" : undefined} className="flex w-full min-w-0 flex-col items-center text-center">
      <div aria-hidden="true">
        {identity ? (
          identity.profile.avatar.kind === "photo" ? (
            <GroupAvatarImage
              name={identity.profile.name}
              src={`data:image/jpeg;base64,${identity.profile.avatar.jpeg.replaceAll("-", "+").replaceAll("_", "/")}`}
              size="lg"
              eager
            />
          ) : (
            <GroupAvatar name={identity.profile.name} groupId={identity.groupId} avatar={identity.profile.avatar} size="lg" />
          )
        ) : (
          <div className="grid size-14 place-items-center rounded-group-mark bg-muted text-muted-foreground">
            {unavailable ? <CircleAlert className="size-6" /> : <UsersRound className="size-6" />}
          </div>
        )}
      </div>
      <h1 dir="auto" className="mt-4 max-w-full text-2xl font-bold wrap-anywhere text-balance">{title}</h1>
      {children && <p className="mt-2 max-w-full text-base text-muted-foreground wrap-anywhere">{children}</p>}
    </header>
  );
}

function LoadingInvite() {
  return (
    <div role="status" aria-label="Abrindo convite…" className="flex w-full min-w-0 flex-col items-center">
      <Skeleton variant="shimmer" className="size-14 rounded-group-mark" />
      <Skeleton variant="shimmer" className="mt-4 h-8 w-48 max-w-full" />
      <Skeleton variant="shimmer" className="mt-2 h-4 w-40 max-w-full" />
    </div>
  );
}

function InvalidInvite({ userId, unopened = false }: { userId: string | null; unopened?: boolean }) {
  return (
    <div className="w-full">
      <InviteHeader title={unopened ? "Não deu pra abrir o convite" : INVALID_INVITE_MESSAGE} unavailable>
        Peça um novo link a quem te convidou.
      </InviteHeader>
      <Link href={userId ? "/app" : "/auth"} className={cn(buttonVariants({ size: "lg" }), "mt-6 w-full")}>
        {userId ? "Ir para o início" : "Entrar no Dividimos"}
      </Link>
    </div>
  );
}

export function JoinActions({ token, userId, preview }: JoinActionsProps) {
  const router = useRouter();
  const { view, matches, verify, signIn } = useLinkRecipient({ kind: "invite", token }, userId);
  const [result, setResult] = useState<{
    id: number;
    joining?: boolean;
    signingIn?: boolean;
    error?: string;
    existingGroupId?: string;
  } | null>(null);
  const [opened, setOpened] = useState<{
    id: number;
    preview: InvitePreview;
    profile: InviteProfileV1 | null;
  } | null>(null);

  const linkKey = view !== null && view !== "reopen" && view.link?.kind === "invite" ? view.link.linkKey : null;
  useEffect(() => {
    if (view === null || view === "reopen" || linkKey === null || !preview?.valid || preview.groupId === null || preview.profilePreview === null) return;
    let active = true;
    const accept = (profile: InviteProfileV1 | null) => {
      if (active && matches(view)) setOpened({ id: view.id, preview, profile });
    };
    void openInviteCapsule({
      groupId: preview.groupId,
      linkKey: fromBase64Url(linkKey),
      wire: preview.profilePreview,
    }).then(accept, () => accept(null));
    return () => { active = false; };
  }, [view, linkKey, preview, matches]);

  if (!preview?.valid || preview.groupId === null || preview.profilePreview === null) return <InvalidInvite userId={userId} />;
  if (view === "reopen") {
    return (
      <InviteHeader title="Convite para um grupo" unavailable>
        Reabra o link do convite.
      </InviteHeader>
    );
  }
  if (view === null) return <LoadingInvite />;
  if (linkKey === null) {
    return (
      <InviteHeader title="Convite para um grupo" unavailable>
        Esse link está incompleto. Peça o link completo a quem te convidou.
      </InviteHeader>
    );
  }
  if (opened?.id !== view.id || opened.preview !== preview) return <LoadingInvite />;
  if (opened.profile === null) return <InvalidInvite userId={view.userId} unopened />;

  const { joining, signingIn, error, existingGroupId } = result?.id === view.id ? result : {};
  const handleJoin = async () => {
    if (view.userId === null) {
      setResult({ id: view.id, signingIn: true });
      await signIn(view, (path) => router.push(path));
      return;
    }
    setResult({ id: view.id, joining: true, existingGroupId });
    if (!(await verify(view)) || !matches(view)) return;
    if (existingGroupId) {
      router.push(`/app/groups/${existingGroupId}`);
      return;
    }
    try {
      const ack = await joinViaLink(token, {
        linkKey,
        preview,
        isCurrent: () => matches(view),
      });
      if (!(await verify(view)) || !matches(view)) return;
      haptics.success();
      if (ack.eventId === null) setResult({ id: view.id, existingGroupId: ack.groupId });
      else router.push(`/app/groups/${ack.groupId}`);
    } catch (error) {
      if (!(await verify(view)) || !matches(view)) return;
      haptics.error();
      setResult({ id: view.id, error: ledgerErrorMessage(error) });
    }
  };

  return (
    <>
      <InviteHeader title={opened.profile.name} identity={{ profile: opened.profile, groupId: preview.groupId }}>
        {preview.creatorName && <>Convite de <bdi>{preview.creatorName}</bdi></>}
      </InviteHeader>
      <div className="mt-6 w-full space-y-3">
        {existingGroupId && <p role="status" className="text-sm text-muted-foreground">Você já faz parte deste grupo.</p>}
        <Button
          className="w-full gap-2"
          size="lg"
          onClick={handleJoin}
          pending={joining || signingIn}
          pendingLabel={existingGroupId ? "Abrindo grupo…" : "Entrando…"}
        >
          {view.userId === null ? <LogIn className="h-4 w-4" /> : <UserPlus className="h-4 w-4" />}
          {existingGroupId ? "Abrir grupo" : "Entrar no grupo"}
        </Button>
        {error && (
          <p role="alert" className="text-center text-sm text-destructive-text">{error}</p>
        )}
      </div>
    </>
  );
}
