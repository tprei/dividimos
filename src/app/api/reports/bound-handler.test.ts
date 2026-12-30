import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { toPgBytea, utf8 } from "@/shared/kernel/bytes";
import { openChat, sealChat } from "@/groups/infrastructure/message-format";
import { type ChatScope } from "@/groups/domain/message";
import { sha256 } from "@/keys/infrastructure/hash";
import { generateIdentityKeyPair, importSigningKey } from "@/keys/infrastructure/signing";
import { AppError } from "@/shared/backend/api-error";
import { enforceRateLimit } from "@/shared/backend/rate-limit";
import type { LiveReportChatBinding } from "@/conversations/infrastructure/report-evidence";
import { sendBoundReportToTelegram } from "@/conversations/server/deliver-report";
import type { BoundReportInput } from "@/conversations/domain/report";
import { createAdminClient } from "@/shared/backend/supabase-admin";
import { postBoundReport } from "./bound-handler";

const REPORTER_ID = "00000000-0000-4000-8000-000000000001";
const MESSAGE_ID = "00000000-0000-4000-8000-000000000002";
const REPORT_ID = "00000000-0000-4000-8000-000000000003";
const SCOPE: ChatScope = {
  groupId: "00000000-0000-4000-8000-000000000004",
  clientId: "00000000-0000-4000-8000-000000000005",
  senderId: "00000000-0000-4000-8000-000000000006",
  senderGeneration: 2,
  epoch: 3,
};
const PROFILE = {
  targetUserId: SCOPE.senderId,
  messageId: null,
  reason: "assedio",
  details: null,
  evidence: null,
} satisfies BoundReportInput;
const RECEIPT = {
  report_id: REPORT_ID,
  reason: "assedio" as const,
  details: null,
  message_snapshot: null,
  notified_at: null,
  reporter_handle: "denunciante",
  target_handle: "denunciado",
  group_id: null,
};
const NOTIFIED_AT = "2026-11-02T05:23:00.123456+00:00";
const PG_NOTIFIED_AT = "2026-11-02 05:23:00.123456+00";
const EXACT_TEXT = "\uFEFF \te\u0301😀\r\n ";
const CAP = 32 * 1024;
const REPORTS_URL = "http://localhost/api/reports";
const TEST_TOKEN = "bound_reports_test_token";
const TEST_CHAT = "424242";

const getClaims = vi.fn();
const rpc = vi.fn();
const readBinding = vi.fn();
const writeReport = vi.fn();
const markNotified = vi.fn();
const from = vi.fn();
const select = vi.fn();
const eq = vi.fn();
const maybeSingle = vi.fn();
const telegram = vi.fn<typeof fetch>();

