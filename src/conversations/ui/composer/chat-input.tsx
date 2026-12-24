"use client";

import { useCallback, useRef, useState } from "react";
import { ComposerMenu, type ComposerMenuItem } from "@/conversations/ui/composer/composer-menu";
import {
  ComposerDock,
  ComposerField,
  ComposerSendButton,
  isImeComposing,
} from "@/conversations/ui/composer/composer";
import { haptics } from "@/shared/device/haptics";
import { useDraftMessageId } from "@/conversations/ui/composer/use-draft-message-id";
import { cn } from "@/shared/ui/cn";
import styles from "./chat-input.module.css";

const COMPOSER_MEASURED_HEIGHT = "--composer-measured-height";

interface ChatInputProps {
  groupId: string;
  onSend: (content: string, clientId: string) => Promise<void>;
  onError?: (error: unknown) => void;
  disabled?: boolean;
  /** What the plus offers. Without any there is no plus. */
  menu?: readonly ComposerMenuItem[];
}

export function ChatInput({ groupId, onSend, onError, disabled, menu = [] }: ChatInputProps) {
  const [value, setValue] = useState("");
  const [sending, setSending] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const { messageIdFor, draftEdited, draftSent } = useDraftMessageId(groupId);
  // Synchronous so a double submit cannot start two sends before React
  // re-renders with the pending state.
  const sendingRef = useRef(false);

  const canSend = value.trim().length > 0 && !sending && !disabled;

  const resetHeight = useCallback(() => {
    const el = textareaRef.current;
    if (el) {
      el.toggleAttribute("data-autosizing", true);
      el.style.setProperty(COMPOSER_MEASURED_HEIGHT, `${Math.min(el.scrollHeight, 120)}px`);
      el.toggleAttribute("data-autosizing", false);
    }
  }, []);

  const handleSend = useCallback(async () => {
    // The field, not state, is the truth: an IME can still hold the last
    // characters in marked text that has not reached onChange yet.
    const trimmed = (textareaRef.current?.value ?? value).trim();
    if (!trimmed || sendingRef.current || disabled) return;

    const clientId = messageIdFor(trimmed);
    sendingRef.current = true;
    setSending(true);
    haptics.tap();
    try {
      await onSend(trimmed, clientId);
      draftSent();
      setValue("");
      if (textareaRef.current) {
        textareaRef.current.value = "";
        textareaRef.current.style.removeProperty(COMPOSER_MEASURED_HEIGHT);
      }
    } catch (error) {
      onError?.(error);
    } finally {
      sendingRef.current = false;
      setSending(false);
      textareaRef.current?.focus();
    }
  }, [value, disabled, onSend, onError, messageIdFor, draftSent]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === "Enter" && !e.shiftKey && !isImeComposing(e)) {
        e.preventDefault();
        handleSend();
      }
    },
    [handleSend],
  );

  return (
    <ComposerDock>
      <ComposerField align="end">
        {menu.length > 0 && <ComposerMenu items={menu} />}
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => {
            draftEdited(e.target.value.trim());
            setValue(e.target.value);
            resetHeight();
          }}
          onKeyDown={handleKeyDown}
          placeholder="Mensagem"
          disabled={disabled || sending}
          rows={1}
          aria-label="Mensagem"
          className={cn(
            styles.autosize,
            "max-h-[120px] min-h-11 min-w-0 flex-1 resize-none bg-transparent py-2.5 text-base leading-6 outline-none placeholder:text-muted-foreground disabled:opacity-50 fine-only:text-sm",
            menu.length > 0 ? "px-1" : "px-3",
          )}
        />
        <ComposerSendButton
          onClick={handleSend}
          disabled={!canSend}
          pending={sending}
          aria-label="Enviar mensagem"
        />
      </ComposerField>
    </ComposerDock>
  );
}
