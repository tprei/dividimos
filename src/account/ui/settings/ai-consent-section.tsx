"use client";

import { Sparkles } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { SectionCard } from "@/shared/ui/section-card";
import { SectionHeading } from "@/shared/ui/section-heading";

export interface AiConsentSectionProps {
  granted: boolean;
  onRevoke: (anchor: HTMLButtonElement) => void;
}

export function AiConsentSection({ granted, onRevoke }: AiConsentSectionProps): React.JSX.Element {
  return (
    <section aria-labelledby="ai-consent-heading">
      <SectionHeading id="ai-consent-heading" title="Inteligência artificial" />
      <SectionCard className="space-y-3 px-4 py-3">
        <div className="flex gap-3">
          <Sparkles aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
          <div className="min-w-0 space-y-0.5">
            <p className="text-base leading-5 font-semibold">
              {granted ? "Uso de IA permitido" : "Uso de IA não permitido"}
            </p>
            <p className="text-sm leading-5 text-muted-foreground">
              {granted
                ? "Notas, voz e texto podem ser enviados para os serviços informados na sua permissão."
                : "Você pode preencher as contas à mão. A permissão só é pedida quando você escolher um recurso de IA."}
            </p>
          </div>
        </div>
        {granted && (
          <Button variant="outline" className="w-full" onClick={(event) => onRevoke(event.currentTarget)}>
            Revogar permissão
          </Button>
        )}
      </SectionCard>
    </section>
  );
}
