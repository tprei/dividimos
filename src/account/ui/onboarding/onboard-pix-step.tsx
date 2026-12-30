"use client";

import { ArrowLeft } from "lucide-react";
import { PixKeyForm } from "@/settlements/ui/pix-key/pix-key-form";
import type { PixKeyDraft } from "@/settlements/ui/pix-key/use-pix-key-draft";
import { Button } from "@/shared/ui/button";
import { IconButton } from "@/shared/ui/icon-button";

type OnboardPixStepProps = {
  pix: PixKeyDraft;
  email: string;
  isSubmitting: boolean;
  isSkipping: boolean;
  onBack: () => void;
  onSubmit: () => void;
  onSkip: () => void;
};

export function OnboardPixStep({
  pix,
  email,
  isSubmitting,
  isSkipping,
  onBack,
  onSubmit,
  onSkip,
}: OnboardPixStepProps) {
  const isBusy = isSubmitting || isSkipping;

  return (
    <>
      <div className="flex items-center gap-1">
        <IconButton aria-label="Voltar" className="-ml-3" disabled={isBusy} onClick={onBack}>
          <ArrowLeft className="size-5" />
        </IconButton>
        <h1 className="text-2xl font-bold">Sua chave Pix</h1>
      </div>
      <p className="mt-1 text-muted-foreground">É por ela que a galera te paga.</p>

      <div className="mt-6">
        <PixKeyForm draft={pix} email={email} />
      </div>

      <Button
        className="mt-6 w-full"
        size="lg"
        onClick={onSubmit}
        disabled={!pix.input || pix.unread !== null || isBusy}
        pending={isSubmitting}
        pendingLabel="Salvando…"
      >
        Começar a usar
      </Button>
      <Button
        variant="ghost"
        size="lg"
        onClick={onSkip}
        disabled={isBusy}
        pending={isSkipping}
        pendingLabel="Pulando…"
        className="mt-2 w-full"
      >
        Pular por agora
      </Button>
    </>
  );
}
