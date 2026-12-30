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
  actors?: ChatActors;
}

/** The two people a chat message named, who of them paid, and what each consumed. */
export interface ChatActors {
  participantIds: [string, string];
  payerId: string;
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
  /** `?shared=true`: reads the image another app shared, without the camera. */
  readsSharedImage: boolean;
  startsRoom: boolean;
}
interface ParamReader {
  get(name: string): string | null;
}

/** Null when what the URL says about the two people cannot be read. */
function parseActors(params: ParamReader): ChatActors | null {
  const payerId = params.get("payerId");
  const [first, second, ...rest] = (params.get("participantIds") ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  if (!first || !second || rest.length > 0 || first === second || (payerId !== first && payerId !== second)) {
    return null;
  }
  const actors: ChatActors = { participantIds: [first, second], payerId };

  const shares = params.get("shares")?.split(",");
  if (shares === undefined) return actors;
  if (shares.length !== 2 || !shares.every((cents) => /^\d+$/.test(cents))) return null;
  return { ...actors, shareCents: shares.map(Number) };
}

export function parseWizardModes(params: ParamReader): WizardModes {
  const dmUserId = params.get("dm");
  const groupId = params.get("groupId");
  const expenseType: ExpenseType = params.get("type") === "itemized" ? "itemized" : "single_amount";
  const dm = dmUserId && groupId ? { userId: dmUserId, groupId, type: expenseType } : null;
  const title = params.get("title");
  const amount = params.get("amount");
  const namesActors = ["participantIds", "payerId", "shares"].some((name) => params.get(name) !== null);
  const actors = namesActors ? parseActors(params) : null;
  let chatDraft: ChatDraftMode | null = null;
  if (!dm && groupId && title && amount && (!namesActors || actors)) {
    const amountCents = Number.parseInt(amount, 10);
    if (Number.isFinite(amountCents) && amountCents > 0) {
      chatDraft = { groupId, title, amountCents, expenseType, ...(actors && { actors }) };
    }
  }

  return {
    dm,
    chatDraft,
    editExpenseId: params.get("edit"),
    entryGroupId: groupId,
    resumesDraft: params.get("resume") !== null,
    scansOnEntry: params.get("scan") !== null,
    readsSharedImage: params.get("shared") !== null,
    startsRoom: params.get("room") !== null,
  };
}
