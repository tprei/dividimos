import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import * as z from "zod/mini";
import type { Database } from "@/shared/backend/database";
import type { ValidationResult } from "@/shared/kernel/result";
import { requiredEnv } from "@/shared/backend/env";
import { WireString, type WireIssue } from "@/shared/kernel/wire";
import { RequestError, codeFromMessage } from "@/shared/kernel/request-error";
import { networkFailure, pageLeavesSoFar } from "./request-lifecycle";

type Functions = Database["public"]["Functions"];

const LEDGER_SYNC_TIMEOUT_MS = 15_000;
// bootstrap_ledger returns the whole account ledger, get_expense_content_versions up to 50 contents and
// get_ledger_conversation up to 50 messages in one response, so large accounts on slow links need longer than 15 s.
const LARGE_READ_DEADLINE_MS = 45_000;
const PAYMENT_WRITE_DEADLINE_MS = 25_000;
const BILL_WRITE_DEADLINE_MS = 45_000;
// A new device stays locked while one of these is unanswered, so it stops waiting and asks again.
const DEVICE_APPROVAL_DEADLINE_MS = 15_000;

const APPROVAL_CALLS: Partial<Record<keyof Functions, true>> = {
  create_device_approval_request: true,
  get_device_approval: true,
  reveal_device_approval: true,
  consume_device_approval: true,
  register_device: true,
};

const DEADLINE_MS: Partial<Record<keyof Functions, number>> = {
  bootstrap_ledger: LARGE_READ_DEADLINE_MS,
  get_expense_content_versions: LARGE_READ_DEADLINE_MS,
  get_ledger_conversation: LARGE_READ_DEADLINE_MS,
  get_ledger_since: LEDGER_SYNC_TIMEOUT_MS,
  get_account_keys: LEDGER_SYNC_TIMEOUT_MS,
  get_group_keyring_state: LEDGER_SYNC_TIMEOUT_MS,
  get_my_keyring_state: LEDGER_SYNC_TIMEOUT_MS,
  get_ledger_portfolio_since: LEDGER_SYNC_TIMEOUT_MS,
  get_group_ledger_metadata: LEDGER_SYNC_TIMEOUT_MS,
  get_user_blocks: LEDGER_SYNC_TIMEOUT_MS,
  get_ledger_activity: LEDGER_SYNC_TIMEOUT_MS,
  get_assignment_room_key: LEDGER_SYNC_TIMEOUT_MS,
  append_settlement: PAYMENT_WRITE_DEADLINE_MS,
  append_settlement_void: PAYMENT_WRITE_DEADLINE_MS,
  correct_payments: PAYMENT_WRITE_DEADLINE_MS,
  append_expense_version: BILL_WRITE_DEADLINE_MS,
  append_corrected_expense_version: BILL_WRITE_DEADLINE_MS,
  append_refunded_expense_version: BILL_WRITE_DEADLINE_MS,
  append_room_expense_version: BILL_WRITE_DEADLINE_MS,
  create_device_approval_request: DEVICE_APPROVAL_DEADLINE_MS,
  get_device_approval: DEVICE_APPROVAL_DEADLINE_MS,
  reveal_device_approval: DEVICE_APPROVAL_DEADLINE_MS,
  consume_device_approval: DEVICE_APPROVAL_DEADLINE_MS,
  register_device: DEVICE_APPROVAL_DEADLINE_MS,
};

const READ = /^(bootstrap|find|get|list)_/;

let writing = 0;

/** Something is on its way to the server, so a reload could cut it off. */
export function isWriting(): boolean {
  return writing > 0;
}

type VersionedConversation = Extract<
  Functions["get_ledger_conversation"],
  { Args: { p_chat_version: number } }
>["Args"];
type ConversationFloor =
  "p_message_before_created_at" | "p_message_before_id" | "p_event_before_created_at" | "p_event_before_id";
export type SealedConversationArgs = Omit<VersionedConversation, ConversationFloor> & {
  [Field in ConversationFloor]: VersionedConversation[Field] | null;
};

type OnboardingArgs = Omit<Functions["complete_onboarding"]["Args"], "p_pix_ct"> & {
  p_pix_ct: string | null;
};

type ChargesArgs = Functions["get_vendor_charges"]["Args"];
type ChargesFloor = "p_before_created_at" | "p_before_id";
type SealedChargesArgs = Omit<ChargesArgs, ChargesFloor> & {
  [Field in ChargesFloor]: ChargesArgs[Field] | null;
};
type ChargesDayArgs = Functions["get_vendor_charges_today"]["Args"];
type ChargesDayFloor = "p_before_confirmed_at" | "p_before_id";
type SealedChargesDayArgs = Omit<ChargesDayArgs, ChargesDayFloor> & {
  [Field in ChargesDayFloor]: ChargesDayArgs[Field] | null;
};

