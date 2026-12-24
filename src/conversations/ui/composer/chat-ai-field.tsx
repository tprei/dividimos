import { Sparkles } from "lucide-react";
import type { KeyboardEvent, ReactNode, RefObject } from "react";
import { IconButton } from "@/shared/ui/icon-button";
import { ComposerField, ComposerSendButton } from "@/conversations/ui/composer/composer";
import { cn } from "@/shared/ui/cn";

interface ChatAiFieldProps {
  isAiMode: boolean;
  isParsing: boolean;
  hasDraft: boolean;
  disabled: boolean;
  text: string;
  inputRef: RefObject<HTMLInputElement | null>;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  onTextChange: (value: string) => void;
  sending: boolean;
  actions: ReactNode | undefined;
  onSubmit: () => void;
  onSparkleToggle: () => void;
}

export function ChatAiField({
  isAiMode,
  isParsing,
  hasDraft,
  disabled,
  text,
  inputRef,
  onKeyDown,
  onTextChange,
  sending,
  actions,
  onSubmit,
  onSparkleToggle,
}: ChatAiFieldProps) {
  return (
    <ComposerField active={isAiMode}>
      <IconButton
        onClick={onSparkleToggle}
        disabled={disabled}
        data-testid="sparkle-toggle"
        title={isAiMode ? "Modo IA ativo — pressione Esc para sair" : "Ativar IA para registrar conta"}
        className={cn(
          "rounded-full text-primary-text hover:text-primary-text",
          (isAiMode || hasDraft || isParsing) &&
            "bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground dark:hover:bg-primary/90",
        )}
        aria-label={isAiMode ? "Desativar IA" : "Ativar IA para contas"}
        aria-pressed={isAiMode}
      >
        <Sparkles />
      </IconButton>

      <input
        ref={inputRef}
        type="text"
        value={text}
        onChange={(e) => onTextChange(e.target.value)}
        onKeyDown={onKeyDown}
        disabled={disabled || isParsing || hasDraft}
        placeholder={
          isAiMode
            ? 'Ex.: "pizza 80 com João"'
            : "Mensagem…"
        }
        className="h-11 min-w-0 flex-1 bg-transparent px-1 text-base outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50 fine-only:text-sm"
        aria-label={isAiMode ? "Descrever conta com IA" : "Mensagem"}
        data-testid="chat-input"
      />

      {actions && !isAiMode && !hasDraft && !isParsing && text.length === 0 && (
        <div className="flex shrink-0 items-center">{actions}</div>
      )}

      <ComposerSendButton
        onClick={onSubmit}
        disabled={disabled || hasDraft || !text.trim()}
        pending={sending || isParsing}
        data-testid="send-button"
        aria-label={isAiMode ? "Registrar conta com IA" : "Enviar"}
      />
    </ComposerField>
  );
}
