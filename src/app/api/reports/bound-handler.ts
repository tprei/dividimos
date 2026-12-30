import "server-only";
import { NextResponse } from "next/server";
import { createClient } from "@/shared/backend/supabase-server";
import { createAdminClient } from "@/shared/backend/supabase-admin";
import { fromPgBytea } from "@/shared/kernel/bytes";
import { CHAT_COMMITMENT_BYTES, CHAT_SIGNATURE_BYTES, isCanonicalUuid } from "@/groups/infrastructure/message-format";
import { AppError } from "@/shared/backend/api-error";
import { enforceRateLimit } from "@/shared/backend/rate-limit";
import {
  verifyReportMessageEvidence,
  type LiveReportChatBinding,
} from "@/conversations/infrastructure/report-evidence";
import { sendBoundReportToTelegram } from "@/conversations/server/deliver-report";
import {
  isExactReportRecord,
  isReportReason,
  parseBoundReportInput,
  type BoundReportNotification,
} from "@/conversations/domain/report";
import {
  codeFromMessage,
  RequestError,
  requestErrorMessage,
  type RequestErrorCode,
} from "@/shared/kernel/request-error";
import type { Database } from "@/shared/backend/database";

const MAX_REPORT_BODY_BYTES = 32 * 1024;
const LIVE_KEYS = [
  "kind",
  "groupId",
  "clientId",
  "epoch",
  "senderGeneration",
  "ctDigest",
  "commitment",
  "authorSignature",
] as const;
const RECEIPT_KEYS = [
  "report_id",
  "reason",
  "details",
  "message_snapshot",
  "notified_at",
  "reporter_handle",
  "target_handle",
  "group_id",
] as const;
const HANDLE = /^[a-z0-9_]{3,30}$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/;

type ReportReceipt = BoundReportNotification & { notified_at: string | null };
type ReportChatBinding = LiveReportChatBinding | { kind: "reported"; report: ReportReceipt };
type WriteArgs = Extract<Database["public"]["Functions"]["report_content"]["Args"], { p_ct_digest: unknown }>;
type NullableWriteArg = "p_message_id" | "p_details" | "p_message_snapshot" | "p_commitment" | "p_ct_digest";
type WriteInput = { [K in keyof WriteArgs]: K extends NullableWriteArg ? WriteArgs[K] | null : WriteArgs[K] };

function failure(code: RequestErrorCode): Response {
  const status =
    code === "unauthenticated"
      ? 401
      : code === "not_a_member" || code === "account_deleted"
        ? 403
        : code === "message_not_found" || code === "user_not_found" || code === "report_not_found"
          ? 404
          : code === "invalid_argument"
            ? 400
            : code === "report_rate_limited"
              ? 429
              : code === "report_delivery_failed" || code === "report_rate_limit_unavailable"
                ? 503
                : 500;
  return NextResponse.json({ error: { code, message: requestErrorMessage(new RequestError(code)) } }, { status });
}

async function readReportJson(request: Request): Promise<unknown> {
  if (!request.body || Number(request.headers.get("content-length")) > MAX_REPORT_BODY_BYTES) {
    throw new RequestError("invalid_argument");
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let done = false;
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      done = chunk.done;
      if (chunk.done) return JSON.parse(text + decoder.decode());
      size += chunk.value.byteLength;
      if (size > MAX_REPORT_BODY_BYTES) throw new RequestError("invalid_argument");
      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    if (!done) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && isCanonicalUuid(value);
}

function isPositiveInt4(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 2147483647;
}

function isPgBytea(value: unknown, length: number): value is string {
  return typeof value === "string" && value.length === 2 + 2 * length && /^\\x[0-9a-f]+$/.test(value);
}

function isStoredText(value: unknown, min: number, max: number): value is string | null {
  if (value === null) return true;
  if (typeof value !== "string") return false;
  let count = 0;
  for (const scalar of value) {
    const code = scalar.codePointAt(0) ?? 0;
    if (code === 0 || (code >= 0xd800 && code <= 0xdfff) || ++count > max) return false;
  }
  return count >= min;
}

function isTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || !TIMESTAMP.test(value)) return false;
  const iso = value
    .replace(" ", "T")
    .replace(/([+-]\d{2})(\d{2})?$/, (_, h: string, m?: string) => `${h}:${m ?? "00"}`);
  return Number.isFinite(Date.parse(iso));
}

function decodeReportReceipt(value: unknown): ReportReceipt {
  if (!isExactReportRecord(value, RECEIPT_KEYS)) throw new RequestError("invalid_wire");
  const { report_id, reason, details, message_snapshot, notified_at, reporter_handle, target_handle, group_id } = value;
  if (
    !isUuid(report_id) ||
    !isReportReason(reason) ||
    !isStoredText(details, 1, 1000) ||
    !isStoredText(message_snapshot, 1, 2000) ||
    (group_id !== null && !isUuid(group_id)) ||
    (notified_at !== null && !isTimestamp(notified_at)) ||
    typeof reporter_handle !== "string" ||
    !HANDLE.test(reporter_handle) ||
    typeof target_handle !== "string" ||
    !HANDLE.test(target_handle)
  ) {
    throw new RequestError("invalid_wire");
  }
  return { report_id, reason, details, message_snapshot, notified_at, reporter_handle, target_handle, group_id };
}

