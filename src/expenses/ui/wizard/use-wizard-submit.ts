"use client";

import { todayIsoDate } from "@/shared/kernel/dates";
import { useCallback, useRef, useState } from "react";
import toast from "react-hot-toast";
import { haptics } from "@/shared/device/haptics";
import { playSound } from "@/shared/device/sounds";
import { buildExpensePayload, withoutBystanders } from "@/expenses/domain/draft-to-expense";
import { createExpense, editExpense, expenseGroupId, isExpenseRecorded } from "@/expenses/application/save-expense";
import { createWriteSlot, newEditIntent, type EditIntent } from "@/ledger/application/write-intent";
import type { AgreedCorrections } from "@/ledger/domain/settlement-record";
import { endsAttempt } from "@/ledger/infrastructure/attempt-storage";
import { createExpenseWithGroup } from "@/expenses/application/create-expense-with-group";
import { dmErrorMessage, startDirectMessage } from "@/groups/application/start-direct-message";
import { inviteMember } from "@/groups/application/invite-member";
import { RequestError, isUnknownOutcome, requestErrorMessage } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { useDraftStore } from "@/expenses/application/draft-store";
import {
  ALREADY_SAVED_MESSAGE,
  personIdsOf,
  type ExpenseDraft,
  type Guest,
  type PendingCreate,
  type WizardCreate,
} from "@/expenses/domain/expense-draft";
import type { ExpenseHeader, ExpensePayload } from "@/ledger/domain/expense-record";
import type { Person } from "@/people/domain/person";
import { newcomers } from "@/expenses/domain/bill-people";
import { decideExpenseGroup } from "@/expenses/domain/draft-group";
import { contentsToRecord } from "@/expenses/domain/unsaved-work";
import { toPgBytea } from "@/shared/kernel/bytes";
import { currentSession, type Session } from "@/shared/backend/session";

/**
 * Where a bill should live, decided but not yet written.
 *
 * A new group is described rather than created so the submit can write the
 * group and the bill in one transaction.
 */
export type GroupPlan =
  | { kind: "existing"; groupId: string }
  | { kind: "create"; name: string; memberIds: string[] }
  | { kind: "none" }
  | { kind: "invalid" };

/** Someone with no account who came in on a bill that was just saved, and still has to get their one link. */
export interface SavedGuest {
  participantIndex: number;
  /** Who they were in the draft, until the saved bill gives them an id. */
  draftId: string;
  name: string;
  shareCents: number;
  phone: string | null;
}

export interface SavedBill {
  expenseId: string;
  title: string;
  occurredOn: string;
  totalCents: number;
  guests: SavedGuest[];
}

function savedBill(
  expenseId: string,
  { header, payload }: { header: ExpenseHeader; payload: ExpensePayload },
  draftGuests: readonly Guest[],
): SavedBill {
  // Guests go into the payload in draft order, so the n-th one there is the n-th one here.
  const involved = payload.participants
    .flatMap((participant, participantIndex) =>
      participant.kind === "guest" ? [{ ...participant, participantIndex }] : [],
    )
    .map((guest, index) => ({ ...guest, draftGuest: draftGuests[index] }));
  return {
    expenseId,
    title: header.title,
    occurredOn: header.occurredOn,
    totalCents: header.totalCents,
    // Whoever was already a guest of the group keeps the link they have.
    guests: involved
      .filter(({ draftGuest }) => !draftGuest?.remoteId)
      .map(({ participantIndex, displayName, draftGuest }) => ({
        participantIndex,
        draftId: draftGuest?.id ?? displayName,
        name: displayName,
        shareCents: payload.shares[participantIndex],
        phone: draftGuest?.phone || null,
      })),
  };
}

