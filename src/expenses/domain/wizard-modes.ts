import type { ExpenseType } from "@/ledger/domain/expense-record";

/** The three questions of a bill: what and how much, with whom, and checking it all. */
export type BillStep = "what" | "who" | "check";

/** The answers of the last screen that open in place. */
export type BillLine = "what" | "payer" | "division";

/** `?dm=<userId>&groupId=<id>&type=<expenseType>` quick-charge mode. */
export interface DmMode {
  userId: string;
  groupId: string;
  type: ExpenseType;
}

/** `?groupId=<id>&title=<text>&amount=<cents>` chat-draft mode. */
export interface ChatDraftMode {
  groupId: string;
  title: string;
  amountCents: number;
  expenseType: ExpenseType;
  participantIds?: string[];
  payerId?: string;
  shareCents?: number[];
}


export interface WizardModes {
  dm: DmMode | null;
  chatDraft: ChatDraftMode | null;
  editExpenseId: string | null;
  /** Group suggested by the URL (`?groupId=`). It answers "com quem". */
  entryGroupId: string | null;
  /** `?resume=1`: another screen already filled the draft and only wants it opened. */
  resumesDraft: boolean;
  /** `?scan=true`: opens straight on the receipt camera. */
  scansOnEntry: boolean;
  startsRoom: boolean;
}
function parseValidatedActorIds(
  participantIdsParam: string | null,
  payerIdParam: string | null,
): { participantIds: string[]; payerId: string } | null {
  if (participantIdsParam === null && payerIdParam === null) return null;
  if (!participantIdsParam || !payerIdParam) return null;
  const participantIds = participantIdsParam
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  if (
    participantIds.length !== 2 ||
    new Set(participantIds).size !== participantIds.length ||
    !participantIds.includes(payerIdParam)
  ) {
    return null;
  }
  return { participantIds, payerId: payerIdParam };
}

function parseShares(sharesParam: string): number[] | null {
  const shares = sharesParam.split(",");
  return shares.length === 2 && shares.every((cents) => /^\d+$/.test(cents)) ? shares.map(Number) : null;
}


interface ParamReader {
  get(name: string): string | null;
}

export function parseWizardModes(params: ParamReader): WizardModes {
  const dmUserId = params.get("dm");
  const dmGroupId = params.get("groupId");
  const dmTypeParam = params.get("type");
  const dmType: ExpenseType = dmTypeParam === "itemized" ? "itemized" : "single_amount";
  const dm =
    dmUserId && dmGroupId ? { userId: dmUserId, groupId: dmGroupId, type: dmType } : null;
  const draftGroupId = params.get("groupId");
  const draftTitle = params.get("title");
  const draftAmount = params.get("amount");
  const draftTypeParam = params.get("type");
  const draftExpenseType: ExpenseType = draftTypeParam === "itemized" ? "itemized" : "single_amount";
  const participantIdsParam = params.get("participantIds");
  const payerIdParam = params.get("payerId");
  const actorIds =
    participantIdsParam !== null || payerIdParam !== null
      ? parseValidatedActorIds(participantIdsParam, payerIdParam)
      : null;
  const actorParamsValid =
    participantIdsParam === null && payerIdParam === null ? true : actorIds !== null;
  const sharesParam = params.get("shares");
  const shareCents = sharesParam === null || actorIds === null ? null : parseShares(sharesParam);
  const sharesValid = sharesParam === null || shareCents !== null;
  let chatDraft: ChatDraftMode | null = null;
  if (!dm && draftGroupId && draftTitle && draftAmount && actorParamsValid && sharesValid) {
    const amountCents = Number.parseInt(draftAmount, 10);
    if (Number.isFinite(amountCents) && amountCents > 0) {
      chatDraft = {
        groupId: draftGroupId,
        title: draftTitle,
        amountCents,
        expenseType: draftExpenseType,
        ...(actorIds ?? {}),
        ...(shareCents && { shareCents }),
      };
    }
  }

  return {
    dm,
    chatDraft,
    editExpenseId: params.get("edit"),
    entryGroupId: params.get("groupId"),
    resumesDraft: params.get("resume") !== null,
    scansOnEntry: params.get("scan") !== null,
    startsRoom: params.get("room") !== null,
  };
}