vi.mock("@/shared/backend/supabase-server", () => ({ createClient: async () => ({ auth: { getClaims } }) }));
vi.mock("@/shared/backend/supabase-admin", () => ({ createAdminClient: vi.fn(() => ({ rpc, from })) }));
vi.mock("@/shared/backend/rate-limit", () => ({ enforceRateLimit: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", telegram);
  vi.stubEnv("ALERT_TELEGRAM_BOT_TOKEN", TEST_TOKEN);
  vi.stubEnv("ALERT_TELEGRAM_CHAT_ID", TEST_CHAT);
  vi.mocked(enforceRateLimit).mockResolvedValue(undefined);
  getClaims.mockResolvedValue({ data: { claims: { sub: REPORTER_ID } }, error: null });
  rpc.mockImplementation((name: string) => {
    if (name === "read_report_chat_binding") return readBinding();
    if (name === "report_content") return { single: writeReport };
    if (name === "mark_report_notified") return markNotified();
    throw new Error(`Unexpected RPC: ${name}`);
  });
  from.mockReturnValue({ select });
  select.mockReturnValue({ eq });
  eq.mockReturnValue({ eq, maybeSingle });
  maybeSingle.mockResolvedValue({ data: null, error: null });
  readBinding.mockResolvedValue({ data: null, error: null });
  writeReport.mockResolvedValue({ data: RECEIPT, error: null });
  markNotified.mockResolvedValue({ error: null });
  telegram.mockImplementation(async () => Response.json({ ok: true }));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function jsonRequest(input: BoundReportInput): Request {
  return new Request(REPORTS_URL, { method: "POST", body: JSON.stringify(input) });
}

function streamedRequest(chunks: Uint8Array[], headers?: HeadersInit) {
  const cancel = vi.fn();
  const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
    const chunk = chunks.shift();
    if (chunk) controller.enqueue(chunk);
    else controller.close();
  });
  const body = new ReadableStream({ pull, cancel }, { highWaterMark: 0 });
  const init: RequestInit & { duplex: "half" } = { method: "POST", body, headers, duplex: "half" };
  return { request: new Request(REPORTS_URL, init), pull, cancel };
}

async function expectFailure(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject({ error: { code } });
}

function reported(text: string, notified_at: string | null = null) {
  return {
    kind: "reported",
    report: {
      ...RECEIPT,
      notified_at,
      reason: "outro",
      details: "Detalhes aceitos",
      group_id: SCOPE.groupId,
      message_snapshot: text,
    },
  };
}

function messageInput(text: string): Extract<BoundReportInput, { messageId: string }> {
  return { ...PROFILE, messageId: MESSAGE_ID, evidence: { text, salt: "A".repeat(43) } };
}

async function liveMessage() {
  const author = await generateIdentityKeyPair();
  const signingKey = await importSigningKey(author.privatePkcs8);
  const key = await importAeadKey(generateSymmetricKeyBytes());
  const envelope = await sealChat({ scope: SCOPE, key, signingKey, text: EXACT_TEXT });
  const { text, salt } = await openChat({ envelope, key, identityPublicRaw: author.publicRaw });
  const binding: LiveReportChatBinding = {
    kind: "live",
    groupId: envelope.groupId,
    clientId: envelope.clientId,
    epoch: envelope.epoch,
    senderGeneration: envelope.senderGeneration,
    ctDigest: toPgBytea(await sha256(envelope.ct)),
    commitment: toPgBytea(envelope.commitment),
    authorSignature: toPgBytea(envelope.signature),
  };
  readBinding.mockResolvedValue({ data: binding, error: null });
  maybeSingle.mockResolvedValue({ data: { identity_public_key: toPgBytea(author.publicRaw) }, error: null });
  return { binding, input: { ...messageInput(text), evidence: { text, salt } } };
}

function expectDelivered() {
  expect(rpc).toHaveBeenLastCalledWith("mark_report_notified", { p_report_id: REPORT_ID });
  expect(telegram).toHaveBeenCalledOnce();
}

function telegramBody(index = 0): unknown {
  return JSON.parse(String(telegram.mock.calls[index]?.[1]?.body));
}

function expectNoWriteOrDelivery() {
  expect(writeReport).not.toHaveBeenCalled();
  expect(telegram).not.toHaveBeenCalled();
  expect(markNotified).not.toHaveBeenCalled();
}

describe("postBoundReport", () => {
  it("authenticates and spends the claims-bound rate limit before reading the body", async () => {
    getClaims.mockResolvedValueOnce({ data: null, error: { message: "invalid claims" } });
    const denied = streamedRequest([utf8("invalid JSON")]);
    await expectFailure(await postBoundReport(denied.request), 401, "unauthenticated");
    expect(denied.pull).not.toHaveBeenCalled();
    expect(enforceRateLimit).not.toHaveBeenCalled();

    for (const [error, status, code] of [
      [new AppError("RATE_LIMIT_EXCEEDED", "limited"), 429, "report_rate_limited"],
      [new Error("offline"), 503, "report_rate_limit_unavailable"],
    ] as const) {
      vi.mocked(enforceRateLimit).mockRejectedValueOnce(error);
      const blocked = streamedRequest([utf8("invalid JSON")]);
      await expectFailure(await postBoundReport(blocked.request), status, code);
      expect(enforceRateLimit).toHaveBeenLastCalledWith("reports.create", REPORTER_ID);
      expect(blocked.pull).not.toHaveBeenCalled();
    }
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("accepts exactly 32 KiB including a UTF-8 scalar split across chunks", async () => {
    const json = utf8(JSON.stringify({ ...PROFILE, details: "😀" }));
    const split = json.indexOf(0xf0) + 1;
    const { request } = streamedRequest([
      json.subarray(0, split),
      json.subarray(split),
      utf8(" ".repeat(CAP - json.length)),
    ]);
    writeReport.mockResolvedValue({ data: { ...RECEIPT, details: "😀" }, error: null });
    const response = await postBoundReport(request);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ reportId: REPORT_ID, delivered: true });
    expect(rpc).toHaveBeenNthCalledWith(1, "report_content", {
      p_reporter_id: REPORTER_ID,
      p_target_user_id: SCOPE.senderId,
      p_reason: "assedio",
      p_details: "😀",
      p_message_id: null,
      p_message_snapshot: null,
      p_commitment: null,
      p_ct_digest: null,
    });
    expect(from).not.toHaveBeenCalled();
    expectDelivered();
    expect(telegramBody()).toMatchObject({ text: expect.stringContaining("Grupo: Sem grupo disponível") });
  });

  it.each([undefined, { "content-length": "1" }])(
    "rejects one byte over the stream cap with headers %j",
    async (headers) => {
      const json = JSON.stringify(PROFILE);
      const { request, cancel, pull } = streamedRequest([utf8(json.padEnd(CAP)), utf8(" "), utf8("unread")], headers);
      await expectFailure(await postBoundReport(request), 400, "invalid_argument");
      expect(pull).toHaveBeenCalledTimes(2);
      expect(cancel).toHaveBeenCalledOnce();
      const declared = streamedRequest([utf8(json)], { "content-length": String(CAP + 1) });
      await expectFailure(await postBoundReport(declared.request), 400, "invalid_argument");
      expect(declared.pull).not.toHaveBeenCalled();
      await expectFailure(await postBoundReport(new Request(REPORTS_URL, { method: "POST" })), 400, "invalid_argument");
      expect(createAdminClient).not.toHaveBeenCalled();
    },
  );

  it("rejects malformed UTF-8 instead of silently reporting replacement text", async () => {
    const json = JSON.stringify({ ...PROFILE, details: "!" });
    const split = json.indexOf("!");
    for (const chunks of [
      [utf8(json.slice(0, split)), Uint8Array.of(0xff), utf8(json.slice(split + 1))],
      [utf8(json), Uint8Array.of(0xf0, 0x9f)],
    ]) {
      const { request } = streamedRequest(chunks);
      await expectFailure(await postBoundReport(request), 400, "invalid_argument");
    }
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("writes a real signed opening unchanged using the author's historical generation", async () => {
    const { input, binding } = await liveMessage();
    writeReport.mockResolvedValue({ data: reported(EXACT_TEXT).report, error: null });
    const response = await postBoundReport(jsonRequest(input));
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenNthCalledWith(1, "read_report_chat_binding", {
      p_reporter_id: REPORTER_ID,
      p_target_user_id: SCOPE.senderId,
      p_message_id: MESSAGE_ID,
    });
    expect(from).toHaveBeenCalledWith("account_keys");
    expect(select).toHaveBeenCalledWith("identity_public_key");
    expect(eq.mock.calls).toEqual([
      ["user_id", SCOPE.senderId],
      ["generation", SCOPE.senderGeneration],
    ]);
    expect(rpc).toHaveBeenNthCalledWith(2, "report_content", {
      p_reporter_id: REPORTER_ID,
      p_target_user_id: SCOPE.senderId,
      p_message_id: MESSAGE_ID,
      p_reason: "assedio",
      p_details: null,
      p_message_snapshot: EXACT_TEXT,
      p_commitment: binding.commitment,
      p_ct_digest: binding.ctDigest,
    });
    expectDelivered();
  });

  it("refuses a false opening without persisting or notifying", async () => {
    const { input } = await liveMessage();
    await expectFailure(
      await postBoundReport(
        jsonRequest({
          ...input,
          evidence: { ...input.evidence, text: EXACT_TEXT.normalize("NFC") },
        }),
      ),
      400,
      "invalid_argument",
    );
    expect(maybeSingle).toHaveBeenCalledOnce();
    expectNoWriteOrDelivery();
  });

  it("rejects malformed service bindings and mismatched write scopes", async () => {
    const { input, binding } = await liveMessage();
    const baseReported = reported(EXACT_TEXT).report;
    for (const badBinding of [
      { ...binding, ctDigest: "invalid" },
      { kind: "reported", report: { ...baseReported, group_id: null } },
      { kind: "reported", report: { ...baseReported, message_snapshot: "" } },
      { kind: "reported", report: { ...baseReported, notified_at: "not-a-timestamp" } },
    ]) {
      readBinding.mockResolvedValueOnce({ data: badBinding, error: null });
      await expectFailure(await postBoundReport(jsonRequest(input)), 500, "invalid_wire");
    }
    expect(from).not.toHaveBeenCalled();
    expectNoWriteOrDelivery();

    writeReport.mockResolvedValueOnce({ data: { ...baseReported, group_id: SCOPE.clientId }, error: null });
    await expectFailure(await postBoundReport(jsonRequest(input)), 500, "invalid_wire");
    writeReport.mockResolvedValueOnce({ data: { ...RECEIPT, group_id: SCOPE.groupId }, error: null });
    await expectFailure(await postBoundReport(jsonRequest(PROFILE)), 500, "invalid_wire");
    expect(writeReport).toHaveBeenCalledTimes(2);
    expect(telegram).not.toHaveBeenCalled();
    expect(markNotified).not.toHaveBeenCalled();
  });

  it("maps binding, author key, and write race failures without writing or notifying", async () => {
    const { input } = await liveMessage();
    for (const [error, status, code] of [
      [{ code: "P0001", message: "not_a_member" }, 403, "not_a_member"],
      [{ code: "P0001", message: "account_deleted" }, 403, "account_deleted"],
      [{ code: "P0001", message: "message_not_found" }, 404, "message_not_found"],
      [{ code: "22P02", message: "invalid input syntax" }, 400, "invalid_argument"],
    ] as const) {
      readBinding.mockResolvedValueOnce({ data: null, error });
      await expectFailure(await postBoundReport(jsonRequest(input)), status, code);
    }
    expect(from).not.toHaveBeenCalled();

    maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    await expectFailure(await postBoundReport(jsonRequest(input)), 500, "invalid_wire");
    maybeSingle.mockResolvedValueOnce({ data: null, error: { message: "db down" } });
    await expectFailure(await postBoundReport(jsonRequest(input)), 500, "unknown");
    expectNoWriteOrDelivery();

    writeReport.mockResolvedValueOnce({ data: null, error: { code: "P0001", message: "message_not_found" } });
    await expectFailure(await postBoundReport(jsonRequest(input)), 404, "message_not_found");
    expect(telegram).not.toHaveBeenCalled();
    expect(markNotified).not.toHaveBeenCalled();
  });

  it("returns the stored notified receipt with no author lookup, rewrite, or resend", async () => {
    for (const notifiedAt of [NOTIFIED_AT, PG_NOTIFIED_AT]) {
      readBinding.mockResolvedValueOnce({ data: reported(EXACT_TEXT, notifiedAt), error: null });
      const response = await postBoundReport(jsonRequest(messageInput(EXACT_TEXT)));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ reportId: REPORT_ID, delivered: true });
    }
    expect(from).not.toHaveBeenCalled();
    expectNoWriteOrDelivery();
  });

  it("does not replay a retained receipt for nonidentical submitted text", async () => {
    readBinding.mockResolvedValue({ data: reported(EXACT_TEXT), error: null });
    await expectFailure(await postBoundReport(jsonRequest(messageInput(EXACT_TEXT.trim()))), 400, "invalid_argument");
    expect(from).not.toHaveBeenCalled();
    expectNoWriteOrDelivery();
  });

  it("retries Telegram from the persisted snapshot and retains delivery and receipt failures", async () => {
    const text = `linha\n${"m".repeat(500)}`;
    const stored = reported(text);
    readBinding.mockResolvedValue({
      data: { ...stored, report: { ...stored.report, details: "d".repeat(301) } },
      error: null,
    });
    const input = { ...messageInput(text), details: "Não substituir" };
    telegram.mockResolvedValueOnce(Response.json({ ok: false }));
    markNotified.mockResolvedValueOnce({ error: { message: "write failed" } });
    markNotified.mockRejectedValueOnce(new Error("unavailable"));
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await expectFailure(await postBoundReport(jsonRequest(input)), 503, "report_delivery_failed");
      expect(markNotified).not.toHaveBeenCalled();
      await expectFailure(await postBoundReport(jsonRequest(input)), 503, "report_delivery_failed");
      await expectFailure(await postBoundReport(jsonRequest(input)), 503, "report_delivery_failed");
      const response = await postBoundReport(jsonRequest(input));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ reportId: REPORT_ID, delivered: true });
    } finally {
      log.mockRestore();
    }
    expect(from).not.toHaveBeenCalled();
    expect(writeReport).not.toHaveBeenCalled();
    expect(markNotified).toHaveBeenCalledTimes(3);
    expect(telegram).toHaveBeenCalledTimes(4);
    expect(telegram.mock.calls[0]?.[0]).toBe(`https://api.telegram.org/bot${TEST_TOKEN}/sendMessage`);
    expect(telegramBody()).toEqual({
      chat_id: TEST_CHAT,
      text: [
        `Denúncia Dividimos: ${REPORT_ID}`,
        "Motivo: Outro motivo",
        "Quem denunciou: denunciante",
        "Pessoa denunciada: denunciado",
        `Grupo: ${SCOPE.groupId}`,
        `Mensagem: linha ${"m".repeat(494)}…`,
        `Detalhes: ${"d".repeat(300)}…`,
        "Revisar no Supabase em até 24 horas.",
      ].join("\n"),
      link_preview_options: { is_disabled: true },
    });
    expect(new Set(telegram.mock.calls.map(([, options]) => options?.body)).size).toBe(1);
  });

  it("sends the group id in place of a group name", async () => {
    await sendBoundReportToTelegram({ ...RECEIPT, group_id: SCOPE.groupId });
    expect(telegram).toHaveBeenCalledTimes(1);
    expect(telegramBody()).toMatchObject({ text: expect.stringContaining(`Grupo: ${SCOPE.groupId}`) });
  });
});
