"use client";

import { useRef, useState } from "react";
import { Flag } from "lucide-react";
import type { Person } from "@/people/domain/person";
import { ReportDialog, type ReportDialogState } from "@/conversations/ui/report/report-dialog";
import { ReportActionMenu } from "@/conversations/ui/report/report-action-menu";
import { Button } from "@/shared/ui/button";
import type { BoundReportInput, ReportMessageEvidence, ReportReason } from "@/conversations/domain/report";
import { reportContent } from "@/conversations/application/report-content";
import {
  isUnknownOutcome,
  RequestError,
  requestErrorMessage,
  type RequestErrorCode,
} from "@/shared/kernel/request-error";

const RETRYABLE_CODES: Partial<Record<RequestErrorCode, true>> = {
  report_delivery_failed: true,
  report_rate_limited: true,
  report_rate_limit_unavailable: true,
};

export type ReportContentActionProps = {
  subject: Pick<Person, "id" | "name" | "handle" | "avatarUrl">;
} & (
  | { presentation: "profile"; messageId: null; evidence: null }
  | { presentation: "message-menu"; messageId: string; evidence: ReportMessageEvidence | null }
);

type ReportSession =
  | { status: "closed" }
  | { status: "draft"; evidence: ReportMessageEvidence | null; reason: ReportReason | ""; details: string }
  | { status: "submitting"; input: BoundReportInput }
  | { status: "retry"; input: BoundReportInput; message: string; open: boolean }
  | { status: "refused"; message: string; reason: ReportReason; details: string | null }
  | { status: "success"; reportId: string };

export function ReportContentAction({ subject, messageId, evidence, presentation }: ReportContentActionProps): React.JSX.Element {
  const [menuOpen, setMenuOpen] = useState(false);
  const [session, setSession] = useState<ReportSession>({ status: "closed" });
  const inFlight = useRef(false);
  const reportable = messageId === null || evidence !== null;
  const attempt = session.status === "submitting" || session.status === "retry" ? session.input : null;
  const showMenuTrigger = reportable || attempt !== null;

  if (!showMenuTrigger && menuOpen) setMenuOpen(false);
  if (session.status === "draft" && messageId !== null && (
    evidence === null || session.evidence?.salt !== evidence.salt || session.evidence.text !== evidence.text
  )) {
    setSession({ status: "closed" });
  }

  const dialogOpen = session.status !== "closed" && (session.status !== "retry" || session.open);
  const draft = session.status === "draft" || session.status === "refused" ? session : null;
  const reason = attempt?.reason ?? draft?.reason ?? "";
  const details = attempt?.details ?? draft?.details ?? "";
  const dialogState: ReportDialogState = session.status === "retry" || session.status === "refused"
    ? { status: "error", message: session.message }
    : session.status === "submitting" || session.status === "success" ? session : { status: "idle" };

  function openDialog(): void {
    if (session.status === "retry") {
      setSession({ ...session, open: true });
    } else if (reportable && !inFlight.current) {
      setSession({ status: "draft", evidence, reason: "", details: "" });
    }
  }

  function closeDialog(): void {
    if (inFlight.current) return;
    setSession(session.status === "retry" ? { ...session, open: false } : { status: "closed" });
  }

  async function submit(): Promise<void> {
    if (inFlight.current) return;
    let input: BoundReportInput;
    if (session.status === "retry" && session.open) {
      input = session.input;
    } else if (session.status === "draft" && session.reason !== "" && reportable) {
      const common = { targetUserId: subject.id, reason: session.reason, details: session.details.trim() || null };
      if (messageId === null) input = { ...common, messageId: null, evidence: null };
      else if (session.evidence !== null) input = { ...common, messageId, evidence: session.evidence };
      else return;
    } else {
      return;
    }
    inFlight.current = true;
    setSession({ status: "submitting", input });
    try {
      const result = await reportContent(input);
      setSession({ status: "success", reportId: result.reportId });
    } catch (error) {
      const message = requestErrorMessage(error);
      const retryable = isUnknownOutcome(error) || (error instanceof RequestError && RETRYABLE_CODES[error.code] === true);
      setSession(retryable
        ? { status: "retry", input, message, open: true }
        : { status: "refused", message, reason: input.reason, details: input.details });
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <>
      {presentation === "message-menu" ? (
        showMenuTrigger && <ReportActionMenu open={menuOpen} onOpenChange={setMenuOpen} onReport={openDialog} />
      ) : (
        <Button variant="outline" size="lg" className="w-full" onClick={openDialog}>
          <Flag aria-hidden="true" />
          Denunciar pessoa
        </Button>
      )}
      <ReportDialog
        open={dialogOpen}
        subject={subject}
        kind={messageId === null ? "user" : "message"}
        messagePreview={attempt?.evidence?.text ?? (session.status === "draft" ? session.evidence?.text ?? null : null)}
        reason={reason}
        details={details}
        frozen={attempt !== null || session.status === "refused"}
        state={dialogState}
        errorKind={session.status === "retry" ? "retryable" : "terminal"}
        onReasonChange={(next) => { if (session.status === "draft") setSession({ ...session, reason: next }); }}
        onDetailsChange={(next) => { if (session.status === "draft") setSession({ ...session, details: next }); }}
        onSubmit={() => void submit()}
        onClose={closeDialog}
      />
    </>
  );
}
