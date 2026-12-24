"use client";

import { ArrowRight, Clipboard, IdCard, KeyRound, Mail, Shield, Smartphone, type LucideIcon } from "lucide-react";
import { motion } from "framer-motion";
import type { OnboardPix } from "@/account/ui/onboarding/use-onboard-pix";
import type { PixKeyType } from "@/settlements/domain/pix-key";
import { readClipboardText } from "@/shared/device/clipboard";
import { springs } from "@/shared/ui/animations";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

const PIX_KEY_OPTIONS: { type: PixKeyType; label: string; short?: string; icon: LucideIcon }[] = [
  { type: "email", label: "E-mail", icon: Mail },
  { type: "phone", label: "Telefone", icon: Smartphone },
  { type: "cpf", label: "CPF", icon: IdCard },
  { type: "random", label: "Chave aleatória", short: "Aleatória", icon: KeyRound },
];

type OnboardPixStepProps = {
  pix: OnboardPix;
  /** Empty when the account's email is an Apple relay address, which nobody can pay to. */
  pixEmail: string;
  isSubmitting: boolean;
  isSkipping: boolean;
  onBack: () => void;
  onSubmit: () => void;
  onSkip: () => void;
};

export function OnboardPixStep({ pix, pixEmail, isSubmitting, isSkipping, onBack, onSubmit, onSkip }: OnboardPixStepProps) {
  const isBusy = isSubmitting || isSkipping;
  const showEmailSuggestion = Boolean(pixEmail) && pix.type === "email" && pix.input !== pixEmail;
  const placeholders: Record<PixKeyType, string> = {
    phone: "(11) 99999-9999",
    cpf: "000.000.000-00",
    random: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
    email: pixEmail || "seu@email.com",
  };

  async function paste() {
    const text = await readClipboardText();
    if (text) pix.change(text.trim());
  }

  return (
    <>
      <h1 className="text-2xl font-bold">Chave Pix</h1>
      <p className="mt-2 text-muted-foreground">
        Coloque sua chave Pix pra receber dos amigos.
      </p>
      <p className="mt-2 text-sm text-muted-foreground">
        Pode cadastrar agora ou depois, no seu perfil.
      </p>

      {showEmailSuggestion && (
        <div className="mt-4">
          <button
            type="button"
            onClick={() => pix.change(pixEmail)}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-primary/20 bg-primary/10 px-4 text-sm font-medium text-primary-text transition-colors hover:bg-primary/20"
          >
            <Mail className="size-4" />
            Usar meu e-mail
          </button>
        </div>
      )}

      <div className="mt-6 grid grid-cols-4 gap-1 rounded-2xl border border-border/70 bg-card/60 p-1 backdrop-blur-sm">
        {PIX_KEY_OPTIONS.map((opt) => {
          const selected = pix.type === opt.type;
          return (
            <button
              key={opt.type}
              type="button"
              onClick={() => pix.selectType(opt.type)}
              aria-pressed={selected}
              aria-label={opt.short ? opt.label : undefined}
              className={`relative flex min-h-13 flex-col items-center justify-center gap-1 rounded-xl text-xs font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 ${
                selected ? "text-primary-text" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {selected && (
                <motion.span
                  layoutId="pix-key-type-indicator"
                  transition={springs.snappy}
                  className="absolute inset-0 rounded-xl bg-card shadow-sm ring-1 ring-primary/30"
                />
              )}
              <opt.icon aria-hidden="true" className="relative size-4" strokeWidth={selected ? 2.25 : 1.75} />
              <span className="relative">{opt.short ?? opt.label}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-4">
        <div className="flex gap-2">
          <Input
            aria-label="Chave Pix"
            type={pix.type === "email" ? "email" : "text"}
            placeholder={placeholders[pix.type]}
            value={pix.input}
            onChange={(e) => pix.change(e.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            inputMode={
              pix.type === "phone" || pix.type === "cpf"
                ? "numeric"
                : "text"
            }
          />
          <Button
            variant="outline"
            size="default"
            onClick={paste}
            className="shrink-0 gap-1.5 text-xs"
          >
            <Clipboard className="h-3.5 w-3.5" />
            Colar
          </Button>
        </div>
        {pix.error && (
          <p role="alert" className="mt-2 text-sm text-destructive-text">{pix.error}</p>
        )}
      </div>

      <div className="mt-6 space-y-2">
        <div className="flex items-start gap-2 rounded-xl bg-muted/50 p-3">
          <Shield className="mt-0.5 h-4 w-4 shrink-0 text-primary-text" />
          <p className="text-xs text-muted-foreground">
            Sua chave Pix é criptografada no seu aparelho antes de ir para o servidor. As
            pessoas dos seus grupos conseguem abri-la para gerar o código de pagamento.
          </p>
        </div>
        <p className="text-center text-onboard-note text-muted-foreground">
          Em conformidade com a LGPD (Lei 13.709/2018). Você pode
          excluir seus dados a qualquer momento.
        </p>
      </div>

      <div className="mt-6 flex gap-3">
        <Button
          variant="outline"
          size="lg"
          onClick={onBack}
          className="flex-1"
        >
          Voltar
        </Button>
        <Button
          className="flex-1 gap-2"
          size="lg"
          onClick={onSubmit}
          disabled={!pix.input || isBusy}
          pending={isSubmitting}
          pendingLabel="Salvando…"
        >
          Começar a usar
          <ArrowRight className="h-4 w-4" />
        </Button>
      </div>
      <Button
        variant="ghost"
        onClick={onSkip}
        disabled={isBusy}
        pending={isSkipping}
        pendingLabel="Pulando…"
        className="mt-4 w-full rounded-lg text-sm text-muted-foreground hover:text-foreground"
      >
        Pular por agora
      </Button>
    </>
  );
}
