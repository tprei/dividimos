"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useLinkRecipient } from "@/account/ui/links/use-link-recipient";
import { openInviteCapsule } from "@/groups/application/group-profile";
import { joinByLink } from "@/groups/application/join-by-link";
import { inviteLinkCredentials } from "@/groups/infrastructure/invite-credentials";
import type { InviteProfileV1 } from "@/groups/domain/group-profile";
import type { InvitePreview } from "@/groups/domain/invitation";
import { GroupAvatar, GroupAvatarImage } from "@/groups/ui/profile/group-avatar";
import { haptics } from "@/shared/device/haptics";
import { RequestError, requestErrorMessage, type RequestErrorCode } from "@/shared/kernel/request-error";
import { Button } from "@/shared/ui/button";
import { InviteExit, InviteFace, InviteScreen, InviteScreenSkeleton } from "@/shared/ui/invite-screen";
import { InviteUnavailable } from "@/shared/ui/invite-unavailable";

interface JoinActionsProps {
  token: string;
  userId: string | null;
  preview: InvitePreview | null;
}

interface JoinResult {
  id: number;
  joining?: boolean;
  signingIn?: boolean;
  error?: string;
  code?: RequestErrorCode;
  existingGroupId?: string;
}

function InvitedGroupFace({ profile, groupId }: { profile: InviteProfileV1; groupId: string }) {
  return (
    <InviteFace shape="group">
      {profile.avatar.kind === "photo" ? (
        <GroupAvatarImage
          name={profile.name}
          src={`data:image/jpeg;base64,${profile.avatar.jpeg.replaceAll("-", "+").replaceAll("_", "/")}`}
          size="xl"
          eager
        />
      ) : (
        <GroupAvatar name={profile.name} groupId={groupId} avatar={profile.avatar} size="xl" />
      )}
    </InviteFace>
  );
}

function failedJoin(id: number, error: unknown): JoinResult {
  const code = error instanceof RequestError ? error.code : undefined;
  const message = code === "member_excluded" ? "Você não pode entrar nesse grupo." : requestErrorMessage(error);
  return { id, error: message, code };
}

export function JoinActions({ token, userId, preview }: JoinActionsProps) {
  const router = useRouter();
  const { view, matches, verify, signIn } = useLinkRecipient({ kind: "invite", token }, userId);
  const [result, setResult] = useState<JoinResult | null>(null);
  const [opened, setOpened] = useState<{
    id: number;
    preview: InvitePreview;
    profile: InviteProfileV1 | null;
  } | null>(null);

  const linkKey = view !== null && view !== "reopen" && view.link?.kind === "invite" ? view.link.linkKey : null;
  useEffect(() => {
    if (
      view === null ||
      view === "reopen" ||
      linkKey === null ||
      !preview?.valid ||
      preview.groupId === null ||
      preview.profilePreview === null
    )
      return;
    const { groupId, profilePreview: wire } = preview;
    let active = true;
    const accept = (profile: InviteProfileV1 | null) => {
      if (active && matches(view)) setOpened({ id: view.id, preview, profile });
    };
    void inviteLinkCredentials(token, linkKey)
      .then(({ key }) => openInviteCapsule({ groupId, linkKey: key, wire }))
      .then(accept, () => accept(null));
    return () => {
      active = false;
    };
  }, [view, token, linkKey, preview, matches]);

  const signedIn = userId !== null;
  const onBack = signedIn ? () => router.push("/app") : undefined;
  if (!preview?.valid || preview.groupId === null || preview.profilePreview === null) {
    return <InviteUnavailable problem="expired" signedIn={signedIn} onBack={onBack} />;
  }
  if (view === "reopen") return <InviteUnavailable problem="reopen" signedIn={signedIn} onBack={onBack} />;
  if (view === null) return <InviteScreenSkeleton about={!signedIn} onBack={onBack} />;
  if (linkKey === null) return <InviteUnavailable problem="incomplete" signedIn={signedIn} onBack={onBack} />;
  if (opened?.id !== view.id || opened.preview !== preview)
    return <InviteScreenSkeleton about={!signedIn} onBack={onBack} />;
  if (opened.profile === null) return <InviteUnavailable problem="unreadable" signedIn={signedIn} onBack={onBack} />;

  const current = result?.id === view.id ? result : null;
  if (current?.code === "invalid_link")
    return <InviteUnavailable problem="expired" signedIn={signedIn} onBack={onBack} />;

  const existingGroupId = current?.existingGroupId;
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
      const ack = await joinByLink(token, {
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
      setResult(failedJoin(view.id, error));
    }
  };

  return (
    <InviteScreen
      face={<InvitedGroupFace profile={opened.profile} groupId={preview.groupId} />}
      title={opened.profile.name}
      from={
        preview.creatorName ? (
          <>
            <bdi>{preview.creatorName}</bdi> te convidou pro grupo.
          </>
        ) : (
          "Te convidaram pro grupo."
        )
      }
      status={existingGroupId && "Você já faz parte deste grupo."}
      error={current?.error}
      actions={
        current?.code === "member_excluded" ? (
          <InviteExit signedIn={signedIn} />
        ) : (
          <Button
            size="lg"
            onClick={handleJoin}
            pending={current?.joining || current?.signingIn}
            pendingLabel={existingGroupId ? "Abrindo grupo…" : "Entrando…"}
          >
            {existingGroupId ? "Abrir grupo" : "Entrar no grupo"}
          </Button>
        )
      }
      about={!signedIn}
      onBack={onBack}
    />
  );
}
