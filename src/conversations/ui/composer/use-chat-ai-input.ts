"use client";

import { useCallback, useRef, useState } from "react";
import { type MemberContext, useAiExpenseParse } from "@/expenses/ui/use-ai-expense-parse";
import type { TypedExpense } from "@/expenses/domain/parsed-expense";
import { haptics } from "@/shared/device/haptics";
import { playSound } from "@/shared/device/sounds";
import { discardChoice, useConfirmation } from "@/shared/ui/use-confirmation";
import { useAiConsentGate } from "@/expenses/ui/consent/use-ai-consent-gate";
import { useDraftMessageId } from "@/conversations/ui/composer/use-draft-message-id";
import type { DraftConfirmOutcome } from "@/conversations/ui/composer/chat-ai-input";
import type { ChatDraftStatus } from "@/conversations/ui/composer/chat-draft-card";

type InputMode = "normal" | "ai";

interface ChatAiInputStateOptions {
  groupId: string;
  onStartDraft: () => void;
  onConfirmDraft: (result: TypedExpense) => Promise<DraftConfirmOutcome>;
  onEditDraft: (result: TypedExpense) => void;
  pendingDraft: { view: TypedExpense; status: "confirming" | "unknown" } | null;
}

export function useChatAiInput({
  groupId,
  onStartDraft,
  onConfirmDraft,
  onEditDraft,
  pendingDraft,
}: ChatAiInputStateOptions) {
  const [mode, setMode] = useState<InputMode>("normal");
  const [text, setText] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const { parse: parseText, isParsing, result, error, reset } = useAiExpenseParse();
  const [confirmStatus, setConfirmStatus] = useState<ChatDraftStatus>("idle");
  const [confirmError, setConfirmError] = useState<string | undefined>();
  const parse = useCallback(async (draftText: string, members?: MemberContext[]) => {
    setConfirmStatus("idle");
    setConfirmError(undefined);
    onStartDraft();
    await parseText(draftText, members);
  }, [onStartDraft, parseText]);
  const { requestConsent, dialogProps } = useAiConsentGate();
  const { messageIdFor, draftEdited, draftSent } = useDraftMessageId(groupId);
  const { confirm, confirmation } = useConfirmation();

  const isAiMode = mode === "ai";
  const declineToNormal = useCallback(() => {
    setMode("normal");
    reset();
  }, [reset]);
  const [savedDraft, setSavedDraft] = useState<TypedExpense | null>(null);
  const [lastPendingStatus, setLastPendingStatus] = useState(pendingDraft?.status);
  if (pendingDraft?.status !== lastPendingStatus) {
    setLastPendingStatus(pendingDraft?.status);
    if (lastPendingStatus === "unknown" && pendingDraft === null) {
      setSavedDraft(result);
      setMode("normal");
    }
  }
  const draftView = pendingDraft?.view ?? (result === savedDraft ? null : result);
  const hasDraft = draftView !== null;
  const isConfirming = confirmStatus === "confirming";
  const isPending = isConfirming || pendingDraft !== null;

  const handleSparkleToggle = useCallback(async () => {
    if (isPending) return;
    if (hasDraft && !(await confirm(discardChoice("Descartar esta conta?")))) return;
    if (hasDraft || isParsing) {
      reset();
      setText("");
      setMode("normal");
      return;
    }
    if (!isAiMode) {
      requestConsent(
        () => {
          setMode("ai");
          setTimeout(() => inputRef.current?.focus(), 50);
        },
        declineToNormal,
      );
      return;
    }
    setMode("normal");
    setTimeout(() => inputRef.current?.focus(), 50);
  }, [hasDraft, isParsing, isPending, reset, isAiMode, requestConsent, declineToNormal, confirm]);

  // Synchronous so a double submit cannot start two sends before React
  // re-renders with the pending state.
  const sendingRef = useRef(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  // Bumped on every edit: a success only clears text the user has not touched
  // since submitting, or text that is still exactly what was sent (an IME that
  // commits its marked text after the send bumps this without a real edit).
  const editGenerationRef = useRef(0);

  const leaveAiMode = useCallback(async () => {
    if (hasDraft && !(await confirm(discardChoice("Descartar esta conta?")))) return;
    setMode("normal");
    reset();
    setText("");
  }, [confirm, hasDraft, reset]);

  const handleConfirm = useCallback(
    async (draft: TypedExpense) => {
      setConfirmStatus("confirming");
      setConfirmError(undefined);
      const outcome = await onConfirmDraft(draft);
      if ("unresolved" in outcome) {
        setConfirmStatus("idle");
        return;
      }
      if ("error" in outcome) {
        setConfirmStatus("error");
        setConfirmError(outcome.error);
        return;
      }
      setConfirmStatus("confirmed");
      if ("expenseId" in outcome) {
        haptics.success();
        playSound("nota");
      }
      reset();
      setText("");
      setMode("normal");
    },
    [onConfirmDraft, reset],
  );

  const handleEdit = useCallback(
    (draft: TypedExpense) => {
      if (isPending) return;
      onEditDraft(draft);
      reset();
      setText("");
      setMode("normal");
    },
    [onEditDraft, reset, isPending],
  );

  return {
    isAiMode,
    text,
    setText,
    inputRef,
    declineToNormal,
    parse,
    isParsing,
    error,
    draftView,
    hasDraft,
    confirmStatus,
    confirmError,
    isPending,
    handleSparkleToggle,
    leaveAiMode,
    handleConfirm,
    handleEdit,
    sending,
    setSending,
    sendError,
    setSendError,
    sendingRef,
    editGenerationRef,
    requestConsent,
    dialogProps,
    confirm,
    confirmation,
    messageIdFor,
    draftEdited,
    draftSent,
  };
}
