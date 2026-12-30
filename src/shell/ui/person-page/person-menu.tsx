"use client";

import { Ban, Ellipsis, Flag } from "lucide-react";
import { useState } from "react";
import type { UserBlock } from "@/account/ui/profile/use-user-block";
import { useReportContent } from "@/conversations/ui/report/use-report-content";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Person } from "@/people/domain/person";
import { haptics } from "@/shared/device/haptics";
import { Button } from "@/shared/ui/button";
import { HeroChromeButton } from "@/shared/ui/hero-chrome-button";
import { Popover, PopoverContent, PopoverTitle } from "@/shared/ui/popover";
import { ConversationArchiveButton } from "@/shell/ui/person-page/conversation-archive-button";

export interface PersonMenuProps {
  person: Person;
  meId: string;
  conversation: GroupSnapshot | null;
  block: UserBlock;
}

const itemClass = "w-full justify-start";

export function PersonMenu({ person, meId, conversation, block }: PersonMenuProps) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const report = useReportContent({ subject: person, messageId: null, evidence: null });

  const leaveFor = (next: () => void) => {
    setOpen(false);
    anchor?.focus();
    next();
  };

  return (
    <>
      <HeroChromeButton
        label="Mais opções"
        align="right"
        expanded={open}
        onClick={(element) => {
          haptics.tap();
          setAnchor(element);
          setOpen(true);
        }}
      >
        <Ellipsis className="size-5" />
      </HeroChromeButton>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverContent
          anchor={anchor}
          align="end"
          className="w-64 max-w-[calc(var(--app-viewport-width)-24px)] gap-0 p-1.5"
        >
          <PopoverTitle className="sr-only">Mais opções</PopoverTitle>
          {conversation && (
            <ConversationArchiveButton snapshot={conversation} meId={meId} onDone={() => setOpen(false)} />
          )}
          <Button variant="ghost" size="lg" className={itemClass} onClick={() => leaveFor(report.openReport)}>
            <Flag aria-hidden="true" />
            Denunciar pessoa
          </Button>
          {!block.blocked && (
            <Button
              variant="ghost"
              size="lg"
              className={itemClass}
              disabled={block.read.status !== "ready"}
              pending={block.read.status === "loading"}
              onClick={() => leaveFor(block.askToBlock)}
            >
              <Ban aria-hidden="true" />
              Bloquear pessoa
            </Button>
          )}
          {block.read.status === "error" && (
            <div className="flex items-center justify-between gap-2 pl-4">
              <p role="alert" className="min-w-0 text-sm text-destructive-text">
                {block.read.message}
              </p>
              <Button variant="ghost" className="shrink-0" onClick={block.reload}>
                Tentar de novo
              </Button>
            </div>
          )}
        </PopoverContent>
      </Popover>
      {report.dialog}
    </>
  );
}
