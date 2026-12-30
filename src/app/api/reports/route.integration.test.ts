import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decodeSealedChatRow } from "@/groups/infrastructure/message-wire";
import { decodeSealedLedgerConversation } from "@/conversations/infrastructure/conversation-wire";
import type { BoundReportInput, ReportMessageEvidence } from "@/conversations/domain/report";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import { createTestChatActor, createTestUsers, withPg, type TestUser } from "@/test/integration-helpers";
import { adminClient, isIntegrationTestReady } from "@/test/integration-setup";
import { POST as reportsPost } from "./route";

vi.mock("server-only", () => ({}));
vi.stubEnv("RATE_LIMIT_DISABLED", "0");

let currentUserId = "";
vi.mock("@/shared/backend/supabase-server", () => ({
  createClient: vi.fn().mockResolvedValue({
    auth: {
      getClaims: () => Promise.resolve({ data: { claims: { sub: currentUserId } }, error: null }),
    },
  }),
}));

const ALERT_TOKEN = "reports-route-test-bot-token";
const ALERT_CHAT = "424242";
const TELEGRAM_URL = "https://api.telegram.org/bot";
const GROUP_NAME = "Grupo rota denúncias";
const MESSAGE_TEXT = "  mensagem denunciável da rota: e\u0301 😀\nsegunda linha  ";
const acceptTelegram = () => Response.json({ ok: true, result: { message_id: 1 } });

let telegramReply: (init?: RequestInit) => Response | Promise<Response> = acceptTelegram;
let failReceiptRpc = false;
let failRateLimitRpc = false;
const telegramCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
const attemptedSubjects = new Set<string>();
const realFetch = globalThis.fetch;

async function fetchInterceptor(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = input instanceof Request ? input.url : String(input);
  if (url.includes("api.telegram.org")) {
    telegramCalls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : {} });
    return telegramReply(init);
  }
  if (url.includes("/rest/v1/rpc/mark_report_notified") && failReceiptRpc) {
    return Response.json({ message: "receipt rpc unavailable" }, { status: 500 });
  }
  if (url.includes("/rest/v1/rpc/increment_rate_limit") && failRateLimitRpc) {
    return Response.json({ message: "rate limit rpc unavailable" }, { status: 500 });
  }
  return realFetch(input, init);
}

