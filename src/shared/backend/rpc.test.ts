// @vitest-environment happy-dom
import { createClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ValidationResult } from "@/shared/kernel/result";
import type { Database } from "@/shared/backend/database";
import type { WireIssue } from "@/shared/kernel/wire";
import { rpc, rpcVoid } from "./rpc";

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
const GROUP = "10000000-0000-4000-8000-000000000001";
const PAYMENT = "20000000-0000-4000-8000-000000000001";
const BILL = {
  p_group_id: GROUP, p_expense_id: PAYMENT, p_version_no: 1, p_epoch: 1, p_author_generation: 1, p_schema_version: 1,
  p_lifecycle: "active", p_participant_user_ids: [GROUP], p_money_ct: "\\x00", p_content_ct: "\\x00",
  p_prev_hash: "\\x00", p_signature: "\\x00", p_version_hash: "\\x00", p_guest_ids: [],
} satisfies Database["public"]["Functions"]["append_expense_version"]["Args"];

vi.mock("@supabase/ssr", () => ({
  createBrowserClient: () => ({ rpc: mocks.rpc }),
}));

function acceptAnything(raw: unknown): ValidationResult<unknown, WireIssue> {
  return { ok: true, value: raw };
}

function respondWith(status: number, message: string, code = "42501") {
  mocks.rpc.mockReturnValue(queryResolving({
    data: null,
    error: { code, message, details: null, hint: null },
    status,
  }));
}

function queryResolving(response: unknown) {
  const settled = Promise.resolve(response);
  return Object.assign(settled, { abortSignal: () => settled });
}

