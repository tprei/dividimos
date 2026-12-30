import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { fromBase64Url, toPgBytea } from "@/shared/kernel/bytes";
import { chatTextCommitment } from "@/groups/infrastructure/message-format";
import { sha256 } from "@/keys/infrastructure/hash";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { decodeSealedChatRow } from "@/groups/infrastructure/message-wire";
import { forceLockContentionRace } from "@/test/db-race-barrier";
import type { E2eeActor } from "@/test/e2ee-actor";
import type { ActorChat } from "@/test/e2ee-actor-chat";
import type { ActorPublicKey } from "@/test/e2ee-actor-keyring";
import { actorRpcVoid } from "@/test/e2ee-actor-rpc";
import {
  acceptInvitation,
  authenticateAs,
  createE2eeActor,
  createGroupArgs,
  createTestChatActor,
  createTestUsers,
  expectRpcError,
  rpcDecoded,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { adminClient, isIntegrationTestReady } from "@/test/integration-setup";

const BODY = "  Mensagem original: ação 💬\nsegunda linha  ";
const DETAILS = "Contexto da denúncia: ação 🧾\nSegunda linha.";

type BindingArgs = {
  p_reporter_id: string | null;
  p_target_user_id: string | null;
  p_message_id: string | null;
};

type ReportArgs = BindingArgs & {
  p_reason: string | null;
  p_details: string | null;
  p_message_snapshot: string | null;
  p_commitment: string | null;
  p_ct_digest: string | null;
};

type StoredReport = {
  id: string;
  reporter_id: string;
  target_user_id: string;
  message_id: string | null;
  group_id: string | null;
  reason: string;
  details: string | null;
  message_snapshot: string | null;
  status: string;
};

async function storedReports(args: BindingArgs): Promise<StoredReport[]> {
  return withPg(async (db) => {
    const { rows } = await db.query<StoredReport>(
      `SELECT id, reporter_id, target_user_id, message_id, group_id, reason, details, message_snapshot, status
       FROM public.reports WHERE reporter_id = $1 AND message_id IS NOT DISTINCT FROM $2::uuid`,
      [args.p_reporter_id, args.p_message_id],
    );
    return rows;
  });
}

describe.skipIf(!isIntegrationTestReady)("service-only reports bound to sealed messages", () => {
  let service: SupabaseClient;
  let author: TestUser, reporter: TestUser, peer: TestUser, scoped: TestUser, invited: TestUser, outsider: TestUser;
  let groupId: string;
  let owner: E2eeActor;
  let authorChat: ActorChat, reporterChat: ActorChat;
  let invitedKey: ActorPublicKey;

  function readBinding({ p_reporter_id, p_target_user_id, p_message_id }: BindingArgs) {
    return service.rpc("read_report_chat_binding", { p_reporter_id, p_target_user_id, p_message_id });
  }

  function writeReport(args: ReportArgs) {
    return service.rpc("report_content", args);
  }

  async function binding(args: BindingArgs): Promise<unknown> {
    const { data, error } = await readBinding(args);
    if (error) throw new Error(`read_report_chat_binding: ${error.message}`);
    return data;
  }

  async function report(args: ReportArgs): Promise<unknown> {
    const { data, error } = await writeReport(args);
    if (error) throw new Error(`report_content: ${error.message}`);
    const receipts: unknown[] = data;
    expect(receipts).toHaveLength(1);
    return receipts[0];
  }

  async function expectScopeError(args: ReportArgs, code: string): Promise<void> {
    const errors = await Promise.all([expectRpcError(readBinding(args)), expectRpcError(writeReport(args))]);
    expect(errors).toEqual([code, code]);
  }

  async function createGroup(other: TestUser): Promise<string> {
    const args = await createGroupArgs(author, "Grupo de denúncias", [reporter.id, other.id]);
    const ack = await rpcDecoded(owner.client, "create_group", args, decodeMutationAck);
    await Promise.all([acceptInvitation(reporter, ack.groupId), acceptInvitation(other, ack.groupId)]);
    return ack.groupId;
  }

  beforeAll(async () => {
    if (!adminClient) throw new Error("service role key missing");
    service = adminClient;
    [author, reporter, peer, scoped, invited, outsider] = await createTestUsers(6);
    owner = await createE2eeActor(author);
    authorChat = (await createTestChatActor(author)).chat;
    reporterChat = (await createTestChatActor(reporter)).chat;
    invitedKey = (await createE2eeActor(invited)).publicKey();
    groupId = await createGroup(peer);
  });

  async function sendBoundMessage(id = groupId) {
    const sealed = await authorChat.seal({ groupId: id, text: BODY });
    const row = await rpcDecoded(owner.client, "send_message", sealed.args, decodeSealedChatRow);
    if (row.erased) throw new Error("expected a live sealed message");
    const opened = await reporterChat.open(row);
    if (opened.erased) throw new Error("expected to open the sealed message");
    expect(opened.content).toBe(BODY);
    const { scope, salt } = opened.evidence;
    const commitment = await chatTextCommitment(scope, fromBase64Url(salt), opened.content);
    expect(commitment).toEqual(sealed.envelope.commitment);
    const ctDigest = toPgBytea(await sha256(sealed.envelope.ct));
    const args: ReportArgs = {
      p_reporter_id: reporter.id,
      p_target_user_id: author.id,
      p_message_id: row.id,
      p_reason: "assedio",
      p_details: DETAILS,
      p_message_snapshot: opened.content,
      p_commitment: toPgBytea(commitment),
      p_ct_digest: ctDigest,
    };
    return {
      args,
      row,
      liveBinding: {
        kind: "live",
        groupId: id,
        clientId: sealed.envelope.clientId,
        epoch: sealed.envelope.epoch,
        senderGeneration: sealed.envelope.senderGeneration,
        ctDigest,
        commitment: args.p_commitment,
        authorSignature: toPgBytea(sealed.envelope.signature),
      },
    };
  }

  it("reports an account outside a shared group without creating message context", async () => {
    const args: ReportArgs = {
      p_reporter_id: outsider.id,
      p_target_user_id: author.id,
      p_message_id: null,
      p_reason: "outro",
      p_details: `  ${DETAILS}  `,
      p_message_snapshot: null,
      p_commitment: null,
      p_ct_digest: null,
    };
    for (const invalid of [
      { p_message_snapshot: BODY },
      { p_commitment: "\\x00" },
      { p_ct_digest: "\\x00" },
      { p_reason: "nonsense" },
      { p_reason: null },
      { p_details: "á".repeat(1001) },
    ]) {
      await expect(expectRpcError(writeReport({ ...args, ...invalid }))).resolves.toBe("invalid_argument");
    }
    await expect(storedReports(args)).resolves.toEqual([]);

    const receipt = await report(args);
    const rows = await storedReports(args);
    expect(rows).toEqual([
      {
        id: expect.any(String),
        reporter_id: outsider.id,
        target_user_id: author.id,
        message_id: null,
        group_id: null,
        reason: "outro",
        details: DETAILS,
        message_snapshot: null,
        status: "open",
      },
    ]);
    expect(receipt).toEqual({
      report_id: rows[0]?.id,
      reason: "outro",
      details: DETAILS,
      message_snapshot: null,
      notified_at: null,
      reporter_handle: outsider.handle,
      target_handle: author.handle,
      group_id: null,
    });
  });

  it("rejects swapped digests and commitments from another sealed message by the same author", async () => {
    const first = await sendBoundMessage();
    const second = await sendBoundMessage();
    expect(first.args.p_ct_digest).not.toBe(second.args.p_ct_digest);
    expect(first.args.p_commitment).not.toBe(second.args.p_commitment);
    await expect(binding(first.args)).resolves.toEqual(first.liveBinding);
    await expect(binding(second.args)).resolves.toEqual(second.liveBinding);
    for (const invalid of [
      { p_ct_digest: second.args.p_ct_digest },
      { p_commitment: second.args.p_commitment },
      { p_ct_digest: null },
      { p_commitment: "\\x00" },
      { p_message_snapshot: null },
      { p_message_snapshot: "" },
      { p_message_snapshot: "💬".repeat(2001) },
    ]) {
      await expect(expectRpcError(writeReport({ ...first.args, ...invalid }))).resolves.toBe("invalid_argument");
    }
    await expect(storedReports(first.args)).resolves.toEqual([]);
    await expect(storedReports(second.args)).resolves.toEqual([]);
    await expect(binding(first.args)).resolves.toEqual(first.liveBinding);
  });

  it("checks current membership, target and directed blocks before returning evidence or a receipt", async () => {
    const scopedGroup = await createGroup(scoped);
    actorRpcVoid(
      await owner.client.rpc("invite_member", {
        p_group_id: scopedGroup,
        p_user_id: invited.id,
        p_wraps: await owner.wrapEpochs(scopedGroup, [invitedKey]),
      }),
    );
    const { args, liveBinding } = await sendBoundMessage(scopedGroup);
    await expectScopeError({ ...args, p_reporter_id: invited.id }, "not_a_member");
    await expectScopeError({ ...args, p_reporter_id: peer.id }, "not_a_member");
    await expectScopeError({ ...args, p_reporter_id: outsider.id }, "not_a_member");
    await expectScopeError({ ...args, p_reporter_id: null }, "unauthenticated");
    await expectScopeError({ ...args, p_reporter_id: crypto.randomUUID() }, "unauthenticated");
    await expectScopeError({ ...args, p_target_user_id: crypto.randomUUID() }, "user_not_found");
    await expectScopeError({ ...args, p_target_user_id: scoped.id }, "invalid_argument");
    await expectScopeError({ ...args, p_reporter_id: author.id }, "invalid_argument");
    await expectScopeError({ ...args, p_message_id: crypto.randomUUID() }, "message_not_found");

    const receipt = await report(args);
    await expect(binding(args)).resolves.toEqual({ kind: "reported", report: receipt });
    await expectScopeError({ ...args, p_target_user_id: scoped.id }, "invalid_argument");

    const scopedArgs = { ...args, p_reporter_id: scoped.id };
    actorRpcVoid(await owner.client.rpc("block_user", { p_user_id: scoped.id }));
    await expect(binding(scopedArgs)).resolves.toEqual(liveBinding);
    const scopedReceipt = await report(scopedArgs);
    await expect(binding(scopedArgs)).resolves.toEqual({ kind: "reported", report: scopedReceipt });
    const [first, second] = await Promise.all([storedReports(args), storedReports(scopedArgs)]);
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(second[0]?.id).not.toBe(first[0]?.id);

    actorRpcVoid(await authenticateAs(scoped).rpc("block_user", { p_user_id: author.id }));
    await expect(binding(scopedArgs)).resolves.toEqual({ kind: "reported", report: scopedReceipt });
    expect(await expectRpcError(writeReport(scopedArgs))).toBe("message_not_found");
    const fresh = await sendBoundMessage(scopedGroup);
    await expectScopeError({ ...fresh.args, p_reporter_id: scoped.id }, "message_not_found");
    await expect(binding(args)).resolves.toEqual({ kind: "reported", report: receipt });

    actorRpcVoid(await owner.client.rpc("remove_member", { p_group_id: scopedGroup, p_user_id: reporter.id }));
    await expectScopeError(args, "not_a_member");
    actorRpcVoid(await service.rpc("delete_account", { p_user_id: scoped.id }));
    await expectScopeError(scopedArgs, "account_deleted");
  });

  it("keeps an exact immutable receipt after tombstoning and denies a queued first report", async () => {
    const { args, row, liveBinding } = await sendBoundMessage();
    await expect(binding(args)).resolves.toEqual(liveBinding);
    const receipt = await report(args);
    const originalRows = await storedReports(args);
    expect(originalRows).toEqual([
      {
        id: expect.any(String),
        reporter_id: reporter.id,
        target_user_id: author.id,
        message_id: row.id,
        group_id: groupId,
        reason: "assedio",
        details: DETAILS,
        message_snapshot: BODY,
        status: "open",
      },
    ]);
    expect(receipt).toEqual({
      report_id: originalRows[0]?.id,
      reason: "assedio",
      details: DETAILS,
      message_snapshot: BODY,
      notified_at: null,
      reporter_handle: reporter.handle,
      target_handle: author.handle,
      group_id: groupId,
    });

    const retry = { ...args, p_reason: "outro", p_details: "Não deve substituir os detalhes." };
    await expect(report(retry)).resolves.toEqual(receipt);
    const firstReport = { ...args, p_reporter_id: peer.id };
    await expect(binding(firstReport)).resolves.toEqual(liveBinding);

    const databaseUrl = process.env.SUPABASE_DB_URL;
    if (!databaseUrl) throw new Error("SUPABASE_DB_URL is required for tombstone contention");
    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: `WITH locked_group AS (
                  SELECT id FROM public.groups WHERE id = $1 FOR UPDATE
                )
                UPDATE public.chat_messages AS m
                SET erased_at = now(), ct = NULL, epoch = NULL, sender_generation = NULL,
                    commitment = NULL, signature = NULL
                FROM locked_group WHERE m.id = $2 AND m.group_id = locked_group.id`,
        lockParams: [groupId, row.id],
        queryContains: ["report_content"],
        expectedRacers: 1,
      },
      async () => writeReport(firstReport),
    );
    expect(contention.observed).toBe(true);
    expect(result.error).toMatchObject({ code: "P0001", message: "message_not_found" });

    await expect(binding(args)).resolves.toEqual({ kind: "reported", report: receipt });
    await expect(expectRpcError(writeReport(retry))).resolves.toBe("message_not_found");
    await expect(expectRpcError(readBinding(firstReport))).resolves.toBe("message_not_found");
    await expect(expectRpcError(readBinding({ ...args, p_target_user_id: peer.id }))).resolves.toBe(
      "message_not_found",
    );
    await expect(storedReports(args)).resolves.toEqual(originalRows);
    await expect(storedReports(firstReport)).resolves.toEqual([]);
  });

  it("denies both new RPCs and the report table to anon and authenticated callers", async () => {
    const { args, row } = await sendBoundMessage();
    const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const clients: SupabaseClient[] = [anon, authenticateAs(reporter)];
    for (const client of clients) {
      const denied = await Promise.all([
        client.rpc("read_report_chat_binding", {
          p_reporter_id: reporter.id,
          p_target_user_id: author.id,
          p_message_id: row.id,
        }),
        client.rpc("report_content", args),
        client.from("reports").select("id").eq("message_id", row.id),
      ]);
      for (const { error } of denied) {
        expect(error).toMatchObject({ code: "42501", message: expect.stringMatching(/permission denied/i) });
      }
    }
    await expect(storedReports(args)).resolves.toEqual([]);
  });
});