function postAs(reporter: TestUser | null, body: unknown): Promise<Response> {
  currentUserId = reporter?.id ?? "";
  if (reporter) attemptedSubjects.add(reporter.id);
  return reportsPost(
    new Request("http://localhost/api/reports", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

async function expectFailure(response: Response, status: number, code: string): Promise<void> {
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject({ error: { code } });
}

function profileInput(targetUserId: string): Extract<BoundReportInput, { messageId: null }> {
  return { targetUserId, messageId: null, reason: "assedio", details: null, evidence: null };
}

interface MessageScene {
  host: TestUser;
  member: TestUser;
  outsider: TestUser;
  groupId: string;
  input: Extract<BoundReportInput, { messageId: string }>;
  sendAndOpen: (text: string) => Promise<{ messageId: string; evidence: ReportMessageEvidence }>;
}

async function createScene(): Promise<MessageScene> {
  const [host, member, outsider] = await createTestUsers(3);
  const groupId = await createKeyedGroup({ owner: host, accepted: [member], name: GROUP_NAME });
  const [author, viewer] = await Promise.all([createTestChatActor(host), createTestChatActor(member)]);
  const viewerClient: SupabaseClient = viewer.client;

  async function sendAndOpen(text: string) {
    const sealed = await author.chat.seal({ groupId, text });
    const sent = actorRpcValue(await author.client.rpc("send_message", sealed.args), decodeSealedChatRow);
    const page = actorRpcValue(
      await viewerClient.rpc("get_ledger_conversation", {
        p_group_id: groupId,
        p_message_before_created_at: null,
        p_message_before_id: null,
        p_event_before_created_at: null,
        p_event_before_id: null,
        p_limit: 10,
        p_chat_version: 1,
      }),
      decodeSealedLedgerConversation,
    );
    const row = page.messages.find((message) => message.id === sent.id);
    if (!row || row.erased) throw new Error("Viewer did not receive the live message");
    const opened = await viewer.chat.open(row);
    if (opened.erased) throw new Error("Viewer did not open the live message");
    expect(opened.content).toBe(text);
    return { messageId: opened.id, evidence: { text: opened.content, salt: opened.evidence.salt } };
  }

  const opened = await sendAndOpen(MESSAGE_TEXT);
  return { host, member, outsider, groupId, input: { ...profileInput(host.id), ...opened }, sendAndOpen };
}

async function eraseMessage(messageId: string): Promise<void> {
  if (!adminClient) throw new Error("Service role key missing");
  const row = actorRpcValue(
    await adminClient.rpc("erase_chat_message", { p_message_id: messageId }),
    decodeSealedChatRow,
  );
  expect(row).toMatchObject({ id: messageId, erased: true });
}

type StoredReport = {
  id: string;
  target_user_id: string;
  message_id: string | null;
  group_id: string | null;
  reason: string;
  details: string | null;
  message_snapshot: string | null;
  notified_at: Date | null;
};

function reportsFor(reporterId: string): Promise<StoredReport[]> {
  return withPg(async (pg) => {
    const { rows } = await pg.query<StoredReport>(
      `select id, target_user_id, message_id, group_id, reason, details, message_snapshot, notified_at
       from public.reports where reporter_id = $1`,
      [reporterId],
    );
    return rows;
  });
}

function counterCount(subject: string): Promise<string> {
  return withPg(async (pg) => {
    const { rows } = await pg.query<{ total: string }>(
      "select count::text as total from public.rate_limit_counters where bucket = 'reports.create' and subject = $1",
      [subject],
    );
    return rows[0]?.total ?? "0";
  });
}

describe.skipIf(!isIntegrationTestReady)("reports route — real RPCs against local PostgREST", () => {
  beforeAll(() => {
    vi.stubEnv("ALERT_TELEGRAM_BOT_TOKEN", ALERT_TOKEN);
    vi.stubEnv("ALERT_TELEGRAM_CHAT_ID", ALERT_CHAT);
    globalThis.fetch = fetchInterceptor as typeof fetch;
  });

  afterEach(() => {
    currentUserId = "";
    telegramCalls.length = 0;
    telegramReply = acceptTelegram;
    failReceiptRpc = false;
    failRateLimitRpc = false;
    vi.stubEnv("ALERT_TELEGRAM_BOT_TOKEN", ALERT_TOKEN);
    vi.stubEnv("ALERT_TELEGRAM_CHAT_ID", ALERT_CHAT);
  });

  afterAll(async () => {
    globalThis.fetch = realFetch;
    vi.unstubAllEnvs();
    if (attemptedSubjects.size === 0) return;
    await withPg(async (pg) => {
      await pg.query("delete from public.rate_limit_counters where bucket = 'reports.create' and subject = any($1)", [
        Array.from(attemptedSubjects),
      ]);
    });
  });

  it("retains the exact signed snapshot and sends a plain-text Telegram excerpt without revealing the group name", async () => {
    const { host, member, groupId, input } = await createScene();
    const details = "detalhes com <b>marcação</b> literal e *asterisco*";
    const response = await postAs(member, { ...input, reason: "ameaca_ou_violencia", details });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ reportId: expect.any(String), delivered: true });
    const [report] = await reportsFor(member.id);
    expect(report).toMatchObject({
      target_user_id: host.id,
      message_id: input.messageId,
      group_id: groupId,
      reason: "ameaca_ou_violencia",
      details,
      message_snapshot: MESSAGE_TEXT,
      notified_at: expect.any(Date),
    });
    expect(telegramCalls).toHaveLength(1);
    expect(telegramCalls[0].url).toBe(`${TELEGRAM_URL}${ALERT_TOKEN}/sendMessage`);
    expect(telegramCalls[0].body.chat_id).toBe(ALERT_CHAT);
    expect(telegramCalls[0].body).not.toHaveProperty("parse_mode");
    const text = String(telegramCalls[0].body.text);
    expect(text).toContain(`Denúncia Dividimos: ${report?.id}`);
    expect(text).toContain(`Quem denunciou: ${member.handle}`);
    expect(text).toContain(`Pessoa denunciada: ${host.handle}`);
    expect(text).not.toContain(`@${member.handle}`);
    expect(text).toContain(`Grupo: ${groupId}`);
    expect(text).not.toContain(GROUP_NAME);
    expect(text).toContain(`Mensagem: ${MESSAGE_TEXT.replace("\n", " ")}`);
    expect(text).toContain(`Detalhes: ${details}`);
    expect(text).toContain("Ameaça ou violência");
    expect(text.length).toBeLessThan(4096);
  }, 30_000);

  it("reports a person without a shared conversation or message evidence", async () => {
    const [target, reporter] = await createTestUsers(2);
    const details = "contexto do perfil";
    const response = await postAs(reporter, { ...profileInput(target.id), reason: "outro", details });

    expect(response.status).toBe(200);
    const [report] = await reportsFor(reporter.id);
    expect(await response.json()).toEqual({ reportId: report?.id, delivered: true });
    expect(report).toMatchObject({
      target_user_id: target.id,
      group_id: null,
      message_id: null,
      message_snapshot: null,
      reason: "outro",
      details,
      notified_at: expect.any(Date),
    });
    expect(telegramCalls).toHaveLength(1);
    expect(String(telegramCalls[0].body.text)).toContain("Grupo: Sem grupo disponível");
    expect(String(telegramCalls[0].body.text)).toContain("Mensagem: Sem texto disponível");
  });

  it("declines the genuine opening of a different message without storing or notifying", async () => {
    const { member, input, sendAndOpen } = await createScene();
    const other = await sendAndOpen("outra mensagem do mesmo autor");
    expect(other.messageId).not.toBe(input.messageId);
    await expectFailure(await postAs(member, { ...input, evidence: other.evidence }), 400, "invalid_argument");
    await expect(reportsFor(member.id)).resolves.toEqual([]);
    expect(telegramCalls).toHaveLength(0);
  }, 30_000);

  it("rejects missing session, malformed bodies, and extra client scope fields", async () => {
    const [target, reporter] = await createTestUsers(2);
    const input = profileInput(target.id);
    await expectFailure(await postAs(null, input), 401, "unauthenticated");
    for (const body of [
      "{not-json",
      42,
      { ...input, targetUserId: "nope" },
      { ...input, reason: "spamzao" },
      { ...input, reporterId: target.id, groupId: target.id, messageSnapshot: "texto não selecionado" },
    ]) {
      await expectFailure(await postAs(reporter, body), 400, "invalid_argument");
    }
    await expect(reportsFor(reporter.id)).resolves.toEqual([]);
    expect(telegramCalls).toHaveLength(0);
  });

  it("rejects non-string, oversized details and inconsistent profile evidence", async () => {
    const [target, reporter] = await createTestUsers(2);
    const input = profileInput(target.id);
    for (const body of [
      { ...input, details: 42 },
      { ...input, details: "x".repeat(1001) },
      { ...input, evidence: { text: "texto não selecionado", salt: "A".repeat(43) } },
    ]) {
      await expectFailure(await postAs(reporter, body), 400, "invalid_argument");
    }
    await expect(reportsFor(reporter.id)).resolves.toEqual([]);
    expect(telegramCalls).toHaveLength(0);
  });

  it("returns membership denial without contacting Telegram", async () => {
    const { outsider, input } = await createScene();
    await expectFailure(await postAs(outsider, input), 403, "not_a_member");
    await expect(reportsFor(outsider.id)).resolves.toEqual([]);
    expect(telegramCalls).toHaveLength(0);
  }, 30_000);

  it("refuses the first report after the authentic original has been erased", async () => {
    const { member, input } = await createScene();
    await eraseMessage(input.messageId);
    await expectFailure(await postAs(member, input), 404, "message_not_found");
    await expect(reportsFor(member.id)).resolves.toEqual([]);
    expect(telegramCalls).toHaveLength(0);
  }, 30_000);

  it.each([false, true])(
    "retries the same stored report after Telegram declines, original erased: %s",
    async (erased) => {
      const { member, input } = await createScene();
      const request = { ...input, details: "contexto confirmado" };
      telegramReply = () => Response.json({ ok: false });
      await expectFailure(await postAs(member, request), 503, "report_delivery_failed");
      const initial = await reportsFor(member.id);
      expect(initial).toHaveLength(1);
      expect(initial[0]).toMatchObject({ message_snapshot: MESSAGE_TEXT, notified_at: null });
      if (erased) await eraseMessage(input.messageId);

      telegramReply = acceptTelegram;
      const retry = await postAs(member, request);
      expect(retry.status).toBe(200);
      expect(await retry.json()).toEqual({ reportId: initial[0].id, delivered: true });
      expect(await reportsFor(member.id)).toEqual([{ ...initial[0], notified_at: expect.any(Date) }]);
      expect(telegramCalls).toHaveLength(2);
      expect(telegramCalls[1].body).toEqual(telegramCalls[0].body);
    },
    30_000,
  );

  it("does not resend an already delivered duplicate", async () => {
    const { member, input } = await createScene();
    const first = await postAs(member, input);
    expect(first.status).toBe(200);
    const firstBody = await first.json();
    const repeat = await postAs(member, input);
    expect(repeat.status).toBe(200);
    expect(await repeat.json()).toEqual(firstBody);
    expect(telegramCalls).toHaveLength(1);
  }, 30_000);

  it("passes a deadline signal and reports failure when Telegram never responds", async () => {
    const [target, reporter] = await createTestUsers(2);
    const originalTimeout = AbortSignal.timeout.bind(AbortSignal);
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation((delay) => originalTimeout(delay === 10_000 ? 1 : delay));
    telegramReply = (init) => {
      const signal = init?.signal;
      expect(signal).toBeInstanceOf(AbortSignal);
      if (!signal) throw new Error("Telegram deadline signal missing");
      return new Promise((_, reject) => {
        const abort = () => reject(signal.reason);
        if (signal.aborted) abort();
        else signal.addEventListener("abort", abort, { once: true });
      });
    };
    try {
      await expectFailure(await postAs(reporter, profileInput(target.id)), 503, "report_delivery_failed");
      expect(timeout).toHaveBeenCalledWith(10_000);
    } finally {
      timeout.mockRestore();
    }
    expect(telegramCalls).toHaveLength(1);
    expect(await reportsFor(reporter.id)).toEqual([expect.objectContaining({ notified_at: null })]);
  });

  it.each([
    ["non-2xx", () => Response.json({ ok: true }, { status: 502 })],
    ["ok false", () => Response.json({ ok: false })],
    ["missing ok", () => Response.json({ result: {} })],
    ["malformed json", () => new Response("not-json")],
    ["network failure", () => Promise.reject(new Error("connection reset"))],
    ["timeout rejection", () => Promise.reject(new DOMException("The operation was aborted.", "AbortError"))],
  ] as const)("requires explicit Telegram acceptance: %s", async (_outcome, reply) => {
    const [target, reporter] = await createTestUsers(2);
    telegramReply = reply;
    await expectFailure(await postAs(reporter, profileInput(target.id)), 503, "report_delivery_failed");
    expect(await reportsFor(reporter.id)).toEqual([expect.objectContaining({ notified_at: null })]);
  });

  it("fails closed when Telegram is unconfigured", async () => {
    const [target, reporter] = await createTestUsers(2);
    vi.stubEnv("ALERT_TELEGRAM_BOT_TOKEN", "");
    vi.stubEnv("ALERT_TELEGRAM_CHAT_ID", "");
    await expectFailure(await postAs(reporter, profileInput(target.id)), 503, "report_delivery_failed");
    expect(await reportsFor(reporter.id)).toEqual([expect.objectContaining({ notified_at: null })]);
    expect(telegramCalls).toHaveLength(0);
  });

  it("returns retryable failure if receipt persistence fails after acceptance", async () => {
    const { member, input } = await createScene();
    failReceiptRpc = true;
    await expectFailure(await postAs(member, input), 503, "report_delivery_failed");
    const initial = await reportsFor(member.id);
    expect(initial).toHaveLength(1);
    expect(initial[0]?.notified_at).toBeNull();
    expect(telegramCalls).toHaveLength(1);

    failReceiptRpc = false;
    const retry = await postAs(member, input);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual({ reportId: initial[0].id, delivered: true });
    expect(await reportsFor(member.id)).toEqual([{ ...initial[0], notified_at: expect.any(Date) }]);
  }, 30_000);

  it("limits a reporter to five attempts per minute without affecting another reporter", async () => {
    const { host, member, outsider, input } = await createScene();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect((await postAs(member, input)).status, `attempt ${attempt + 1}`).toBe(200);
    }
    await expectFailure(await postAs(member, input), 429, "report_rate_limited");
    expect(telegramCalls).toHaveLength(1);
    expect(await reportsFor(member.id)).toHaveLength(1);
    expect(await counterCount(member.id)).toBe("6");
    expect((await postAs(outsider, profileInput(host.id))).status).toBe(200);
    expect(await counterCount(outsider.id)).toBe("1");
  }, 30_000);

  it("refuses to store or deliver when the rate limiter is unavailable", async () => {
    const [target, reporter] = await createTestUsers(2);
    failRateLimitRpc = true;
    await expectFailure(await postAs(reporter, profileInput(target.id)), 503, "report_rate_limit_unavailable");
    expect(telegramCalls).toHaveLength(0);
    await expect(reportsFor(reporter.id)).resolves.toEqual([]);
  });
});
