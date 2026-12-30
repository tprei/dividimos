import "fake-indexeddb/auto";
import { createClient } from "@supabase/supabase-js";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useKeyStore } from "@/keys/application/keys-store";
import { deviceApprovalCode } from "@/keys/infrastructure/device-approval-code";
import { wipeKeystore } from "@/keys/infrastructure/key-database";
import { hpkeSeal } from "@/keys/infrastructure/key-wrapping";
import { accountBundleBytes, DEVICE_APPROVAL_INFO, deviceApprovalAad } from "@/keys/infrastructure/labels";
import { startNewSession } from "@/shared/backend/session";
import { fromPgBytea, toPgBytea, utf8 } from "@/shared/kernel/bytes";
import { DEVICE_ID, type Generated, keyRow, makeKeys, ME, VENDOR_SEED } from "@/test/keys-test-fixtures";
import { RealtimeServer } from "@/test/realtime-server";
import { UnlockPageClient } from "./unlock-page-client";

const REQUEST = "77777777-7777-4777-8777-777777777777";
const TOPIC = `realtime:user:${ME}`;
const OLD_PHONE_NONCE = new Uint8Array(32).fill(41);
const CREATED = "2026-12-27T19:12:04.000Z";
const SOON = { timeout: 10_000 };

type Step =
  | "create_device_approval_request"
  | "get_device_approval"
  | "reveal_device_approval"
  | "consume_device_approval"
  | "register_device";
type Loss = { step: Step; how: "signal drops" | "never answers" | "server is down" };
type Reply = { data: unknown; error: { message: string } | null; status: number };
type Args = { p_ephemeral_public_key: string; p_requester_nonce: string };

const realtime = new RealtimeServer();
let keys: Generated;
let server: {
  expiresAt: string;
  answeredByOldPhone: boolean;
  revealed: Args | null;
  sealedBundle: string | null;
  loses: Loss | null;
  calls: string[];
};

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@supabase/ssr", () => ({
  createBrowserClient: () => {
    const client = createClient("http://localhost:54321", "test-anon-key", {
      accessToken: async () => "session-token",
      realtime: { transport: realtime.transport },
    });
    return {
      rpc: (name: string, args: Args) => {
        const answer = reply(name, args);
        return Object.assign(answer, { abortSignal: () => answer });
      },
      channel: client.channel.bind(client),
      removeChannel: client.removeChannel.bind(client),
      realtime: client.realtime,
      auth: {
        getSession: async () => ({ data: { session: { user: { id: ME } } }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
      },
    };
  },
}));

function approvalStatus(): string {
  if (server.sealedBundle !== null) return "approved";
  if (server.revealed !== null) return "awaiting_bundle";
  return server.answeredByOldPhone ? "awaiting_reveal" : "awaiting_approver";
}

function stored(name: string, args: Args): unknown {
  switch (name) {
    case "get_account_keys":
      return [keyRow({ userId: ME, generation: 1, keys })];
    case "list_my_devices":
      return [
        {
          id: DEVICE_ID,
          label: "Celular antigo",
          createdAt: CREATED,
          lastSeenAt: CREATED,
          revokedAt: null,
          current: false,
        },
      ];
    case "list_account_key_backups":
      return [];
    case "create_device_approval_request":
      return { requestId: REQUEST, expiresAt: server.expiresAt };
    case "get_device_approval":
      return {
        status: approvalStatus(),
        approverNonce: server.answeredByOldPhone ? toPgBytea(OLD_PHONE_NONCE) : null,
      };
    case "reveal_device_approval":
      server.revealed = args;
      return null;
    case "consume_device_approval":
      return { status: "approved", sealedBundle: server.sealedBundle };
    case "register_device":
    case "cancel_device_approval":
      return null;
    case "get_my_keyring_state":
      return { groups: [], wraps: [], pending: [], epochs: [] };
    default:
      throw new Error(`unexpected rpc ${name}`);
  }
}