/** Functions that keep an older version for installed apps, and an argument only the version used here takes. */
type VersionedArg = {
  append_settlement: "p_expected_last_seq";
  get_ledger_since: "p_fact_version";
  get_ledger_portfolio_since: "p_fact_version";
  put_my_pix: "p_owner_id";
  rotate_assignment_room_join: "p_known_revision";
};
type CurrentArgs<Fn extends keyof VersionedArg> = Extract<
  Functions[Fn],
  { Args: Record<VersionedArg[Fn], unknown> }
>["Args"];

type SealedPixArgs = Omit<CurrentArgs<"put_my_pix">, "p_expected_ct"> & { p_expected_ct: string | null };

export type FunctionArgs<Fn extends keyof Functions> = Fn extends "put_my_pix"
  ? SealedPixArgs
  : Fn extends keyof VersionedArg
    ? CurrentArgs<Fn>
    : [Functions[Fn]["Args"]] extends [never]
      ? Record<string, never> | undefined
      : | Functions[Fn]["Args"]
        | (Fn extends "get_ledger_conversation" ? SealedConversationArgs : never)
        | (Fn extends "complete_onboarding" ? OnboardingArgs : never)
        | (Fn extends "get_vendor_charges" ? SealedChargesArgs : never)
        | (Fn extends "get_vendor_charges_today" ? SealedChargesDayArgs : never);

let clientInstance: SupabaseClient<Database> | null = null;
export function getSupabase(): SupabaseClient<Database> {
  if (!clientInstance) {
    clientInstance = createBrowserClient<Database>(
      requiredEnv("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL),
      requiredEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
    );
  }
  return clientInstance;
}

const MessageErrorFields = z.object({ message: WireString });

function normalizeError(error: unknown): RequestError {
  const parsed = MessageErrorFields.safeParse(error);
  if (!parsed.success) return new RequestError("unknown", { cause: error });
  return new RequestError(codeFromMessage(parsed.data.message), { cause: error });
}

function responseError(error: unknown, status: number, requestedAt: number): RequestError {
  if (status === 0) return networkFailure(error, requestedAt);
  if (status === 401) return new RequestError("unauthenticated", { cause: error });
  return normalizeError(error);
}

type RpcOutcome = { data: unknown; error: unknown; status: number };

async function withLedgerDeadline(
  timeoutMs: number,
  start: (signal: AbortSignal) => PromiseLike<RpcOutcome>,
): Promise<RpcOutcome> {
  const controller = new AbortController();
  const expired = Promise.withResolvers<RpcOutcome>();
  const timeout = setTimeout(() => {
    controller.abort();
    expired.resolve({ data: null, error: new Error("ledger deadline exceeded"), status: 0 });
  }, timeoutMs);
  try {
    return await Promise.race([start(controller.signal), expired.promise]);
  } finally {
    clearTimeout(timeout);
  }
}

export async function rpc<T, Fn extends keyof Functions = keyof Functions>(
  name: Fn,
  args: FunctionArgs<Fn>,
  decode: (raw: unknown) => ValidationResult<T, WireIssue>,
): Promise<T> {
  if (READ.test(name)) return send(name, args, decode);
  writing += 1;
  try {
    return await send(name, args, decode);
  } finally {
    writing -= 1;
  }
}

async function send<T, Fn extends keyof Functions>(
  name: Fn,
  args: FunctionArgs<Fn>,
  decode: (raw: unknown) => ValidationResult<T, WireIssue>,
): Promise<T> {
  const requestedAt = pageLeavesSoFar();
  const deadlineMs = DEADLINE_MS[name];
  let result: RpcOutcome;
  try {
    const request = getSupabase().rpc(name, args as never);
    const res = await (deadlineMs === undefined
      ? request
      : withLedgerDeadline(deadlineMs, (signal) => request.abortSignal(signal)));
    result = { data: res.data, error: res.error, status: res.status };
  } catch (caught) {
    throw normalizeError(caught);
  }

  if (result.error) {
    // Any answer but a network failure ends the approval, and a server that is down refused nothing.
    if (APPROVAL_CALLS[name] && result.status >= 500) throw networkFailure(result.error, requestedAt);
    throw responseError(result.error, result.status, requestedAt);
  }

  const decoded = decode(result.data);
  if (!decoded.ok) {
    throw new RequestError("invalid_wire", { cause: decoded.issue });
  }

  return decoded.value;
}

export async function rpcVoid<Fn extends keyof Functions = keyof Functions>(
  name: Fn,
  args: FunctionArgs<Fn>,
): Promise<void> {
  await rpc(name, args, (raw) => ({ ok: true, value: raw }));
}
