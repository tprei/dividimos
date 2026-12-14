import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod/mini";
import type { Database } from "@/types/database";
import type { ValidationResult } from "@/lib/expense-money";
import { requiredEnv } from "@/lib/env";
import type { WireIssue } from "@/types/ledger";
import { WireString } from "@/lib/wire";
import { LedgerError, codeFromMessage } from "./errors";
import { networkFailure, pageLeavesSoFar } from "./request-lifecycle";

type Functions = Database["public"]["Functions"];

const LEDGER_SYNC_TIMEOUT_MS = 15_000;
// bootstrap_ledger returns the whole account ledger in one response, so large accounts on slow links need longer than 15 s.
const BOOTSTRAP_DEADLINE_MS = 45_000;

type VersionedConversation = Extract<Functions["get_ledger_conversation"], { Args: { p_chat_version: number } }>["Args"];
type ConversationFloor = "p_message_before_created_at" | "p_message_before_id" |
  "p_event_before_created_at" | "p_event_before_id";
export type SealedConversationArgs = Omit<VersionedConversation, ConversationFloor> & {
  [Field in ConversationFloor]: VersionedConversation[Field] | null;
};

type OnboardingArgs = Omit<Functions["complete_onboarding"]["Args"], "p_pix_ct"> & {
  p_pix_ct: string | null;
};

type VendorChargesArgs = Functions["get_vendor_charges"]["Args"];
type VendorChargesFloor = "p_before_created_at" | "p_before_id";
type SealedVendorChargesArgs = Omit<VendorChargesArgs, VendorChargesFloor> & {
  [Field in VendorChargesFloor]: VendorChargesArgs[Field] | null;
};
type VendorChargesDayArgs = Functions["get_vendor_charges_today"]["Args"];
type VendorChargesDayFloor = "p_before_confirmed_at" | "p_before_id";
type SealedVendorChargesDayArgs = Omit<VendorChargesDayArgs, VendorChargesDayFloor> & {
  [Field in VendorChargesDayFloor]: VendorChargesDayArgs[Field] | null;
};

type FunctionArgs<Fn extends keyof Functions> = [Functions[Fn]["Args"]] extends [never]
  ? Record<string, never> | undefined
  : Functions[Fn]["Args"]
    | (Fn extends "get_ledger_conversation" ? SealedConversationArgs : never)
    | (Fn extends "complete_onboarding" ? OnboardingArgs : never)
    | (Fn extends "get_vendor_charges" ? SealedVendorChargesArgs : never)
    | (Fn extends "get_vendor_charges_today" ? SealedVendorChargesDayArgs : never);

let clientInstance: SupabaseClient<Database> | null = null;
/**
 * Account epoch for in-flight sync work. Every consumer that can publish into
 * the store after an await captures this before its request and re-checks it
 * before publishing, so a response belonging to a replaced account or a torn
 * down root is dropped instead of overwriting current data. Runtime only:
 * never persisted.
 */
let authGeneration = 0;
const authGenerationListeners = new Set<(generation: number) => void>();

export function getAuthGeneration(): number {
  return authGeneration;
}

export function onAuthGenerationChange(listener: (generation: number) => void): () => void {
  authGenerationListeners.add(listener);
  return () => {
    authGenerationListeners.delete(listener);
  };
}

export function advanceAuthGeneration(): number {
  authGeneration += 1;
  for (const listener of authGenerationListeners) listener(authGeneration);
  return authGeneration;
}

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

function normalizeError(error: unknown): LedgerError {
  const parsed = MessageErrorFields.safeParse(error);
  if (!parsed.success) return new LedgerError("unknown", { cause: error });
  return new LedgerError(codeFromMessage(parsed.data.message), { cause: error });
}

function responseError(error: unknown, status: number, requestedAt: number): LedgerError {
  if (status === 0) return networkFailure(error, requestedAt);
  if (status === 401) return new LedgerError("unauthenticated", { cause: error });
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
    expired.resolve({ data: null, error: new Error("ledger read deadline exceeded"), status: 0 });
  }, timeoutMs);
  try {
    return await Promise.race([start(controller.signal), expired.promise]);
  } finally {
    clearTimeout(timeout);
  }
}

export async function rpc<
  T,
  Fn extends keyof Functions = keyof Functions,
>(
  name: Fn,
  args: FunctionArgs<Fn>,
  decode: (raw: unknown) => ValidationResult<T, WireIssue>,
): Promise<T> {
  const requestedAt = pageLeavesSoFar();
  const isLedgerRead = name === "get_ledger_since" || name === "get_account_keys"
    || name === "get_group_keyring_state" || name === "get_my_keyring_state"
    || name === "get_ledger_portfolio_since" || name === "bootstrap_ledger"
    || name === "get_user_blocks";
  let result: RpcOutcome;
  try {
    const request = getSupabase().rpc(name, args as never);
    const deadlineMs = name === "bootstrap_ledger" ? BOOTSTRAP_DEADLINE_MS : LEDGER_SYNC_TIMEOUT_MS;
    const res = await (isLedgerRead ? withLedgerDeadline(deadlineMs, (signal) => request.abortSignal(signal)) : request);
    result = { data: res.data, error: res.error, status: res.status };
  } catch (caught) {
    throw normalizeError(caught);
  }

  if (result.error) {
    throw responseError(result.error, result.status, requestedAt);
  }

  const decoded = decode(result.data);
  if (!decoded.ok) {
    throw new LedgerError("invalid_wire", { cause: decoded.issue });
  }

  return decoded.value;
}

export async function rpcVoid<
  Fn extends keyof Functions = keyof Functions,
>(
  name: Fn,
  args: FunctionArgs<Fn>,
): Promise<void> {
  const requestedAt = pageLeavesSoFar();
  let result: { error: unknown; status: number };
  try {
    const res = await getSupabase().rpc(name, args as never);
    result = { error: res.error, status: res.status };
  } catch (caught) {
    throw normalizeError(caught);
  }

  if (result.error) {
    throw responseError(result.error, result.status, requestedAt);
  }
}

