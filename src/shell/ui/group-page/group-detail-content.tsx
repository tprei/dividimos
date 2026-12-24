"use client";

import { AnimatePresence, LayoutGroup } from "framer-motion";
import { GroupAvatar } from "@/groups/ui/profile/group-avatar";
import { GroupProfileView } from "@/shell/ui/group-page/group-profile-view";
import { GroupUnavailable } from "@/groups/ui/group-unavailable";
import { PullReveal } from "@/shared/ui/pull-reveal";
import { SyncErrorState } from "@/shared/ui/sync-error-state";
import { ViewLayer, viewLayerVariants } from "@/shared/ui/view-layer";
import { fade } from "@/shared/ui/animations";
import { canInviteToGroup } from "@/groups/domain/group-policy";
import { acceptedMembers, memberOf } from "@/groups/domain/membership";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { GroupDetailMain } from "@/shell/ui/group-page/group-detail-main";
import { GroupDetailPending } from "@/shell/ui/group-page/group-detail-pending";
import { GroupDetailSkeleton } from "@/shell/ui/group-page/group-detail-skeleton";
import { useGroupDetail } from "@/shell/ui/group-page/use-group-detail";

const MAIN_HINT = { idle: "Puxe para ver o grupo", armed: "Solte para ver o grupo" };
const PROFILE_HINT = { idle: "Puxe para voltar", armed: "Solte para voltar" };

export function GroupDetailContent({ groupId }: { groupId: string }) {
  const screen = useGroupDetail(groupId);
  const {
    router,
    hydrated,
    snapshot,
    loadError,
    read,
    retry,
    retrying,
    retryFailure,
    meId,
    view,
    openProfile,
    closeProfile,
    reduced,
    keyboardOpen,
    showInvitePanel,
    showInviteModal,
    tab,
    setTab,
    departedRef,
    screenRef,
    accept,
    decline,
    pendingGroupId,
    inviteAction,
    answerInvite,
    declineDialog,
  } = screen;

  const readPending = read.status === "idle" || read.status === "loading";
  const failure = read.status === "error" ? requestErrorMessage(new RequestError(read.code)) : retryFailure;
  if (!hydrated || (!snapshot && !loadError && readPending && !retrying)) {
    return <GroupDetailSkeleton />;
  }

  // A failed read must not claim the group was deleted.
  if (!snapshot && !loadError && failure !== null) {
    return (
      <div className="mx-auto max-w-lg px-4 py-6">
        <SyncErrorState message={failure} onRetry={() => retry(failure)} retrying={retrying} />
      </div>
    );
  }

  if (loadError || !snapshot) {
    return <GroupUnavailable />;
  }

  const members = snapshot.members;
  const myMember = memberOf(members, meId);
  const isPending = myMember?.status === "invited";
  const inviter = memberOf(members, myMember?.invitedBy ?? snapshot.group.creatorId);
  const inviterName = inviter?.user.name ?? "Alguém";
  const groupAvatar = (
    <GroupAvatar
      name={snapshot.group.name}
      avatar={snapshot.overview?.avatar}
      groupId={groupId}
      size="sm"
      eager
    />
  );

  if (isPending) {
    return (
      <GroupDetailPending
        groupName={snapshot.group.name}
        groupAvatar={groupAvatar}
        inviterName={inviterName}
        busy={pendingGroupId === groupId}
        action={inviteAction}
        onBack={() => router.push("/app/groups")}
        onAccept={() => void answerInvite("accept", () => accept(groupId))}
        onDecline={() => void answerInvite("decline", () => decline(groupId, {
          alwaysConfirm: true,
          onDeclined: () => router.replace("/app/groups"),
        }))}
        declineDialog={declineDialog}
      />
    );
  }

  const accepted = acceptedMembers(members);
  const isAcceptedMember = accepted.some((m) => m.userId === meId);
  const canInvite = canInviteToGroup(snapshot, meId);
  const invitePanelOpen = showInvitePanel && canInvite && tab === "membros" && view === "main";
  const gestureEnabled = !keyboardOpen && !showInviteModal && !invitePanelOpen;

  return (
    <PullReveal
      ref={screenRef}
      enabled={gestureEnabled}
      hint={view === "profile" ? PROFILE_HINT : MAIN_HINT}
      onPull={view === "profile" ? closeProfile : openProfile}
    >
      <LayoutGroup>
        <AnimatePresence mode="popLayout" initial={false}>
          {view === "profile" ? (
            <ViewLayer key="profile" variants={reduced ? fade : viewLayerVariants} initial="hidden" animate="visible" exit="exit">
              <GroupProfileView
                groupId={groupId}
                meId={meId}
                snapshot={snapshot}
                onClose={closeProfile}
                onDepart={() => { departedRef.current = true; }}
                onShowMembers={() => { setTab("membros"); closeProfile(); }}
                onShowBalances={() => { setTab("saldos"); closeProfile(); }}
              />
            </ViewLayer>
          ) : (
            <ViewLayer
              key="main"
              variants={reduced ? fade : viewLayerVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="mx-auto max-w-lg px-4 pb-6 md:max-w-2xl [&>header]:px-0 [&>header_h1]:line-clamp-2"
            >
              <GroupDetailMain
                groupId={groupId}
                screen={screen}
                snapshot={snapshot}
                groupAvatar={groupAvatar}
                isAcceptedMember={isAcceptedMember}
                canInvite={canInvite}
              />
            </ViewLayer>
          )}
        </AnimatePresence>
      </LayoutGroup>
    </PullReveal>
  );
}