async function reply(name: string, args: Args): Promise<Reply> {
  server.calls.push(name);
  if (server.loses?.step !== name) return { data: stored(name, args), error: null, status: 200 };
  const { how } = server.loses;
  server.loses = null;
  if (how === "never answers") return Promise.withResolvers<Reply>().promise;
  if (how === "server is down") return { data: null, error: { message: "upstream connect error" }, status: 503 };
  return { data: null, error: { message: "TypeError: Failed to fetch" }, status: 0 };
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const asked = (name: string) => server.calls.filter((call) => call === name).length;

async function askTheOldPhone(): Promise<void> {
  render(<UnlockPageClient userId={ME} next="/app/profile" />);
  fireEvent.click(await screen.findByRole("button", { name: "Aprovar em outro aparelho" }, SOON));
  await waitFor(() => expect(asked("get_device_approval")).toBe(1), SOON);
  expect(await screen.findByText("Esperando o outro aparelho…")).toBeVisible();
  await waitFor(() => expect(realtime.hears(TOPIC)).toBe(true), SOON);
}

function answerOnTheOldPhone(): void {
  server.answeredByOldPhone = true;
  realtime.broadcast(TOPIC, "device_approval", { request_id: REQUEST });
}

async function sameCodeOnBothPhones(): Promise<Args> {
  await waitFor(() => expect(server.revealed).not.toBeNull(), SOON);
  const { revealed } = server;
  if (revealed === null) throw new Error("the new phone revealed nothing");
  const codeOnTheOldPhone = await deviceApprovalCode({
    userId: ME,
    requestId: REQUEST,
    approverNonce: OLD_PHONE_NONCE,
    ephemeralPublicRaw: fromPgBytea(revealed.p_ephemeral_public_key),
    requesterNonce: fromPgBytea(revealed.p_requester_nonce),
  });
  const readAloud = codeOnTheOldPhone
    .split(" ")
    .map((group) => [...group].join(" "))
    .join(", ");
  expect(await screen.findByText(readAloud, {}, SOON)).toBeInTheDocument();
  return revealed;
}

async function approveOnTheOldPhone(revealed: Args, loses: Loss | null = null): Promise<void> {
  const sealedBundle = await hpkeSeal({
    recipientPublicRaw: fromPgBytea(revealed.p_ephemeral_public_key),
    info: utf8(DEVICE_APPROVAL_INFO),
    aad: deviceApprovalAad(ME, REQUEST),
    plaintext: accountBundleBytes(ME, 1, keys.identity.privatePkcs8, keys.encryption.privatePkcs8, VENDOR_SEED),
  });
  server.loses = loses;
  server.sealedBundle = toPgBytea(sealedBundle);
  realtime.broadcast(TOPIC, "device_approval", { request_id: REQUEST });
}

describe("a new phone approved on the old one while its signal is weak", () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  beforeEach(async () => {
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    router.replace.mockReset();
    startNewSession();
    useKeyStore.getState().reset();
    await wipeKeystore(ME);
    keys = await makeKeys();
    server = {
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
      answeredByOldPhone: false,
      revealed: null,
      sealedBundle: null,
      loses: null,
      calls: [],
    };
  });

  it("opens the accounts right after the approval when every request is answered", async () => {
    await askTheOldPhone();
    answerOnTheOldPhone();
    await approveOnTheOldPhone(await sameCodeOnBothPhones());

    await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith("/app/profile"), SOON);
    expect(useKeyStore.getState()).toMatchObject({ status: "ready", account: { userId: ME, generation: 1 } });
  });

  it.each([
    ["the signal drops during the check", { step: "get_device_approval", how: "signal drops" }],
    ["the check is never answered", { step: "get_device_approval", how: "never answers" }],
    ["the server is down for the check", { step: "get_device_approval", how: "server is down" }],
    ["the signal drops as the keys arrive", { step: "consume_device_approval", how: "signal drops" }],
    ["the keys never arrive", { step: "consume_device_approval", how: "never answers" }],
    ["the server is down as the keys arrive", { step: "consume_device_approval", how: "server is down" }],
    ["the signal drops while the new phone registers", { step: "register_device", how: "signal drops" }],
    ["the registration of the new phone is never answered", { step: "register_device", how: "never answers" }],
  ] as const)("opens the accounts on its own when %s", async (_case, loses) => {
    await askTheOldPhone();
    answerOnTheOldPhone();
    await approveOnTheOldPhone(await sameCodeOnBothPhones(), loses);
    await waitFor(() => expect(server.loses).toBeNull(), SOON);
    expect(router.replace).not.toHaveBeenCalled();

    await wait(25_000);

    await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith("/app/profile"), SOON);
    expect(useKeyStore.getState()).toMatchObject({ status: "ready", account: { userId: ME, generation: 1 } });
    const asksOnceOpen = asked("get_device_approval");
    await wait(30_000);
    expect(asked("get_device_approval")).toBe(asksOnceOpen);
  });

  it.each([
    ["the check", { step: "get_device_approval", how: "signal drops" }],
    ["the reveal", { step: "reveal_device_approval", how: "never answers" }],
  ] as const)("shows the code when %s after the old phone answered is lost", async (_case, loses) => {
    await askTheOldPhone();
    server.loses = loses;
    answerOnTheOldPhone();
    await waitFor(() => expect(server.loses).toBeNull(), SOON);

    await wait(25_000);

    await sameCodeOnBothPhones();
  });

  it("keeps the request when the server is down for a moment before the old phone answers", async () => {
    await askTheOldPhone();
    server.loses = { step: "get_device_approval", how: "server is down" };
    await wait(6_000);
    expect(server.loses).toBeNull();
    expect(screen.getByText("Esperando o outro aparelho…")).toBeVisible();

    answerOnTheOldPhone();
    await approveOnTheOldPhone(await sameCodeOnBothPhones());

    await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith("/app/profile"), SOON);
  });

  it("lets the person ask again when the request itself is never answered", async () => {
    server.loses = { step: "create_device_approval_request", how: "never answers" };
    render(<UnlockPageClient userId={ME} next="/app/profile" />);
    fireEvent.click(await screen.findByRole("button", { name: "Aprovar em outro aparelho" }, SOON));
    await waitFor(() => expect(server.loses).toBeNull(), SOON);
    await wait(16_000);
    expect(await screen.findByRole("alert", {}, SOON)).toHaveTextContent(
      "Não deu para falar com o servidor. Tente de novo.",
    );

    fireEvent.click(screen.getByRole("button", { name: "Aprovar em outro aparelho" }));

    await waitFor(() => expect(asked("get_device_approval")).toBe(1), SOON);
    expect(asked("create_device_approval_request")).toBe(2);
  });

  it("asks nothing more once the person cancels", async () => {
    await askTheOldPhone();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    await screen.findByRole("button", { name: "Aprovar em outro aparelho" }, SOON);
    const asksWhenCancelled = asked("get_device_approval");

    await wait(30_000);

    expect(asked("get_device_approval")).toBe(asksWhenCancelled);
  });
});