async function inviteMissingMembers(
  groupId: string,
  participants: readonly Person[],
  isStillWanted: () => boolean,
): Promise<void> {
  const snapshot = useAppStore.getState().groups[groupId];
  if (!snapshot) return;
  const meId = useAppStore.getState().me?.id;
  const known = new Set(snapshot.members.map((member) => member.userId));
  for (const participant of participants) {
    if (participant.id === meId || known.has(participant.id)) continue;
    if (!isStillWanted()) return;
    await inviteMember(groupId, participant.id);
  }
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
  /** Called as soon as the bill exists, before the draft is cleared. */
  onSaved: (bill: SavedBill) => void;
}

export interface GroupPlanInput {
  meId: string | null;
  defaultGroupName: string;
}

export async function planGroup(input: GroupPlanInput): Promise<GroupPlan> {
  const session = currentSession();
  const state = useDraftStore.getState();
  const currentGroupId = state.expense?.groupId;
  if (currentGroupId) return { kind: "existing", groupId: currentGroupId };
  if (!input.meId) return { kind: "invalid" };
  const decision = decideExpenseGroup({
    selection: state.groupPick,
    dmForced: false,
    otherUserIds: state.participants
      .filter((participant) => participant.id !== input.meId)
      .map((participant) => participant.id),
    hasGuests: state.guests.length > 0,
    createGroupName: state.createGroupName,
    defaultGroupName: input.defaultGroupName,
  });
  if (decision.kind === "dm") {
    try {
      const dm = await startDirectMessage(decision.otherUserId);
      if (!isBillAsTapped(session, state)) return { kind: "invalid" };
      useDraftStore.getState().setGroupSelection(dm.groupId);
      return { kind: "existing", groupId: dm.groupId };
    } catch (error) {
      toast.error(dmErrorMessage(error));
      return { kind: "invalid" };
    }
  }
  if (decision.kind === "invalid") {
    toast.error(decision.message);
    return { kind: "invalid" };
  }
  return decision;
}

const UNKNOWN_OUTCOME_MESSAGE = "Não sabemos se a conta foi salva. Toque em Salvar de novo para confirmar.";

// A completion may only touch the attempt it started: after an account switch or a replaced draft,
// another draft's frozen create must not be cleared or navigated away from.
function isCurrentAttempt(session: Session, clientId: string): boolean {
  return session.isCurrent() && useDraftStore.getState().pendingCreate?.clientId === clientId;
}

function isCurrentDraft(session: Session, draftKey: string, expenseId: string | null): boolean {
  const draft = useDraftStore.getState();
  return session.isCurrent() && draft.draftKey === draftKey && (expenseId === null || draft.expense?.id === expenseId);
}

function isBillAsTapped(session: Session, tapped: ExpenseDraft, plannedGroupId?: string): boolean {
  const now = useDraftStore.getState();
  const staysInGroup =
    now.expense?.groupId === tapped.expense?.groupId &&
    now.groupPick === tapped.groupPick &&
    now.createGroupName === tapped.createGroupName;
  return (
    isCurrentDraft(session, tapped.draftKey, tapped.expense?.id ?? null) &&
    (staysInGroup || now.expense?.groupId === plannedGroupId) &&
    personIdsOf(now).join() === personIdsOf(tapped).join() &&
    contentsToRecord(withoutBystanders(now)) === contentsToRecord(withoutBystanders(tapped))
  );
}

// The owner must be the signed-in user: createExpenseWithGroup rejects any other.
function newCreateTarget(plan: Extract<GroupPlan, { kind: "create" }>, groupId: string): WizardCreate["target"] {
  const ownerId = useAppStore.getState().me?.id;
  if (!ownerId) throw new RequestError("unauthenticated");
  return {
    kind: "create",
    groupId,
    ownerId,
    groupName: plan.name,
    memberIds: plan.memberIds,
  };
}

/** The server will never store a bill under this id. After any other refusal, a request still on its way could be. */
function isIdUsedUp(error: unknown): boolean {
  const isInNewGroup = error instanceof RequestError && error.code === "group_created_expense_failed";
  return endsAttempt(isInNewGroup ? error.cause : error);
}

