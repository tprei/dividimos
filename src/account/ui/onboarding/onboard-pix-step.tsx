"use client";

import { ArrowRight } from "lucide-react";
import { PixKeyForm } from "@/settlements/ui/pix-key/pix-key-form";
import type { PixKeyDraft } from "@/settlements/ui/pix-key/use-pix-key-draft";
import { Button } from "@/shared/ui/button";

type OnboardPixStepProps = {
  pix: PixKeyDraft;
  email: string;
  isSubmitting: boolean;
  isSkipping: boolean;
  onBack: () => void;
  onSubmit: () => void;
  onSkip: () => void;
};

export function OnboardPixStep({ pix, email, isSubmitting, isSkipping, onBack, onSubmit, onSkip }: OnboardPixStepProps) {
  const isBusy = isSubmitting || isSkipping;

  return (
    <>
      <h1 className="text-2xl font-bold">Chave Pix</h1>
      <p className="mt-2 text-muted-foreground">
        Coloque sua chave Pix pra receber dos amigos.
      </p>
      <p className="mt-2 text-sm text-muted-foreground">
        Pode cadastrar agora ou depois, no seu perfil.
      </p>

      <div className="mt-6">
        <PixKeyForm draft={pix} email={email} />
      </div>
      <p className="mt-2 text-center text-onboard-note text-muted-foreground">
        Em conformidade com a LGPD (Lei 13.709/2018). Você pode
        excluir seus dados a qualquer momento.
      </p>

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
