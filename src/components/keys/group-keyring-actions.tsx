"use client";

import { Fragment, useEffect } from "react";
import toast from "react-hot-toast";
import { ChatRailRow } from "@/components/chat/chat-rail-row";
import { ReshareRequestCard } from "@/components/keys/reshare-request-card";
import { SecurityCodeChangedNotice } from "@/components/keys/security-code-changed-notice";
import { displayNames } from "@/lib/people";
import { getAuthGeneration } from "@/lib/sync/client";
import { LedgerError, ledgerErrorMessage, logSyncFailure } from "@/lib/sync/errors";
import { approvedIdentityOf, refreshKeyringIdentities, releaseReshare } from "@/lib/sync/keyring";
import { selectGroup } from "@/stores/app-selectors";
import { useAppStore } from "@/stores/app-store";
import { type ReshareCard, reshareCardsOf, useKeyStore } from "@/stores/key-store";

interface GroupKeyringActionsProps {
  groupId: string;
  variant: "group" | "chat" | "bell";
  limit?: number;
}

const CONTAINER_CLASS: Record<GroupKeyringActionsProps["variant"], string> = {
  group: "mt-5 space-y-2",
  chat: "space-y-2 px-4 pt-3",
  bell: "space-y-2",
};

export function GroupKeyringActions({ groupId, variant, limit }: GroupKeyringActionsProps): React.JSX.Element | null {
  const snapshot = useAppStore((state) => selectGroup(state, groupId));
  const account = useKeyStore((state) => state.account);
  const lockedGroupIds = useKeyStore((state) => state.lockedGroupIds);
  const pendingReshares = useKeyStore((state) => state.pendingReshares);
  const reshareActions = useKeyStore((state) => state.reshareActions);
  const changedIdentities = useKeyStore((state) => state.changedIdentities);

  const members = snapshot?.members ?? [];
  const accepted = members.filter((member) => member.status === "accepted");
  const viewerId = account?.userId;
  const eligible =
    viewerId !== undefined &&
    !lockedGroupIds.includes(groupId) &&
    accepted.some((member) => member.userId === viewerId);
  const memberKey = accepted.map((member) => member.userId).sort().join(",");
  const pendingKey = (pendingReshares[groupId] ?? [])
    .map((entry) => `${entry.userId}:${entry.generation}`)
    .sort()
    .join(",");

  useEffect(() => {
    if (!eligible || (variant === "bell" && pendingKey === "")) return;
    const userIds = variant === "bell"
      ? pendingKey.split(",").map((entry) => entry.split(":")[0])
      : memberKey.split(",");
    refreshKeyringIdentities(userIds).catch((error: unknown) => {
      logSyncFailure("[keyring] refreshing shared contacts failed:", error);
    });
  }, [eligible, memberKey, pendingKey, variant]);

  if (!eligible) return null;

  const names = displayNames(members.map((member) => member.user), { style: "short" });
  const reshares = reshareCardsOf(groupId, snapshot, viewerId, { lockedGroupIds, pendingReshares, reshareActions });
  const changedKeys = new Set(
    reshares
      .filter(({ target }) => changedIdentities[target.userId]?.generation === target.generation)
      .map(({ key }) => key),
  );
  const shown =
    variant === "bell"
      ? reshares.filter((card) => reshareActions[card.key] !== "done").slice(0, limit)
      : reshares;
  const notices =
    variant === "bell"
      ? []
      : accepted.filter(
          (member) =>
            member.userId !== viewerId &&
            changedIdentities[member.userId] !== undefined &&
            !reshares.some(
              (card) => card.member.userId === member.userId && changedKeys.has(card.key),
            ),
        );

  async function release({ key, target }: ReshareCard) {
    const auth = getAuthGeneration();
    try {
      let identity = approvedIdentityOf(key);
      if (identity === null) {
        const views = await refreshKeyringIdentities([target.userId]);
        const state = useKeyStore.getState();
        const action = state.reshareActions[key];
        const pending = state.pendingReshares[target.groupId]?.some(
          ({ userId, generation }) => userId === target.userId && generation === target.generation,
        );
        if (state.account !== account || !pending || action === "busy" || action === "done") return;
        identity = approvedIdentityOf(key);
        const view = views.get(target.userId);
        if (identity === null && view?.trusted?.generation !== target.generation) {
          throw new LedgerError(view ? "identity_changed" : "recipient_has_no_keys");
        }
      }
      if (getAuthGeneration() !== auth) return;
      await releaseReshare({ ...target, approvedIdentity: identity });
    } catch (error) {
      if (getAuthGeneration() === auth) toast.error(ledgerErrorMessage(error));
    }
  }

  return (
    <>
      {(shown.length > 0 || notices.length > 0) && (
        <div className={CONTAINER_CLASS[variant]}>
          {shown.map((card) => {
            const name = names.get(card.member.userId) ?? card.member.user.name;
            return (
              <ReshareRequestCard
                key={card.key}
                user={{ id: card.member.userId, name, avatarUrl: card.member.user.avatarUrl }}
                keysChanged={changedKeys.has(card.key)}
                state={reshareActions[card.key] ?? "idle"}
                onRelease={() => void release(card)}
              />
            );
          })}
          {notices.map((member) => {
            const name = names.get(member.userId) ?? member.user.name;
            const notice = <SecurityCodeChangedNotice name={name} />;
            return variant === "chat" ? (
              <ChatRailRow key={member.userId} marker={{ kind: "system" }}>
                {notice}
              </ChatRailRow>
            ) : (
              <Fragment key={member.userId}>{notice}</Fragment>
            );
          })}
        </div>
      )}
    </>
  );
}
