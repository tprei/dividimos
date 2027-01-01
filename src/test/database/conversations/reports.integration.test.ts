import { describe, expect, it } from "vitest";
import { toPgBytea } from "@/shared/kernel/bytes";
import { sha256 } from "@/keys/infrastructure/hash";
import { decodeSealedChatRow, type OpenedChatMessage } from "@/groups/infrastructure/message-wire";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  anonymousVisitor,
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  queryRows,
  serviceClient,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { rpcErrorCode, rpcOk } from "@/test/e2ee-rpc-test-support";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import {
  openFixtureMessage,
  readFixtureConversation,
  sealFixtureMessage,
  sendSealedFixture,
} from "@/test/chat-fixture";

interface ReportRow {
  report_id: string;
  reason: string;
  details: string | null;
  message_snapshot: string | null;
  notified_at: string | null;
  reporter_handle: string;
  target_handle: string;
  group_id: string | null;
}

interface StoredReport {
  status: string;
  message_id: string | null;
  group_id: string | null;
  message_snapshot: string | null;
  details: string | null;
  notified_at: Date | null;
  resolved_at: Date | null;
  resolution_note: string | null;
}

interface SentMessage {
  id: string;
  text: string;
  commitment: string;
  ctDigest: string;
}

interface Scene {
  host: TestUser;
  member: TestUser;
  invited: TestUser;
  former: TestUser;
  outsider: TestUser;
  groupId: string;
  message: SentMessage;
}

interface ReportInput {
  reporterId?: string | null;
  targetUserId?: string | null;
  reason?: string | null;
  details?: string | null;
  message?: SentMessage | null;
}

type ReportArgs = {
  p_reporter_id: string | null;
  p_target_user_id: string | null;
  p_reason: string | null;
  p_details: string | null;
  p_message_id: string | null;
  p_message_snapshot: string | null;
  p_commitment: string | null;
  p_ct_digest: string | null;
};

async function send(user: TestUser, groupId: string, text: string): Promise<SentMessage> {
  const sealed = await sealFixtureMessage(user, { groupId, text });
  const row = await sendSealedFixture(user, sealed);
  return {
    id: row.id,
    text,
    commitment: toPgBytea(sealed.envelope.commitment),
    ctDigest: toPgBytea(await sha256(sealed.envelope.ct)),
  };
}

function reportArgs({
  reporterId = null,
  targetUserId = null,
  reason = "assedio",
  details = null,
  message = null,
}: ReportInput): ReportArgs {
  return {
    p_reporter_id: reporterId,
    p_target_user_id: targetUserId,
    p_reason: reason,
    p_details: details,
    p_message_id: message?.id ?? null,
    p_message_snapshot: message?.text ?? null,
    p_commitment: message?.commitment ?? null,
    p_ct_digest: message?.ctDigest ?? null,
  };
}

async function serviceReport(input: ReportInput): Promise<ReportRow[]> {
  return rpcOk<ReportRow[]>(serviceClient(), "report_content", reportArgs(input));
}

async function serviceReportError(input: ReportInput): Promise<string> {
  return rpcErrorCode(serviceClient(), "report_content", reportArgs(input));
}

async function memberReportsHostMessage({ host, member, message }: Scene): Promise<string> {
  const [report] = await serviceReport({ reporterId: member.id, targetUserId: host.id, message });
  return report.report_id;
}

async function resolveReport(reportId: string, p_status: string, p_note: string): Promise<void> {
  await rpcOk(serviceClient(), "resolve_report", { p_report_id: reportId, p_status, p_note });
}

async function fetchReport(reportId: string): Promise<StoredReport> {
  const [row] = await queryRows<StoredReport>(
    "select status, message_id, group_id, message_snapshot, details, notified_at, resolved_at, resolution_note from public.reports where id = $1",
    [reportId],
  );
  if (!row) throw new Error(`report ${reportId} not found`);
  return row;
}

