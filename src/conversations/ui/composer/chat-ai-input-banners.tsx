"use client";

import { AnimatePresence, motion } from "framer-motion";
import { ChatDraftCard, type ChatDraftStatus } from "@/conversations/ui/composer/chat-draft-card";
import { popIn } from "@/shared/ui/animations";
import type { TypedExpense } from "@/expenses/domain/parsed-expense";
import { BrandMark } from "@/shared/ui/brand-mark";
import { Skeleton } from "@/shared/ui/skeleton";

interface ChatAiInputBannersProps {
  isParsing: boolean;
  hasDraft: boolean;
  draftView: TypedExpense | null;
  parseError: string | null;
  sendError: string | null;
  onConfirm: (draft: TypedExpense) => Promise<void>;
  onDiscard: () => Promise<void>;
  onEdit: (draft: TypedExpense) => void;
  status: ChatDraftStatus;
  errorMessage: string | undefined;
}

export function ChatAiInputBanners({
  isParsing,
  hasDraft,
  draftView,
  parseError,
  sendError,
  onConfirm,
  onDiscard,
  onEdit,
  status,
  errorMessage,
}: ChatAiInputBannersProps) {
  return (
    <AnimatePresence mode="wait">
      {isParsing && (
        <motion.div
          key="parsing"
          variants={popIn}
          initial="hidden"
          animate="visible"
          exit="exit"
          className="rounded-2xl border bg-card p-4"
          role="status"
          aria-label="Carregando"
          data-testid="parsing-skeleton"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10">
              <BrandMark state="working" className="size-5" />
            </div>
            <div className="space-y-1.5">
              <Skeleton variant="shimmer" className="h-3 w-32" />
              <Skeleton variant="shimmer" className="h-3 w-20" />
            </div>
          </div>
        </motion.div>
      )}

      {draftView !== null && !isParsing && (
        <motion.div
          key="draft"
          variants={popIn}
          initial="hidden"
          animate="visible"
          exit="exit"
          className="max-h-[calc(var(--app-viewport-height,100dvh)*0.35)] overflow-y-auto overscroll-contain rounded-2xl"
        >
          <ChatDraftCard
            result={draftView}
            onConfirm={onConfirm}
            onDiscard={onDiscard}
            onEdit={onEdit}
            status={status}
            errorMessage={errorMessage}
          />
        </motion.div>
      )}

      {parseError && !isParsing && !hasDraft && (
        <motion.div
          key="error"
          variants={popIn}
          initial="hidden"
          animate="visible"
          exit="exit"
          className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-xs text-destructive-text"
          data-testid="parse-error"
        >
          {parseError}
        </motion.div>
      )}

      {sendError !== null && (
        <motion.div
          key="send-error"
          variants={popIn}
          initial="hidden"
          animate="visible"
          exit="exit"
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-xs text-destructive-text"
          data-testid="send-error"
        >
          {sendError}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
