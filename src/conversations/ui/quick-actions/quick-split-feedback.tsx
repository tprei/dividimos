import { AnimatePresence, motion } from "framer-motion";
import { Money } from "@/shared/ui/money";
import { UNKNOWN_OUTCOME_MESSAGE } from "@/settlements/ui/pay/pending-operation";
import { popIn } from "@/shared/ui/animations";
import type { Person } from "@/people/domain/person";
import type { QuickSplitShareAmounts } from "@/conversations/domain/quick-split-rules";
import type { QuickSplitStatus } from "@/conversations/ui/quick-actions/quick-split-sheet";

interface QuickSplitFeedbackProps {
  status: QuickSplitStatus;
  errorMessage: string | undefined;
  isUnknown: boolean;
  shares: QuickSplitShareAmounts | null;
  payerId: string;
  currentUserId: string;
  counterparty: Person;
  myShareCents: number;
  otherShareCents: number;
}

export function QuickSplitFeedback({
  status,
  errorMessage,
  isUnknown,
  shares,
  payerId,
  currentUserId,
  counterparty,
  myShareCents,
  otherShareCents,
}: QuickSplitFeedbackProps) {
  return (
    <>
      <AnimatePresence mode="wait">
        {status === "error" && errorMessage && (
          <motion.p
            key="error"
            variants={popIn} initial="hidden" animate="visible" exit="exit"
            className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive-text"
            data-testid="quick-split-error"
          >
            {errorMessage}
          </motion.p>
        )}
      </AnimatePresence>
      {isUnknown && (
        <p
          role="status"
          className="rounded-xl border border-border bg-muted/50 p-3 text-xs text-muted-foreground"
          data-testid="quick-split-unknown"
        >
          {UNKNOWN_OUTCOME_MESSAGE}
        </p>
      )}
      {shares && (
        <div
          className="rounded-xl border border-primary/20 bg-primary/5 p-3 text-xs font-medium text-foreground"
          data-testid="quick-split-debt-summary"
        >
          {payerId === currentUserId ? (
            <>
              {counterparty.name} deve <Money cents={otherShareCents} /> para você
            </>
          ) : (
            <>
              Você deve <Money cents={myShareCents} /> para {counterparty.name}
            </>
          )}
        </div>
      )}
    </>
  );
}
