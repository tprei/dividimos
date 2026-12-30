"use client";

import { motion } from "framer-motion";
import { Clipboard, IdCard, KeyRound, Mail, Shield, Smartphone, type LucideIcon } from "lucide-react";
import { useId, useState } from "react";
import { isApplePrivateRelayEmail } from "@/people/domain/apple-private-relay";
import { PIX_KEY_ERRORS } from "@/settlements/domain/pix-code";
import { PIX_KEY_TYPE_LABELS, type PixKeyType } from "@/settlements/domain/pix-key";
import { isPaste } from "@/settlements/domain/pix-key-input";
import type { PixKeyDraft } from "@/settlements/ui/pix-key/use-pix-key-draft";
import { readClipboardText } from "@/shared/device/clipboard";
import { haptics } from "@/shared/device/haptics";
import { springs } from "@/shared/ui/animations";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import { Input } from "@/shared/ui/input";

const TYPES: { type: PixKeyType; short: string; icon: LucideIcon; placeholder: string }[] = [
  { type: "email", short: "E-mail", icon: Mail, placeholder: "seu@email.com" },
  { type: "phone", short: "Telefone", icon: Smartphone, placeholder: "(11) 99999-9999" },
  { type: "cpf", short: "CPF", icon: IdCard, placeholder: "000.000.000-00" },
  { type: "random", short: "Aleatória", icon: KeyRound, placeholder: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" },
];

export interface PixKeyFormProps {
  draft: PixKeyDraft;
  email: string;
}

export function PixKeyForm({ draft, email }: PixKeyFormProps) {
  const id = useId();
  const [pasteBlocked, setPasteBlocked] = useState(false);
  const { type, input, error, unread } = draft;
  const offersEmail = type === "email" && email !== "" && input !== email && !isApplePrivateRelayEmail(email);
  const problem =
    error ||
    (unread === "invalid" ? PIX_KEY_ERRORS[type] : "") ||
    (unread === "unknown" ? "Não reconhecemos essa chave. Confira o que você copiou." : "") ||
    (pasteBlocked ? "Não deu para ler o que você copiou. Cole direto no campo." : "");

  function pasteText(text: string) {
    setPasteBlocked(false);
    draft.paste(text);
  }

  function change(value: string) {
    setPasteBlocked(false);
    draft.change(value);
  }

  async function paste() {
    const text = await readClipboardText();
    if (text === null) setPasteBlocked(true);
    else if (text.trim() !== "") pasteText(text.trim());
  }

  function edit(value: string) {
    if (isPaste(input, value) && value.trim() !== "") pasteText(value);
    else change(value);
  }

  function pick(next: PixKeyType) {
    haptics.selectionChanged();
    setPasteBlocked(false);
    draft.selectType(next);
  }

  return (
    <div className="space-y-3">
      <div
        role="radiogroup"
        aria-label="Tipo da chave"
        className="grid grid-cols-4 gap-1 rounded-2xl border border-border bg-muted/50 p-1 large-text:grid-cols-2"
      >
        {TYPES.map(({ type: value, short, icon: Icon }) => {
          const selected = value === type;
          return (
            <label
              key={value}
              className={cn(
                "relative flex min-h-13 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl text-xs font-medium transition-colors has-focus-visible:ring-3 has-focus-visible:ring-ring",
                selected ? "text-primary-text" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <input
                type="radio"
                name={`${id}-type`}
                value={value}
                checked={selected}
                aria-label={PIX_KEY_TYPE_LABELS[value]}
                className="absolute inset-0 z-10 size-full cursor-pointer opacity-0"
                onChange={() => pick(value)}
                onClick={selected ? () => pick(value) : undefined}
              />
              {selected && (
                <motion.span
                  layoutId={`${id}-selected`}
                  transition={springs.snappy}
                  className="absolute inset-0 rounded-xl bg-card ring-1 ring-primary/30"
                />
              )}
              <Icon aria-hidden="true" className="relative size-4" strokeWidth={selected ? 2.25 : 1.75} />
              <span className="relative">{short}</span>
            </label>
          );
        })}
      </div>

      <div>
        <Input
          aria-label="Chave"
          type={type === "email" ? "email" : "text"}
          inputMode={type === "phone" || type === "cpf" ? "numeric" : undefined}
          placeholder={TYPES.find((option) => option.type === type)?.placeholder}
          value={input}
          aria-invalid={problem !== ""}
          aria-describedby={problem !== "" ? `${id}-problem` : undefined}
          onChange={(event) => edit(event.target.value)}
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
        />
        {problem !== "" && (
          <p id={`${id}-problem`} role="alert" className="mt-2 text-sm text-destructive-text">
            {problem}
          </p>
        )}
        {unread === "cpf-or-phone" && (
          <div role="group" aria-labelledby={`${id}-question`} className="mt-2 flex flex-wrap items-center gap-2">
            <p id={`${id}-question`} role="status" className="w-full text-sm font-medium">
              É CPF ou telefone?
            </p>
            <Button type="button" variant="secondary" onClick={() => draft.selectType("cpf")}>
              CPF
            </Button>
            <Button type="button" variant="secondary" onClick={() => draft.selectType("phone")}>
              Telefone
            </Button>
          </div>
        )}
        <div className="mt-2 flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => void paste()} className="px-2.5">
            <Clipboard aria-hidden="true" />
            Colar
          </Button>
          {offersEmail && (
            <Button type="button" variant="outline" onClick={() => pasteText(email)} className="px-2.5">
              <Mail aria-hidden="true" className="large-text:max-[360px]:hidden" />
              Usar meu e-mail
            </Button>
          )}
        </div>
      </div>

      <p className="flex gap-2 rounded-xl bg-muted/50 p-3 text-xs leading-4.5 text-muted-foreground">
        <Shield aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary-text" />
        <span>
          Sua chave Pix é criptografada no seu aparelho antes de ir para o servidor. As pessoas dos seus grupos
          conseguem abri-la para gerar o código de pagamento.
        </span>
      </p>
    </div>
  );
}
