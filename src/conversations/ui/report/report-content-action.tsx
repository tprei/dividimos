"use client";

import { useState } from "react";
import type { Person } from "@/people/domain/person";
import { ReportActionMenu } from "@/conversations/ui/report/report-action-menu";
import { useReportContent } from "@/conversations/ui/report/use-report-content";
import type { ReportMessageEvidence } from "@/conversations/domain/report";

export interface ReportContentActionProps {
  subject: Pick<Person, "id" | "name" | "handle" | "avatarUrl">;
  messageId: string;
  evidence: ReportMessageEvidence | null;
}

export function ReportContentAction({ subject, messageId, evidence }: ReportContentActionProps): React.JSX.Element {
  const [menuOpen, setMenuOpen] = useState(false);
  const { canOpen, openReport, dialog } = useReportContent({ subject, messageId, evidence });

  if (!canOpen && menuOpen) setMenuOpen(false);

  return (
    <>
      {canOpen && <ReportActionMenu open={menuOpen} onOpenChange={setMenuOpen} onReport={openReport} />}
      {dialog}
    </>
  );
}
