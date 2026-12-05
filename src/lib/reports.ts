import { fromBase64Url, toBase64Url } from "@/lib/e2ee/bytes";
import type { Database } from "@/types/database";
import { LedgerError } from "@/lib/sync/errors";

export type ReportReason = Database["public"]["Enums"]["report_reason"];

export const REPORT_REASON_LABELS = {
  assedio: "Assédio ou perseguição",
  discurso_de_odio: "Discurso de ódio",
  ameaca_ou_violencia: "Ameaça ou violência",
  conteudo_sexual: "Conteúdo sexual impróprio",
  golpe_ou_spam: "Golpe ou spam",
  outro: "Outro motivo",
} satisfies Record<ReportReason, string>;

export type ReportMessageEvidence = Readonly<{ text: string; salt: string }>;

export type BoundReportInput = Readonly<{
  targetUserId: string;
  reason: ReportReason;
  details: string | null;
} & (
  | { messageId: null; evidence: null }
  | { messageId: string; evidence: ReportMessageEvidence }
)>;

export interface ReportResult {
  reportId: string;
  delivered: true;
}

export interface BoundReportNotification {
  report_id: string;
  reason: ReportReason;
  details: string | null;
  message_snapshot: string | null;
  reporter_handle: string;
  target_handle: string;
  group_id: string | null;
}

export function isReportUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function isReportReason(value: unknown): value is ReportReason {
  return typeof value === "string" && Object.hasOwn(REPORT_REASON_LABELS, value);
}

function normalizeReportDetails(value: string | null): string | null {
  if (value === null) return null;
  if (/\p{Cc}/u.test(value.replace(/[\n\t]/gu, ""))) {
    throw new LedgerError("invalid_argument");
  }
  const details = value.trim();
  if (Array.from(details).length > 1000) throw new LedgerError("invalid_argument");
  return details || null;
}

const BOUND_REPORT_KEYS = ["targetUserId", "messageId", "reason", "details", "evidence"] as const;
const MESSAGE_EVIDENCE_KEYS = ["text", "salt"] as const;

export function isExactReportRecord<K extends string>(
  value: unknown,
  keys: readonly K[],
): value is Record<K, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) &&
    Reflect.ownKeys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function isBoundReportUuid(value: unknown): value is string {
  return isReportUuid(value) && value === value.toLowerCase();
}

// Match the chat codec's 1..2,000 scalar rule without changing the opened text.
function isReportMessageText(value: unknown): value is string {
  if (typeof value !== "string") return false;
  let length = 0;
  for (const scalar of value) {
    const code = scalar.codePointAt(0) ?? 0;
    if (code === 0 || (code >= 0xd800 && code <= 0xdfff) || ++length > 2000) return false;
  }
  return length > 0;
}

export function parseReportMessageOpening(value: unknown): ReportMessageEvidence & { saltBytes: Uint8Array } {
  if (!isExactReportRecord(value, MESSAGE_EVIDENCE_KEYS)) throw new LedgerError("invalid_argument");
  const { text, salt } = value;
  if (!isReportMessageText(text) || typeof salt !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(salt)) {
    throw new LedgerError("invalid_argument");
  }
  const saltBytes = fromBase64Url(salt);
  if (saltBytes.length !== 32 || toBase64Url(saltBytes) !== salt) throw new LedgerError("invalid_argument");
  return { text, salt, saltBytes };
}

export function parseBoundReportInput(value: unknown): BoundReportInput {
  if (!isExactReportRecord(value, BOUND_REPORT_KEYS)) throw new LedgerError("invalid_argument");
  const { targetUserId, messageId, reason, details, evidence } = value;
  if (!isBoundReportUuid(targetUserId) || !isReportReason(reason) ||
      (details !== null && (typeof details !== "string" || /\p{Cs}/u.test(details)))) {
    throw new LedgerError("invalid_argument");
  }
  const common = { targetUserId, reason, details: normalizeReportDetails(details) };
  if (messageId === null && evidence === null) return Object.freeze({ ...common, messageId, evidence });
  if (!isBoundReportUuid(messageId)) throw new LedgerError("invalid_argument");
  const { text, salt } = parseReportMessageOpening(evidence);
  return Object.freeze({ ...common, messageId, evidence: Object.freeze({ text, salt }) });
}

function summaryLine(value: string, limit: number): string {
  const points = Array.from(value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " "));
  return points.length > limit ? `${points.slice(0, limit).join("")}…` : points.join("");
}

export function formatReportNotification(report: BoundReportNotification): string {
  return [
    `Denúncia Dividimos: ${report.report_id}`,
    `Motivo: ${REPORT_REASON_LABELS[report.reason]}`,
    `Quem denunciou: ${summaryLine(report.reporter_handle, 30)}`,
    `Pessoa denunciada: ${summaryLine(report.target_handle, 30)}`,
    `Grupo: ${report.group_id === null ? "Sem grupo disponível" : summaryLine(report.group_id, 80)}`,
    `Mensagem: ${report.message_snapshot === null ? "Sem texto disponível" : summaryLine(report.message_snapshot, 500)}`,
    `Detalhes: ${report.details === null ? "Não informados" : summaryLine(report.details, 300)}`,
    "Revisar no Supabase em até 24 horas.",
  ].join("\n");
}

export interface ReportInput {
  targetUserId: string;
  messageId: string | null;
  reason: ReportReason;
  details: string | null;
}

export interface ReportNotification {
  report_id: string;
  reason: ReportReason;
  details: string | null;
  message_snapshot: string | null;
  reporter_handle: string;
  target_handle: string;
  group_name: string | null;
}

export function parseReportInput(value: unknown): ReportInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new LedgerError("invalid_argument");
  }
  const input = value as Record<string, unknown>;
  if (!isReportUuid(input.targetUserId) || !isReportReason(input.reason)) {
    throw new LedgerError("invalid_argument");
  }
  if (input.messageId != null && !isReportUuid(input.messageId)) {
    throw new LedgerError("invalid_argument");
  }
  if (input.details != null && typeof input.details !== "string") {
    throw new LedgerError("invalid_argument");
  }
  if (typeof input.details === "string" &&
      /[\p{Cc}]/u.test(input.details.replace(/[\n\t]/gu, ""))) {
    throw new LedgerError("invalid_argument");
  }
  const details = typeof input.details === "string" ? input.details.trim() : "";
  if (Array.from(details).length > 1000) throw new LedgerError("invalid_argument");
  return {
    targetUserId: input.targetUserId,
    messageId: typeof input.messageId === "string" ? input.messageId : null,
    reason: input.reason,
    details: details || null,
  };
}
