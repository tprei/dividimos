"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { ChatRailRow } from "@/components/chat/chat-rail-row";
import { ReshareRequestCard } from "@/components/keys/reshare-request-card";
import { SecurityCodeChangedNotice } from "@/components/keys/security-code-changed-notice";
import { SecurityCodeDialog } from "@/components/keys/security-code-dialog";
import { displayNames } from "@/lib/people";
import { ledgerErrorMessage } from "@/lib/sync/errors";
import { contactSecurityCode, refreshKeyringIdentities, releaseReshare } from "@/lib/sync/keys";
import { selectGroup } from "@/stores/app-selectors";
import { useAppStore } from "@/stores/app-store";
import { reshareCardsOf, useKeyStore } from "@/stores/key-store";

type Comparison = { name: string; code: string; changed: boolean; open: boolean };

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
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const latest = useRef(0);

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
    if (!eligible || variant === "bell") return;
    refreshKeyringIdentities(memberKey.split(",")).catch((error: unknown) => {
      console.error("[keyring] refreshing shared contacts failed:", error);
    });
  }, [eligible, memberKey, pendingKey, variant]);

  useEffect(() => {
    if (variant === "bell") return;
    return () => useKeyStore.getState().clearDoneReshares(groupId);
  }, [groupId, variant]);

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

  async function openComparison(userId: string, name: string) {
    latest.current += 1;
    const ticket = latest.current;
    const owner = useKeyStore.getState().account;
    const outcome = await contactSecurityCode(userId).then(
      (result) => ({ result }),
      (error: unknown) => ({ error }),
    );
    if (ticket !== latest.current || useKeyStore.getState().account !== owner) return;
    if ("error" in outcome) toast.error(ledgerErrorMessage(outcome.error));
    else setComparison({ name, ...outcome.result, open: true });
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
                securityCodeChanged={changedKeys.has(card.key)}
                state={reshareActions[card.key] ?? "idle"}
                onRelease={() => void releaseReshare(card.target)}
                onShowSecurityCode={() => void openComparison(card.member.userId, name)}
              />
            );
          })}
          {notices.map((member) => {
            const name = names.get(member.userId) ?? member.user.name;
            const notice = (
              <SecurityCodeChangedNotice name={name} onShowCode={() => void openComparison(member.userId, name)} />
            );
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
      {comparison && (
        <SecurityCodeDialog
          open={comparison.open}
          name={comparison.name}
          code={comparison.code}
          changed={comparison.changed}
          onOpenChange={(open) => setComparison((current) => current && { ...current, open })}
        />
      )}
    </>
  );
}
