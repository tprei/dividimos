import { z } from "zod/mini";
import { isReportUuid, parseBoundReportInput, type BoundReportInput, type ReportResult } from "@/lib/reports";
import { codeFromMessage, LedgerError } from "@/lib/sync/errors";
import { networkFailure, pageLeavesSoFar } from "@/lib/sync/request-lifecycle";
import { decodeWire, WireString } from "@/lib/wire";

const ReportErrorSchema = z.object({ error: z.object({ code: WireString }) });
const ReportAckSchema = z.object({
  reportId: z.custom<string>(isReportUuid),
  delivered: z.literal(true),
});

export async function reportContent(input: BoundReportInput): Promise<ReportResult> {
  const payload = parseBoundReportInput(input);
  const requestedAt = pageLeavesSoFar();
  let response: Response;
  try {
    response = await fetch("/api/reports", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (cause) {
    throw networkFailure(cause, requestedAt);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch (cause) {
    throw new LedgerError("invalid_wire", { cause });
  }
  if (!response.ok) {
    const error = decodeWire(ReportErrorSchema, body);
    if (!error.ok) throw new LedgerError("invalid_wire");
    throw new LedgerError(codeFromMessage(error.value.error.code));
  }
  const ack = decodeWire(ReportAckSchema, body);
  if (!ack.ok) throw new LedgerError("invalid_wire");
  return ack.value;
}
