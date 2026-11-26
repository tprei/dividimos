"use client";

import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { ReshareRequestCard } from "@/components/keys/reshare-request-card";
import { SecurityCodeChangedNotice } from "@/components/keys/security-code-changed-notice";
import { SecurityCodeDialog } from "@/components/keys/security-code-dialog";
import { displayNames } from "@/lib/people";
import { ledgerErrorMessage } from "@/lib/sync/errors";
import { contactSecurityCode, refreshKeyringIdentities, releaseReshare } from "@/lib/sync/keys";
import { selectGroup } from "@/stores/app-selectors";
import { useAppStore } from "@/stores/app-store";
import { reshareKey, reshareTargetOf, useKeyStore } from "@/stores/key-store";
import type { PendingReshare } from "@/stores/key-store";

type Comparison = { name: string; code: string; changed: boolean; open: boolean };

const NO_RESHARES: PendingReshare[] = [];

export function GroupKeyringActions({ groupId }: { groupId: string }): React.JSX.Element | null {
  const snapshot = useAppStore((state) => selectGroup(state, groupId));
  const account = useKeyStore((state) => state.account);
  const locked = useKeyStore((state) => state.lockedGroupIds.includes(groupId));
  const pending = useKeyStore((state) => state.pendingReshares[groupId] ?? NO_RESHARES);
  const changedIdentities = useKeyStore((state) => state.changedIdentities);
  const reshareActions = useKeyStore((state) => state.reshareActions);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const latest = useRef(0);

  const members = snapshot?.members ?? [];
  const accepted = members.filter((member) => member.status === "accepted");
  const viewerId = account?.userId;
  const eligible = viewerId !== undefined && !locked && accepted.some((member) => member.userId === viewerId);
  const memberKey = accepted.map((member) => member.userId).sort().join(",");
  const pendingKey = pending.map((entry) => `${entry.userId}:${entry.generation}`).sort().join(",");

  useEffect(() => {
    if (!eligible) return;
    refreshKeyringIdentities(memberKey.split(",")).catch((error: unknown) => {
      console.error("[keyring] refreshing shared contacts failed:", error);
    });
  }, [eligible, memberKey, pendingKey]);

  useEffect(() => () => useKeyStore.getState().clearDoneReshares(groupId), [groupId]);

  if (!eligible) return null;

  const names = displayNames(members.map((member) => member.user), { style: "short" });
  const keys = [
    ...new Set([
      ...pending.map((entry) => reshareKey({ groupId, ...entry })),
      ...Object.keys(reshareActions).filter((key) => key.startsWith(`${groupId}:`)),
    ]),
  ];
  const cards = keys.flatMap((key) => {
    const target = reshareTargetOf(key);
    const member = members.find((item) => item.userId === target.userId);
    if (!member || member.userId === viewerId) return [];
    const changed = changedIdentities[target.userId]?.generation === target.generation;
    return [{ key, target, member, changed }];
  });
  const notices = accepted.filter(
    (member) =>
      member.userId !== viewerId &&
      changedIdentities[member.userId] !== undefined &&
      !cards.some((card) => card.member.userId === member.userId && card.changed),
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
      {(cards.length > 0 || notices.length > 0) && (
        <div className="mt-5 space-y-2">
          {cards.map(({ key, target, member, changed }) => {
            const name = names.get(member.userId) ?? member.user.name;
            return (
              <ReshareRequestCard
                key={key}
                user={{ id: member.userId, name, avatarUrl: member.user.avatarUrl }}
                securityCodeChanged={changed}
                state={reshareActions[key] ?? "idle"}
                onRelease={() => void releaseReshare(target)}
                onShowSecurityCode={() => void openComparison(member.userId, name)}
              />
            );
          })}
          {notices.map((member) => {
            const name = names.get(member.userId) ?? member.user.name;
            return (
              <SecurityCodeChangedNotice
                key={member.userId}
                name={name}
                onShowCode={() => void openComparison(member.userId, name)}
              />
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