/**
 * Another tab can record this draft first, with other values or in another group. The server then
 * answers with no event or refuses the save, and the recorded bill is the one to show.
 */
async function recordBill({ clientId, sent }: PendingCreate): Promise<{ expenseId: string; alreadyRecorded: boolean }> {
  const { header, payload, target } = sent;
  try {
    const { expenseId, eventId } =
      target.kind === "create"
        ? await createExpenseWithGroup({
            draft: {
              groupId: target.groupId,
              clientId,
              ownerId: target.ownerId,
              groupName: target.groupName,
              memberIds: target.memberIds,
            },
            header,
            payload,
          })
        : await createExpense({ groupId: target.groupId, clientId, header, payload });
    return { expenseId, alreadyRecorded: eventId === null };
  } catch (error) {
    if (isUnknownOutcome(error) || !(await isExpenseRecorded(clientId))) throw error;
    return { expenseId: clientId, alreadyRecorded: true };
  }
}

export function useWizardSubmit({
  router,
  editExpenseId,
  expectedVersionNo,
  onStaleVersion,
  onSaved,
}: WizardSubmitInput) {
  const [submitting, setSubmitting] = useState(false);
  const [openingRecorded, setOpeningRecorded] = useState(false);
  const [editSlot] = useState(() => createWriteSlot<EditIntent>());

  const inFlight = useRef(false);

  const submit = useCallback(
    async (planGroup: () => Promise<GroupPlan>, corrections: AgreedCorrections | null = null): Promise<boolean> => {
      if (inFlight.current) return false;

      const session = currentSession();
      const state = useDraftStore.getState();
      // A saved attempt is resent exactly as persisted: its payload and target were fixed when it was saved.
      let saved: PendingCreate | null = state.pendingCreate;

      inFlight.current = true;
      setSubmitting(true);
      let navigating = false;
      let sentEdit = false;
      try {
        if (!saved) {
          const occurredOn = state.occurredOn ?? todayIsoDate();
          const involved = withoutBystanders(state);
          const result = buildExpensePayload(involved, occurredOn);
          if (!result.ok) {
            haptics.error();
            toast.error(payloadIssueMessage(result.issue));
            return false;
          }
          const { header, payload } = result.value;
          if (editExpenseId) {
            if (state.expense?.id !== editExpenseId) return false;
            // The draft first: a save that landed unanswered moves it on after this screen was drawn.
            const versionNo = state.expense.recordedVersionNo ?? expectedVersionNo ?? undefined;
            if (versionNo === undefined) {
              onStaleVersion();
              return false;
            }

            const groupId = await expenseGroupId(editExpenseId);
            const isStillWanted = () => isBillAsTapped(session, state);
            await inviteMissingMembers(groupId, newcomers(involved.participants, state.expense, true), isStillWanted);
            if (!isStillWanted()) {
              if (corrections !== null && isCurrentDraft(session, state.draftKey, editExpenseId))
                throw new RequestError("refund_changed");
              return false;
            }
            const keepSentVersion = (hash: Uint8Array) => {
              if (!isCurrentDraft(session, state.draftKey, editExpenseId)) return;
              const versionHash = toPgBytea(hash);
              const earlier = useDraftStore.getState().expense?.sentEdit ?? [];
              if (earlier.some((version) => version.versionHash === versionHash)) return;
              useDraftStore.getState().updateExpense({ sentEdit: [...earlier, { versionHash, header, payload }] });
              sentEdit = true;
            };
            await editSlot.run(
              JSON.stringify({ expenseId: editExpenseId, expectedVersionNo: versionNo, header, payload, corrections }),
              async () =>
                newEditIntent({
                  groupId,
                  expenseId: editExpenseId,
                  expectedVersionNo: versionNo,
                  header,
                  payload,
                  corrections,
                }),
              (intent) => editExpense(intent, keepSentVersion),
            );
            if (!isCurrentDraft(session, state.draftKey, editExpenseId)) return false;
            haptics.success();
            onSaved({ ...savedBill(editExpenseId, { header, payload }, []), guests: [] });
            useDraftStore.getState().reset();
            navigating = true;
            router.replace(`/app/bill/${editExpenseId}`);
            return true;
          }

          const plan = await planGroup();
          if (plan.kind === "invalid") return false;
          if (plan.kind === "none") {
            toast.error("Falta escolher o grupo da conta.");
            return false;
          }
          const target: WizardCreate["target"] =
            plan.kind === "create"
              ? newCreateTarget(plan, state.createGroupId)
              : { kind: "existing", groupId: plan.groupId };
          const isStillWanted = () => isBillAsTapped(session, state, target.groupId);
          if (target.kind === "existing") {
            await inviteMissingMembers(target.groupId, involved.participants, isStillWanted);
          }
          if (!isStillWanted()) return false;

          saved = { clientId: state.draftKey, sent: { header, payload, target } };
          useDraftStore.getState().setPendingCreate(saved);
        }

        // The group id was fixed when this attempt was saved, so a retry adopts
        // the group the server already has instead of making a second one.
        const { expenseId, alreadyRecorded } = await recordBill(saved);

        if (!isCurrentAttempt(session, saved.clientId)) return false;
        haptics.success();
        playSound("nota");
        const bill = alreadyRecorded
          ? null
          : savedBill(expenseId, saved.sent, withoutBystanders(useDraftStore.getState()).guests);
        if (bill) {
          onSaved(bill);
        } else {
          setOpeningRecorded(true);
          toast(ALREADY_SAVED_MESSAGE);
        }
        useDraftStore.getState().clearPendingCreate();
        useDraftStore.getState().reset();
        // Guests get their link on the saved screen, so only bills without them go straight to the bill.
        if (bill && bill.guests.length > 0) return true;
        navigating = true;
        // Replace, not push: the bill's back arrow calls router.back(), which
        // would otherwise reopen the wizard for a bill that is already saved.
        router.replace(`/app/bill/${expenseId}`);
        return true;
      } catch (error) {
        haptics.error();
        // A refusal says what became of the versions just sent. Without an answer they may still be stored.
        if (sentEdit && !isUnknownOutcome(error) && isCurrentDraft(session, state.draftKey, editExpenseId)) {
          useDraftStore.getState().updateExpense({ sentEdit: state.expense?.sentEdit });
        }
        if (saved) {
          if (!isCurrentAttempt(session, saved.clientId)) return false;
          if (isUnknownOutcome(error)) {
            toast.error(UNKNOWN_OUTCOME_MESSAGE);
            return false;
          }
          // The group exists but the bill was refused: the draft moves onto that group.
          // This must follow clearPendingCreate, since updateExpense ignores a frozen create.
          useDraftStore.getState().clearPendingCreate();
          if (error instanceof RequestError && error.code === "group_created_expense_failed") {
            useDraftStore.getState().updateExpense({ groupId: saved.sent.target.groupId });
          }
          // A refused retry leaves the first request on its way, so the next save keeps the ids and only one is stored.
          const mayStillArrive = state.pendingCreate !== null && !isIdUsedUp(error);
          if (!mayStillArrive) useDraftStore.getState().rotateDraftKey();
        }
        // Whoever showed the numbers asks again with the new ones.
        if (corrections !== null && error instanceof RequestError && error.code === "refund_changed") throw error;
        if (error instanceof RequestError && error.code === "stale_version") {
          if (isCurrentDraft(session, state.draftKey, editExpenseId)) {
            onStaleVersion();
          }
          return false;
        }
        toast.error(requestErrorMessage(error));
        return false;
      } finally {
        inFlight.current = false;
        if (!navigating) setSubmitting(false);
      }
    },
    [router, editExpenseId, expectedVersionNo, onStaleVersion, onSaved, editSlot],
  );

  return { submitting, openingRecorded, submit };
}