async function reportCount(where: string, params: unknown[]): Promise<string> {
  const [row] = await queryRows<{ total: string }>(
    `select count(*)::text as total from public.reports where ${where}`,
    params,
  );
  return row?.total ?? "0";
}

async function conversationOf(user: TestUser, groupId: string): Promise<OpenedChatMessage[]> {
  const conversation = await readFixtureConversation(authenticateAs(user), groupId);
  return Promise.all(conversation.messages.map((row) => openFixtureMessage(user, row)));
}

async function balancesOf(user: TestUser, groupId: string) {
  const actor = await createE2eeActor(user);
  await actor.sync(groupId);
  return actor.projection(groupId).balances;
}

async function createScene(): Promise<Scene> {
  const [host, member, invited, former, outsider] = await createTestUsers(5);
  const groupId = await createKeyedGroup({
    owner: host,
    accepted: [member, former],
    invited: [invited],
    name: "Grupo denúncias",
  });
  const message = await send(host, groupId, "texto original da mensagem");
  await rpcOk(authenticateAs(host), "remove_member", { p_group_id: groupId, p_user_id: former.id });
  await (await createE2eeActor(host)).rotate(groupId);
  return { host, member, invited, former, outsider, groupId, message };
}

describe.skipIf(!isIntegrationTestReady)("content reports", () => {
  describe("report_content", () => {
    it("snapshots another member's message and derives its group and sender", async () => {
      const scene = await createScene();
      const messagesBefore = await conversationOf(scene.member, scene.groupId);
      const balancesBefore = await balancesOf(scene.member, scene.groupId);

      const rows = await serviceReport({
        reporterId: scene.member.id,
        targetUserId: scene.host.id,
        reason: "ameaca_ou_violencia",
        message: scene.message,
        details: "  texto da denúncia  ",
      });

      expect(rows).toHaveLength(1);
      const row = rows[0];
      expect(row.report_id).toEqual(expect.any(String));
      expect(row.reason).toBe("ameaca_ou_violencia");
      expect(row.details).toBe("texto da denúncia");
      expect(row.message_snapshot).toBe(scene.message.text);
      expect(row.notified_at).toBeNull();
      expect(row.reporter_handle).toBe(scene.member.handle);
      expect(row.target_handle).toBe(scene.host.handle);
      expect(row.group_id).toBe(scene.groupId);

      const stored = await fetchReport(row.report_id);
      expect(stored.status).toBe("open");
      expect(stored.resolved_at).toBeNull();
      expect(stored.resolution_note).toBeNull();
      expect(stored.group_id).toBe(scene.groupId);

      expect(await conversationOf(scene.member, scene.groupId)).toEqual(messagesBefore);
      expect(await balancesOf(scene.member, scene.groupId)).toEqual(balancesBefore);
    });

    it("reports a user without requiring a shared group", async () => {
      const [reporter, target] = await createTestUsers(2);
      const rows = await serviceReport({
        reporterId: reporter.id,
        targetUserId: target.id,
        reason: "outro",
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].message_snapshot).toBeNull();
      expect(rows[0].group_id).toBeNull();
      expect(rows[0].details).toBeNull();

      const stored = await fetchReport(rows[0].report_id);
      expect(stored.message_id).toBeNull();
      expect(stored.group_id).toBeNull();
      expect(stored.message_snapshot).toBeNull();
    });

    it("rejects anon and authenticated direct RPC and table access", async () => {
      const scene = await createScene();
      const base = {
        p_reporter_id: scene.member.id,
        p_target_user_id: scene.host.id,
        p_reason: "assedio",
        p_details: "detalhe da denúncia",
        p_message_id: scene.message.id,
        p_message_snapshot: scene.message.text,
        p_commitment: scene.message.commitment,
        p_ct_digest: scene.message.ctDigest,
      };
      const resolution = { p_report_id: crypto.randomUUID(), p_status: "resolved", p_note: "nota" };
      const expectDenied = async (
        call: PromiseLike<{ error: { code?: string; message: string } | null }>,
      ): Promise<void> => {
        const { error } = await call;
        expect(error?.code).toBe("42501");
        expect(error?.message).toMatch(/permission denied/i);
      };

      for (const client of [anonymousVisitor(), authenticateAs(scene.member)]) {
        await expectDenied(client.rpc("report_content", base));
        await expectDenied(client.rpc("mark_report_notified", { p_report_id: crypto.randomUUID() }));
        await expectDenied(client.rpc("resolve_report", resolution));
      }

      await expectDenied(anonymousVisitor().from("reports").select("*"));
      const authed = authenticateAs(scene.member).from("reports");
      await expectDenied(authed.select("*"));
      await expectDenied(
        authed.insert({
          reporter_id: scene.member.id,
          target_user_id: scene.host.id,
          reason: "assedio",
        }),
      );
      await expectDenied(authed.update({ status: "resolved" }).eq("id", crypto.randomUUID()));
      await expectDenied(authed.delete().eq("id", crypto.randomUUID()));

      await expect(reportCount("reporter_id = $1", [scene.member.id])).resolves.toBe("0");
    });

    it("rejects a missing or deleted reporter", async () => {
      const scene = await createScene();
      const base = { targetUserId: scene.host.id };

      expect(await serviceReportError({ reporterId: null, ...base })).toBe("unauthenticated");
      expect(await serviceReportError({ reporterId: crypto.randomUUID(), ...base })).toBe("unauthenticated");

      const [doomed] = await createTestUsers(1);
      await withPg((pg) => pg.query("update public.users set deleted_at = now() where id = $1", [doomed.id]));
      expect(await serviceReportError({ reporterId: doomed.id, ...base })).toBe("account_deleted");
      await expect(reportCount("reporter_id = $1", [doomed.id])).resolves.toBe("0");
    });

    it("denies invited, former, and unrelated reporters access to a message", async () => {
      const scene = await createScene();
      for (const reporter of [scene.invited, scene.former, scene.outsider]) {
        expect(
          await serviceReportError({
            reporterId: reporter.id,
            targetUserId: scene.host.id,
            message: scene.message,
          }),
        ).toBe("not_a_member");
      }
    });

    it("rejects a missing message, missing target, self-report, and mismatched sender", async () => {
      const scene = await createScene();

      expect(
        await serviceReportError({
          reporterId: scene.member.id,
          targetUserId: scene.host.id,
          message: { ...scene.message, id: crypto.randomUUID() },
        }),
      ).toBe("message_not_found");
      expect(
        await serviceReportError({
          reporterId: scene.member.id,
          targetUserId: crypto.randomUUID(),
        }),
      ).toBe("user_not_found");
      expect(
        await serviceReportError({
          reporterId: scene.member.id,
          targetUserId: scene.member.id,
        }),
      ).toBe("invalid_argument");
      expect(
        await serviceReportError({
          reporterId: scene.member.id,
          targetUserId: scene.member.id,
          message: scene.message,
        }),
      ).toBe("invalid_argument");
      expect(
        await serviceReportError({
          reporterId: scene.member.id,
          targetUserId: scene.outsider.id,
          message: scene.message,
        }),
      ).toBe("invalid_argument");
      await expect(
        reportCount("reporter_id = $1 and message_id = $2", [scene.member.id, scene.message.id]),
      ).resolves.toBe("0");
    });

    it("validates report categories and Unicode detail bounds", async () => {
      const scene = await createScene();
      const reasons = [
        "assedio",
        "discurso_de_odio",
        "ameaca_ou_violencia",
        "conteudo_sexual",
        "golpe_ou_spam",
        "outro",
      ];
      for (const reason of reasons) {
        const message = await send(scene.host, scene.groupId, `motivo ${reason}`);
        const rows = await serviceReport({
          reporterId: scene.member.id,
          targetUserId: scene.host.id,
          reason,
          message,
        });
        expect(rows[0]?.reason).toBe(reason);
      }

      const unreported = { reporterId: scene.member.id, targetUserId: scene.outsider.id, reason: "outro" };
      expect(await serviceReportError({ ...unreported, reason: null })).toBe("invalid_argument");
      expect(await serviceReportError({ ...unreported, reason: "spamzao" })).toBe("invalid_argument");

      const blank = await serviceReport({ ...unreported, details: "   " });
      expect(blank[0]?.details).toBeNull();

      const [boundaryTarget] = await createTestUsers(1);
      const boundary = "😀".repeat(1000);
      const accepted = await serviceReport({
        reporterId: scene.member.id,
        targetUserId: boundaryTarget.id,
        reason: "outro",
        details: boundary,
      });
      expect(Array.from(accepted[0]?.details ?? "").length).toBe(1000);
      expect(
        await serviceReportError({
          reporterId: scene.member.id,
          targetUserId: boundaryTarget.id,
          reason: "outro",
          details: `${boundary}😀`,
        }),
      ).toBe("invalid_argument");
    });

    it("deduplicates concurrent message reports without overwriting initial evidence", async () => {
      const scene = await createScene();
      const base = {
        reporterId: scene.member.id,
        targetUserId: scene.host.id,
        message: scene.message,
      };

      const [first, second] = await Promise.all([
        serviceReport({ ...base, details: "detalhe da primeira tentativa" }),
        serviceReport({ ...base, details: "detalhe da segunda tentativa" }),
      ]);

      expect(first).toHaveLength(1);
      expect(second[0].report_id).toBe(first[0].report_id);
      expect(["detalhe da primeira tentativa", "detalhe da segunda tentativa"]).toContain(first[0].details);
      expect(second[0].details).toBe(first[0].details);
      await expect(
        reportCount("reporter_id = $1 and message_id = $2", [scene.member.id, scene.message.id]),
      ).resolves.toBe("1");

      await rpcOk(serviceClient(), "erase_chat_message", { p_message_id: scene.message.id });
      expect(await serviceReportError({ ...base, details: "detalhe da terceira tentativa" })).toBe("message_not_found");
      const stored = await fetchReport(first[0].report_id);
      expect(stored.details).toBe(first[0].details);
      expect(stored.message_snapshot).toBe(scene.message.text);
    });

    it("creates a new report after the previous one is dismissed", async () => {
      const scene = await createScene();
      const base = {
        reporterId: scene.member.id,
        targetUserId: scene.host.id,
      };
      const first = await serviceReport({ ...base, reason: "assedio", message: scene.message });
      await resolveReport(first[0].report_id, "dismissed", "Sem ação na primeira análise.");

      const second = await serviceReport({ ...base, reason: "golpe_ou_spam", message: scene.message });
      expect(second[0].report_id).not.toBe(first[0].report_id);
      expect(second[0].reason).toBe("golpe_ou_spam");
      expect(second[0].details).toBeNull();
      await expect(
        reportCount("reporter_id = $1 and message_id = $2", [scene.member.id, scene.message.id]),
      ).resolves.toBe("2");
      await expect(
        reportCount("reporter_id = $1 and message_id = $2 and status = 'open'", [scene.member.id, scene.message.id]),
      ).resolves.toBe("1");

      const repeat = await serviceReport({ ...base, reason: "outro", message: scene.message });
      expect(repeat[0].report_id).toBe(second[0].report_id);
      expect(repeat[0].reason).toBe("golpe_ou_spam");
    });

    it("deduplicates user reports independently from message reports and other reporters", async () => {
      const scene = await createScene();
      const messageReportId = await memberReportsHostMessage(scene);
      const userReport = await serviceReport({
        reporterId: scene.member.id,
        targetUserId: scene.host.id,
        reason: "golpe_ou_spam",
      });
      expect(userReport[0].report_id).not.toBe(messageReportId);

      const repeat = await serviceReport({
        reporterId: scene.member.id,
        targetUserId: scene.host.id,
        reason: "outro",
      });
      expect(repeat[0].report_id).toBe(userReport[0].report_id);
      expect(repeat[0].reason).toBe("golpe_ou_spam");

      const otherReporter = await serviceReport({
        reporterId: scene.outsider.id,
        targetUserId: scene.host.id,
        reason: "outro",
      });
      expect(otherReporter[0].report_id).not.toBe(userReport[0].report_id);
      await expect(reportCount("target_user_id = $1", [scene.host.id])).resolves.toBe("3");
    });

    it("rejects a new report for an already erased message", async () => {
      const scene = await createScene();
      await rpcOk(serviceClient(), "erase_chat_message", { p_message_id: scene.message.id });

      expect(
        await serviceReportError({
          reporterId: scene.member.id,
          targetUserId: scene.host.id,
          message: scene.message,
        }),
      ).toBe("message_not_found");
      await expect(
        reportCount("reporter_id = $1 and message_id = $2", [scene.member.id, scene.message.id]),
      ).resolves.toBe("0");
    });

    it("retains report identity when the source message is physically removed", async () => {
      const scene = await createScene();
      const reportId = await memberReportsHostMessage(scene);

      await withPg((pg) => pg.query("delete from public.chat_messages where id = $1", [scene.message.id]));
      const afterMessageDelete = await fetchReport(reportId);
      expect(afterMessageDelete.message_id).toBe(scene.message.id);
      expect(afterMessageDelete.group_id).toBe(scene.groupId);
      expect(afterMessageDelete.message_snapshot).toBe(scene.message.text);
      expect(
        await serviceReportError({
          reporterId: scene.member.id,
          targetUserId: scene.host.id,
          message: scene.message,
        }),
      ).toBe("message_not_found");

      await withPg((pg) => pg.query("delete from public.groups where id = $1", [scene.groupId]));
      const afterGroupDelete = await fetchReport(reportId);
      expect(afterGroupDelete.message_id).toBe(scene.message.id);
      expect(afterGroupDelete.group_id).toBeNull();
      expect(afterGroupDelete.message_snapshot).toBe(scene.message.text);
    });
  });

  describe("report moderation", () => {
    it("records the first delivery receipt idempotently", async () => {
      const scene = await createScene();
      const reportId = await memberReportsHostMessage(scene);

      await rpcOk(serviceClient(), "mark_report_notified", { p_report_id: reportId });
      const firstAt = (await fetchReport(reportId)).notified_at;
      expect(firstAt).not.toBeNull();
      await rpcOk(serviceClient(), "mark_report_notified", { p_report_id: reportId });
      expect((await fetchReport(reportId)).notified_at?.getTime()).toBe(firstAt?.getTime());
    });

    it("rejects null and missing report ids for receipt and resolution", async () => {
      for (const [p_report_id, code] of [
        [null, "invalid_argument"],
        [crypto.randomUUID(), "report_not_found"],
      ]) {
        expect(await rpcErrorCode(serviceClient(), "mark_report_notified", { p_report_id })).toBe(code);
        expect(
          await rpcErrorCode(serviceClient(), "resolve_report", { p_report_id, p_status: "resolved", p_note: "nota" }),
        ).toBe(code);
      }
    });

    it("resolves and dismisses reports with an operator note without changing delivery or chat", async () => {
      const scene = await createScene();
      const reportId = await memberReportsHostMessage(scene);
      await rpcOk(serviceClient(), "mark_report_notified", { p_report_id: reportId });
      const notifiedAt = (await fetchReport(reportId)).notified_at;

      await resolveReport(reportId, "resolved", "Mensagem removida após revisão.");
      const resolved = await fetchReport(reportId);
      expect(resolved.status).toBe("resolved");
      expect(resolved.resolution_note).toBe("Mensagem removida após revisão.");
      expect(resolved.resolved_at).not.toBeNull();
      expect((await fetchReport(reportId)).notified_at?.getTime()).toBe(notifiedAt?.getTime());

      await resolveReport(reportId, "dismissed", "Revisão concluída sem ação.");
      const dismissed = await fetchReport(reportId);
      expect(dismissed.status).toBe("dismissed");
      expect(dismissed.resolution_note).toBe("Revisão concluída sem ação.");
      expect(dismissed.resolved_at?.getTime()).toBeGreaterThanOrEqual(resolved.resolved_at?.getTime() ?? 0);

      const messages = await conversationOf(scene.member, scene.groupId);
      expect(messages.find((m) => m.id === scene.message.id)?.content).toBe(scene.message.text);
    });

    it("rejects open or unknown resolution status and invalid note bounds", async () => {
      const scene = await createScene();
      const reportId = await memberReportsHostMessage(scene);
      const resolve = (p_status: unknown, p_note: unknown) =>
        rpcErrorCode(serviceClient(), "resolve_report", { p_report_id: reportId, p_status, p_note });

      expect(await resolve("open", "nota")).toBe("invalid_argument");
      expect(await resolve("closed", "nota")).toBe("invalid_argument");
      expect(await resolve(null, "nota")).toBe("invalid_argument");
      expect(await resolve("resolved", null)).toBe("invalid_argument");
      expect(await resolve("resolved", "   ")).toBe("invalid_argument");
      expect(await resolve("resolved", "a".repeat(2001))).toBe("invalid_argument");

      await resolveReport(reportId, "resolved", "a".repeat(2000));
      expect((await fetchReport(reportId)).status).toBe("resolved");
    });

    it("erases a reported message through the shared S2 RPC while retaining moderation evidence", async () => {
      const scene = await createScene();
      const reportId = await memberReportsHostMessage(scene);
      const balancesBefore = await balancesOf(scene.member, scene.groupId);

      const erased = actorRpcValue(
        await serviceClient().rpc("erase_chat_message", { p_message_id: scene.message.id }),
        decodeSealedChatRow,
      );
      expect(erased.id).toBe(scene.message.id);
      expect(erased.erased).toBe(true);
      expect(erased.ct).toBeNull();

      const rendered = (await conversationOf(scene.member, scene.groupId)).find((m) => m.id === scene.message.id);
      expect(rendered?.erased).toBe(true);
      expect(rendered?.content).toBeNull();

      const evidence = await fetchReport(reportId);
      expect(evidence.status).toBe("open");
      expect(evidence.message_snapshot).toBe(scene.message.text);
      expect(await balancesOf(scene.member, scene.groupId)).toEqual(balancesBefore);
    });

    it("keeps report constraints active for service-role writes", async () => {
      const scene = await createScene();
      const expectRejected = (sql: string, params: unknown[]) =>
        expect(queryRows(sql, params)).rejects.toMatchObject({ code: "23514" });

      await expectRejected(
        "insert into public.reports (reporter_id, target_user_id, reason) values ($1, $1, 'assedio')",
        [scene.member.id],
      );
      await expectRejected(
        "insert into public.reports (reporter_id, target_user_id, reason, details) values ($1, $2, 'assedio', $3)",
        [scene.member.id, scene.host.id, "x".repeat(1001)],
      );
      await expectRejected(
        "insert into public.reports (reporter_id, target_user_id, reason, group_id) values ($1, $2, 'assedio', $3)",
        [scene.member.id, scene.host.id, scene.groupId],
      );

      const reportId = await memberReportsHostMessage(scene);
      await expectRejected(
        "update public.reports set status = 'open', resolution_note = 'nota', resolved_at = now() where id = $1",
        [reportId],
      );
      await expectRejected(
        "update public.reports set status = 'resolved', resolved_at = null, resolution_note = 'nota' where id = $1",
        [reportId],
      );

      const stored = await fetchReport(reportId);
      expect(stored.status).toBe("open");
      expect(stored.resolution_note).toBeNull();
    });
  });
});