function decodeReportChatBinding(value: unknown): ReportChatBinding {
  if (isExactReportRecord(value, ["kind", "report"]) && value.kind === "reported") {
    const report = decodeReportReceipt(value.report);
    if (report.group_id === null) throw new RequestError("invalid_wire");
    return { kind: "reported", report };
  }
  if (!isExactReportRecord(value, LIVE_KEYS)) throw new RequestError("invalid_wire");
  const { kind, groupId, clientId, epoch, senderGeneration, ctDigest, commitment, authorSignature } = value;
  if (
    kind !== "live" ||
    !isUuid(groupId) ||
    !isUuid(clientId) ||
    !isPositiveInt4(epoch) ||
    !isPositiveInt4(senderGeneration) ||
    !isPgBytea(ctDigest, 32) ||
    !isPgBytea(commitment, CHAT_COMMITMENT_BYTES) ||
    !isPgBytea(authorSignature, CHAT_SIGNATURE_BYTES)
  ) {
    throw new RequestError("invalid_wire");
  }
  return { kind, groupId, clientId, epoch, senderGeneration, ctDigest, commitment, authorSignature };
}

function reportRpcError(error: { code: string; message: string }): RequestError {
  return new RequestError(error.code === "22P02" ? "invalid_argument" : codeFromMessage(error.message));
}

export async function postBoundReport(request: Request): Promise<Response> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getClaims();
    const callerId = data?.claims.sub;
    if (error || typeof callerId !== "string" || callerId.length === 0) {
      return failure("unauthenticated");
    }

    try {
      await enforceRateLimit("reports.create", callerId);
    } catch (limitError) {
      return failure(
        limitError instanceof AppError && limitError.code === "RATE_LIMIT_EXCEEDED"
          ? "report_rate_limited"
          : "report_rate_limit_unavailable",
      );
    }

    let body: unknown;
    try {
      body = await readReportJson(request);
    } catch {
      return failure("invalid_argument");
    }
    const input = parseBoundReportInput(body);
    const { targetUserId, messageId, evidence } = input;
    const admin = createAdminClient();
    const scope = { p_reporter_id: callerId, p_target_user_id: targetUserId };
    let live: LiveReportChatBinding | null = null;
    let report: ReportReceipt | null = null;
    if (messageId !== null) {
      const { data: raw, error: bindingError } = await admin.rpc("read_report_chat_binding", {
        ...scope,
        p_message_id: messageId,
      });
      if (bindingError) throw reportRpcError(bindingError);
      const binding = decodeReportChatBinding(raw);
      if (binding.kind === "reported") {
        if (binding.report.message_snapshot !== evidence.text) return failure("invalid_argument");
        report = binding.report;
      } else {
        const { data: key, error: keyError } = await admin
          .from("account_keys")
          .select("identity_public_key")
          .eq("user_id", targetUserId)
          .eq("generation", binding.senderGeneration)
          .maybeSingle();
        if (keyError) throw new RequestError("unknown");
        if (!isExactReportRecord(key, ["identity_public_key"]) || !isPgBytea(key.identity_public_key, 32)) {
          throw new RequestError("invalid_wire");
        }
        await verifyReportMessageEvidence({
          targetUserId,
          binding,
          authorPublicRaw: fromPgBytea(key.identity_public_key),
          evidence,
        });
        live = binding;
      }
    }

    if (report === null) {
      const args: WriteInput = {
        ...scope,
        p_reason: input.reason,
        p_message_id: messageId,
        p_details: input.details,
        p_message_snapshot: evidence?.text ?? null,
        p_commitment: live?.commitment ?? null,
        p_ct_digest: live?.ctDigest ?? null,
      };
      const { data: raw, error: writeError } = await admin.rpc("report_content", args as WriteArgs).single();
      if (writeError) throw reportRpcError(writeError);
      report = decodeReportReceipt(raw);
      if (report.group_id !== (live?.groupId ?? null) || report.message_snapshot !== args.p_message_snapshot) {
        throw new RequestError("invalid_wire");
      }
    }

    if (report.notified_at === null) {
      await sendBoundReportToTelegram(report);
      try {
        const { error: receiptError } = await admin.rpc("mark_report_notified", { p_report_id: report.report_id });
        if (receiptError) return failure("report_delivery_failed");
      } catch {
        return failure("report_delivery_failed");
      }
    }

    return NextResponse.json({ reportId: report.report_id, delivered: true });
  } catch (error) {
    if (!(error instanceof RequestError)) {
      console.error("[reports] unhandled route error", {
        code: "unknown",
        kind: error instanceof Error ? error.name : typeof error,
      });
    }
    return failure(error instanceof RequestError ? error.code : "unknown");
  }
}
