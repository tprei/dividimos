import "server-only";
import { formatReportNotification, type BoundReportNotification } from "@/conversations/domain/report";
import { RequestError } from "@/shared/kernel/request-error";
import * as z from "zod/mini";

const TelegramSendResultSchema = z.object({ ok: z.literal(true) });

export function sendBoundReportToTelegram(report: BoundReportNotification): Promise<void> {
  return sendNotification(report.report_id, formatReportNotification(report));
}

async function sendNotification(reportId: string, text: string): Promise<void> {
  const token = process.env.ALERT_TELEGRAM_BOT_TOKEN;
  const chatId = process.env.ALERT_TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    console.error("[reports] delivery failed", { reportId, kind: "unconfigured" });
    throw new RequestError("report_delivery_failed");
  }
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        link_preview_options: { is_disabled: true },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const payload: unknown = await response.json();
    if (!response.ok) {
      console.error("[reports] delivery failed", {
        reportId,
        kind: `http_${response.status}`,
      });
      throw new RequestError("report_delivery_failed");
    }
    if (!TelegramSendResultSchema.safeParse(payload).success) {
      console.error("[reports] delivery failed", { reportId, kind: "not_ok" });
      throw new RequestError("report_delivery_failed");
    }
  } catch (error) {
    if (error instanceof RequestError) throw error;
    const kind =
      error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError")
        ? "timeout"
        : "network";
    console.error("[reports] delivery failed", { reportId, kind });
    throw new RequestError("report_delivery_failed");
  }
}
