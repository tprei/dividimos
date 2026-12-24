"use client";

import { motion, AnimatePresence } from "framer-motion";
import { AlertTriangle, XCircle } from "lucide-react";
import { popIn } from "@/shared/ui/animations";
import type { TypedExpense } from "@/expenses/domain/parsed-expense";
import { UNKNOWN_OUTCOME_MESSAGE } from "@/settlements/ui/pay/pending-operation";
import { ChatDraftCardHeader } from "@/conversations/ui/composer/chat-draft-card-header";
import { ChatDraftCardDetails } from "@/conversations/ui/composer/chat-draft-card-details";
import { ChatDraftCardActions } from "@/conversations/ui/composer/chat-draft-card-actions";

export type ChatDraftStatus = "idle" | "confirming" | "confirmed" | "error" | "unknown";

interface ChatDraftCardProps {
  result: TypedExpense;
  onConfirm: (result: TypedExpense) => void;
  onEdit: (result: TypedExpense) => void;
  onDiscard?: () => void;
  status?: ChatDraftStatus;
  errorMessage?: string;
}

export function ChatDraftCard({
  result,
  onConfirm,
  onEdit,
  onDiscard,
  status = "idle",
  errorMessage,
}: ChatDraftCardProps) {
  const isLowConfidence = result.confidence === "low";
  const isConfirming = status === "confirming";
  const isConfirmed = status === "confirmed";
  const isError = status === "error";
  const isUnknown = status === "unknown";
  const isLocked = isConfirming || isConfirmed || isUnknown;

  return (
    <motion.div
      variants={popIn} initial="hidden" animate="visible"
      className="rounded-2xl border bg-card p-4"
      data-testid="chat-draft-card"
    >
      <ChatDraftCardHeader confidence={result.confidence} isConfirmed={isConfirmed} />

      <ChatDraftCardDetails result={result} />

      {isLowConfidence && !isConfirmed && (
        <div
          className="mt-3 flex items-center gap-2 rounded-xl border border-warning/30 bg-warning/10 p-3 text-xs text-warning-text"
          data-testid="low-confidence-warning"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          A IA não tem certeza sobre alguns dados. Revise antes de confirmar.
        </div>
      )}

      <AnimatePresence mode="wait">
        {isError && errorMessage && (
          <motion.div
            key="error"
            variants={popIn} initial="hidden" animate="visible" exit="exit"
            className="mt-3 flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive-text"
            data-testid="draft-error"
          >
            <XCircle className="h-3.5 w-3.5 shrink-0" />
            {errorMessage}
          </motion.div>
        )}
      </AnimatePresence>
      {isUnknown && (
        <div
          role="status"
          className="mt-3 rounded-xl border border-border bg-muted/50 p-3 text-xs text-muted-foreground"
          data-testid="draft-unknown"
        >
          {UNKNOWN_OUTCOME_MESSAGE}
        </div>
      )}

      {!isConfirmed && (
        <ChatDraftCardActions
          result={result}
          onConfirm={onConfirm}
          onEdit={onEdit}
          onDiscard={onDiscard}
          isConfirming={isConfirming}
          isConfirmed={isConfirmed}
          isLocked={isLocked}
        />
      )}
    </motion.div>
  );
}
