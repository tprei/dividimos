"use client";

import { useCallback, useRef, useState } from "react";
import toast from "react-hot-toast";
import { haptics } from "@/hooks/use-haptics";
import { buildExpensePayload } from "@/lib/ledger/payload";
import { createExpense, editExpense } from "@/lib/sync/mutations";
import { dmErrorMessage, getOrCreateDm, inviteMember } from "@/lib/sync/mutations-group";
import { LedgerError, ledgerErrorMessage } from "@/lib/sync/errors";
import { useAppStore } from "@/stores/app-store";
import type { GroupPlan } from "@/components/bill/single-bill/use-group-resolution";
import { useBillStore } from "@/stores/bill-store";
import type { User } from "@/types";
import { clearDraftIntent, readDraftIntent } from "@/lib/draft-intent";
import { createExpenseWithGroup } from "@/lib/sync/mutations";

async function inviteMissingMembers(groupId: string, participants: User[]): Promise<void> {
  const snapshot = useAppStore.getState().groups[groupId];
  if (!snapshot) return;
  const meId = useAppStore.getState().me?.id;
  const known = new Set(snapshot.members.map((member) => member.userId));
  for (const participant of participants) {
    if (participant.id === meId || known.has(participant.id)) continue;
    await inviteMember(groupId, participant.id);
  }
}

export function todayIsoDate(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

function payloadIssueMessage(issue: { code: string }): string {
  if (issue.code === "share_total_mismatch") {
    return "A divisão não bate com o total da conta.";
  }
  if (issue.code === "payer_total_mismatch") {
    return "O pagamento não bate com o total da conta.";
  }
  if (issue.code === "incomplete_expense") {
    return "Faltam dados da conta.";
  }
  return "Os valores da conta não fecham.";
}
export interface WizardSubmitInput {
  router: { replace: (url: string) => void };
  editExpenseId: string | null;
  expectedVersionNo: number | null;
  onStaleVersion: () => void;
}

export interface GroupPlanInput {
  meId: string | null;
  createGroupEnabled: boolean;
  createGroupName: string;
  defaultGroupName: string;
}

export async function planGroup(input: GroupPlanInput): Promise<GroupPlan> {
  const currentGroupId = useBillStore.getState().expense?.groupId;
  if (currentGroupId) return { kind: "existing", groupId: currentGroupId };
  if (!input.meId) return { kind: "invalid" };
  const state = useBillStore.getState();
  const otherParticipants = state.participants.filter((participant) => participant.id !== input.meId);
  const hasGuests = state.guests.length > 0;
  const needsGroup = otherParticipants.length > 0 || hasGuests;
  if (!needsGroup) return { kind: "none" };
  if (otherParticipants.length === 1 && !hasGuests) {
    try {
      const dm = await getOrCreateDm(otherParticipants[0].id);
      useBillStore.getState().updateExpense({ groupId: dm.groupId });
      return { kind: "existing", groupId: dm.groupId };
    } catch (error) {
      toast.error(dmErrorMessage(error));
      return { kind: "invalid" };
    }
  }
  if (!input.createGroupEnabled) {
    toast.error("Sem grupo escolhido e sem grupo novo marcado.");
    return { kind: "invalid" };
  }
  return {
    kind: "create",
    name: input.createGroupName.trim() || input.defaultGroupName || "Novo grupo",
    memberIds: otherParticipants.map((participant) => participant.id),
  };
}

export function useWizardSubmit({
  router,
  editExpenseId,
  expectedVersionNo,
  onStaleVersion,
}: WizardSubmitInput) {
  const [submitting, setSubmitting] = useState(false);

  const inFlight = useRef(false);

  const submit = useCallback(
    async (planGroup: () => Promise<GroupPlan>): Promise<boolean> => {
      if (inFlight.current) return false;

      const state = useBillStore.getState();
      const occurredOn = state.occurredOn ?? todayIsoDate();
      const result = buildExpensePayload(state, occurredOn);
      if (!result.ok) {
        haptics.error();
        toast.error(payloadIssueMessage(result.issue));
        return false;
      }

      inFlight.current = true;
      setSubmitting(true);
      try {
        const { header, payload } = result.value;
        if (editExpenseId) {
          const intent = readDraftIntent();
          const fallbackVersion =
            intent?.kind === "edit" &&
            (intent.expenseId === state.expense?.id || intent.expenseId === editExpenseId)
              ? intent.expectedVersionNo
              : null;
          const versionNo = expectedVersionNo ?? fallbackVersion ?? 0;

          await editExpense({
            expenseId: editExpenseId,
            expectedVersionNo: versionNo,
            header,
            payload,
          });
          haptics.success();
          useBillStore.getState().reset();
          clearDraftIntent();
          router.replace(`/app/bill/${editExpenseId}`);
          return true;
        }

        const plan = await planGroup();
        if (plan.kind === "invalid") return false;
        if (plan.kind === "none") {
          toast.error("Falta escolher o grupo da conta.");
          return false;
        }

        // A brand-new group is written together with the bill, so a failure
        // here cannot leave behind a group nobody asked for.
        let ack;
        if (plan.kind === "create") {
          ack = await createExpenseWithGroup({
            groupName: plan.name,
            memberIds: plan.memberIds,
            clientId: state.draftKey,
            header,
            payload,
          });
        } else {
          await inviteMissingMembers(plan.groupId, state.participants);
          ack = await createExpense({
            groupId: plan.groupId,
            clientId: state.draftKey,
            header,
            payload,
          });
        }

        haptics.success();
        useBillStore.getState().reset();
        clearDraftIntent();
        // Replace, not push: the bill's back arrow calls router.back(), which
        // would otherwise reopen the wizard for a bill that is already saved.
        router.replace(`/app/bill/${ack.expenseId ?? ""}`);
        return true;
      } catch (error) {
        haptics.error();
        if (error instanceof LedgerError && error.code === "stale_version") {
          onStaleVersion();
          return false;
        }
        toast.error(ledgerErrorMessage(error));
        return false;
      } finally {
        inFlight.current = false;
        setSubmitting(false);
      }
    },
    [router, editExpenseId, expectedVersionNo, onStaleVersion],
  );

  return { submitting, submit };
}
