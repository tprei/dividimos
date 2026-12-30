"use client";

import { useCallback } from "react";
import type { ComposerMenuItem } from "@/conversations/ui/composer/composer-menu";
import { ComposerDock, isImeComposing } from "@/conversations/ui/composer/composer";
import type { MemberContext } from "@/expenses/ui/use-ai-expense-parse";
import type { TypedExpense } from "@/expenses/domain/parsed-expense";
import { haptics } from "@/shared/device/haptics";
import { discardChoice } from "@/shared/ui/use-confirmation";
import { AiConsentDialog } from "@/expenses/ui/consent/ai-consent-dialog";
import { ChatAiInputBanners } from "@/conversations/ui/composer/chat-ai-input-banners";
import { ChatAiField } from "@/conversations/ui/composer/chat-ai-field";
import { useChatAiInput } from "@/conversations/ui/composer/use-chat-ai-input";

/** Explicit result so the input knows whether the text may be cleared. */
export type SendOutcome = { ok: true } | { ok: false; message: string };

/** unresolved: the send is unknown or superseded; the draft stays until retried. */
export type DraftConfirmOutcome =
  { expenseId: string } | { openedWizard: true } | { error: string } | { unresolved: true };

interface ChatAiInputProps {
  groupId: string;
  members?: MemberContext[];
  onSend?: (text: string, clientId: string) => Promise<SendOutcome>;
  /** The AI starts reading a message, so the bill it writes is a new one. */
  onStartDraft: () => void;
  onConfirmDraft: (result: TypedExpense) => Promise<DraftConfirmOutcome>;
  onEditDraft: (result: TypedExpense) => void;
  pendingDraft: { view: TypedExpense; status: "confirming" | "unknown" } | null;
  disabled?: boolean;
  /** What the plus offers besides writing a bill with AI. */
  menu?: readonly ComposerMenuItem[];
}

export function ChatAiInput(props: ChatAiInputProps) {
  const { groupId, members, onSend, pendingDraft, disabled = false, menu = [] } = props;
  const {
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
  } = useChatAiInput(props);

  const handleSubmit = useCallback(async () => {
    // The field, not state, is the truth: an IME can still hold the last
    // characters in marked text that has not reached onChange yet.
    const trimmed = (inputRef.current?.value ?? text).trim();
    if (!trimmed) return;

    if (isAiMode) {
      requestConsent(async () => {
        await parse(trimmed, members);
        setText("");
      }, declineToNormal);
      return;
    }

    if (sendingRef.current || onSend === undefined) return;
    const clientId = messageIdFor(trimmed);
    sendingRef.current = true;
    haptics.tap();
    const submittedGeneration = editGenerationRef.current;
    const submittedGroupId = groupId;
    setSending(true);
    setSendError(null);

    try {
      const outcome = await onSend(trimmed, clientId);
      if (!outcome.ok) {
        // The authored text and its client id stay exactly as they were so
        // the send is retryable as the same prepared envelope.
        setSendError(outcome.message);
        return;
      }
      draftSent();
      const fieldHoldsSent = (inputRef.current?.value ?? "").trim() === trimmed;
      if ((editGenerationRef.current === submittedGeneration || fieldHoldsSent) && submittedGroupId === groupId) {
        setText("");
        if (inputRef.current) inputRef.current.value = "";
      }
    } catch {
      setSendError("Não foi possível enviar. Tente novamente.");
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }, [
    text,
    isAiMode,
    parse,
    members,
    onSend,
    groupId,
    requestConsent,
    declineToNormal,
    messageIdFor,
    draftSent,
    setText,
    setSending,
    setSendError,
    sendingRef,
    editGenerationRef,
    inputRef,
  ]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter" && !e.shiftKey && !isImeComposing(e)) {
        e.preventDefault();
        handleSubmit();
      }
      if (e.key === "Escape" && isAiMode && !isPending) {
        void leaveAiMode();
      }
    },
    [handleSubmit, isAiMode, isPending, leaveAiMode],
  );

  return (
    <ComposerDock>
      <ChatAiInputBanners
        isParsing={isParsing}
        hasDraft={hasDraft}
        draftView={draftView}
        parseError={error}
        sendError={sendError}
        onConfirm={handleConfirm}
        onDiscard={async () => {
          if (!(await confirm(discardChoice("Descartar esta conta?")))) return;
          declineToNormal();
        }}
        onEdit={handleEdit}
        status={pendingDraft?.status ?? confirmStatus}
        errorMessage={confirmError}
      />

      <ChatAiField
        isAiMode={isAiMode}
        isParsing={isParsing}
        hasDraft={hasDraft}
        disabled={disabled}
        text={text}
        inputRef={inputRef}
        onKeyDown={handleKeyDown}
        onTextChange={(value) => {
          draftEdited(value.trim());
          editGenerationRef.current += 1;
          setSendError(null);
          setText(value);
        }}
        sending={sending}
        menu={menu}
        onSubmit={handleSubmit}
        onSparkleToggle={() => void handleSparkleToggle()}
      />
      <AiConsentDialog {...dialogProps} />
      {confirmation}
    </ComposerDock>
  );
}