describe("rpc failures", () => {
  beforeEach(() => {
    mocks.rpc.mockReset();
  });

  it.each([
    ["rpc", () => rpc("bootstrap_ledger", { p_chat_version: 1 }, acceptAnything)],
    ["rpcVoid", () => rpcVoid("bootstrap_ledger", { p_chat_version: 1 })],
  ])("%s reads a sessionless 401 as unauthenticated", async (_name, call) => {
    respondWith(401, "permission denied for function bootstrap_ledger");

    await expect(call()).rejects.toMatchObject({ code: "unauthenticated" });
  });

  it("does not read a signed-in 403 as a sign-out", async () => {
    respondWith(403, "permission denied for function bootstrap_ledger");

    await expect(rpc("bootstrap_ledger", { p_chat_version: 1 }, acceptAnything)).rejects.not.toMatchObject({
      code: "unauthenticated",
    });
  });

  it("reads a request that never reached the server as offline", async () => {
    respondWith(0, "TypeError: Load failed", "");

    await expect(rpc("bootstrap_ledger", { p_chat_version: 1 }, acceptAnything)).rejects.toMatchObject({
      code: "network",
    });
  });

  it.each([
    ["get_ledger_since", 15_000, () => rpc("get_ledger_since", { p_group_id: GROUP, p_after_seq: 0 }, acceptAnything)],
    ["get_account_keys", 15_000, () => rpc("get_account_keys", { p_user_ids: [GROUP] }, acceptAnything)],
    ["get_group_keyring_state", 15_000, () => rpc("get_group_keyring_state", { p_group_id: GROUP }, acceptAnything)],
    ["get_my_keyring_state", 15_000, () => rpc("get_my_keyring_state", {}, acceptAnything)],
    ["get_user_blocks", 15_000, () => rpc("get_user_blocks", {}, acceptAnything)],
    ["get_ledger_activity", 15_000, () => rpc("get_ledger_activity", { p_before_id: 9 }, acceptAnything)],
    ["get_assignment_room_key", 15_000, () => rpc("get_assignment_room_key", { p_room_id: GROUP }, acceptAnything)],
    ["get_group_ledger_metadata", 15_000, () =>
      rpc("get_group_ledger_metadata", { p_group_id: GROUP, p_chat_version: 1 }, acceptAnything)],
    ["get_ledger_conversation", 45_000, () =>
      rpc("get_ledger_conversation", {
        p_group_id: GROUP, p_message_before_created_at: null, p_message_before_id: null,
        p_event_before_created_at: null, p_event_before_id: null, p_limit: 50, p_chat_version: 1,
      }, acceptAnything)],
    ["get_expense_content_versions", 45_000, () =>
      rpc("get_expense_content_versions", { p_group_id: GROUP, p_versions: [] }, acceptAnything)],
    ["bootstrap_ledger", 45_000, () => rpc("bootstrap_ledger", { p_chat_version: 1 }, acceptAnything)],
    ["append_settlement", 25_000, () =>
      rpc("append_settlement", {
        p_group_id: GROUP, p_settlement_id: PAYMENT, p_operation_id: PAYMENT, p_from_kind: "user", p_from_id: GROUP,
        p_to_user_id: GROUP, p_epoch: 1, p_author_generation: 1, p_schema_version: 1, p_money_ct: "\\x00",
        p_signature: "\\x00", p_allow_overpay: false,
      }, acceptAnything)],
    ["append_settlement_void", 25_000, () =>
      rpc("append_settlement_void", {
        p_settlement_id: PAYMENT, p_author_generation: 1, p_signature: "\\x00",
      }, acceptAnything)],
    ["append_expense_version", 45_000, () => rpc("append_expense_version", BILL, acceptAnything)],
    ["append_room_expense_version", 45_000, () =>
      rpc("append_room_expense_version", { p_room_id: GROUP, p_version: BILL, p_room_bill_ct: "\\x00" }, acceptAnything)],
    ["create_device_approval_request", 15_000, () =>
      rpc("create_device_approval_request", { p_device_label: "Android", p_commitment: "\\x00" }, acceptAnything)],
    ["get_device_approval", 15_000, () => rpc("get_device_approval", { p_request_id: GROUP }, acceptAnything)],
    ["reveal_device_approval", 15_000, () =>
      rpcVoid("reveal_device_approval", {
        p_request_id: GROUP, p_ephemeral_public_key: "\\x00", p_requester_nonce: "\\x00",
      })],
    ["consume_device_approval", 15_000, () => rpc("consume_device_approval", { p_request_id: GROUP }, acceptAnything)],
    ["register_device", 15_000, () => rpcVoid("register_device", { p_label: "Android" })],
  ] as const)("aborts a stalled %s response body after %i ms as a network error", async (_name, deadlineMs, call) => {
    vi.useFakeTimers();
    try {
      const started = Promise.withResolvers<AbortSignal | null>();
      const transport = createClient<Database>("https://example.test", "test-key", {
        accessToken: async () => null,
        global: {
          async fetch(_input, init) {
            const signal = init?.signal ?? null;
            started.resolve(signal);
            return new Response(new ReadableStream({
              start(body) {
                signal?.addEventListener("abort", () => body.error(signal.reason), { once: true });
              },
            }));
          },
        },
      });
      mocks.rpc.mockImplementation(transport.rpc.bind(transport));

      const outcome = call().catch((error: unknown) => error);
      const signal = await started.promise;
      expect(signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(deadlineMs - 1);
      expect(signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(signal?.aborted).toBe(true);
      expect(await outcome).toMatchObject({ name: "RequestError", code: "network" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("fails a ledger read whose access token never settles as a network error", async () => {
    vi.useFakeTimers();
    try {
      const transport = createClient<Database>("https://example.test", "test-key", {
        accessToken: () => Promise.withResolvers<null>().promise,
      });
      mocks.rpc.mockImplementation(transport.rpc.bind(transport));

      const outcome = rpc("bootstrap_ledger", { p_chat_version: 1 }, acceptAnything).catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(44_999);
      expect(await Promise.race([outcome, Promise.resolve("pending")])).toBe("pending");
      await vi.advanceTimersByTimeAsync(1);
      expect(await outcome).toMatchObject({ name: "RequestError", code: "network" });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("rpc failures around a page leave", () => {
  beforeEach(() => {
    mocks.rpc.mockReset();
  });

  it("marks a request the page left while it was in flight as abandoned", async () => {
    const response = Promise.withResolvers<unknown>();
    mocks.rpc.mockReturnValue(queryResolving(response.promise));

    const outcome = rpcVoid("bootstrap_ledger", { p_chat_version: 1 }).catch((error: unknown) => error);
    window.dispatchEvent(new Event("pagehide"));
    response.resolve({
      data: null,
      error: { code: "", message: "TypeError: Failed to fetch", details: null, hint: null },
      status: 0,
    });

    expect(await outcome).toMatchObject({ name: "RequestError", code: "network", abandoned: true });
  });

  it("keeps a request that started after the last page leave a live network failure", async () => {
    window.dispatchEvent(new Event("pagehide"));
    respondWith(0, "TypeError: Failed to fetch", "");

    await expect(rpcVoid("bootstrap_ledger", { p_chat_version: 1 })).rejects.toMatchObject({
      code: "network",
      abandoned: false,
    });
  });
});
