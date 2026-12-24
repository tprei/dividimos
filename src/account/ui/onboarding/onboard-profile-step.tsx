"use client";

import { ArrowRight } from "lucide-react";
import type { OnboardProfile } from "@/account/ui/onboarding/use-onboard-profile";
import type { HandleAvailability } from "@/account/ui/profile/use-handle-availability";
import { isValidHandle } from "@/people/domain/handle";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

type HandleStatusProps = { handle: string; error: string; availability: HandleAvailability };

function HandleStatus({ handle, error, availability }: HandleStatusProps) {
  if (error) return <p role="alert" className="mt-2 text-sm text-destructive-text">{error}</p>;
  if (!handle) return null;
  if (isValidHandle(handle) && availability === "available") {
    return (
      <p className="mt-2 text-xs text-muted-foreground">
        {`A galera vai te adicionar como @${handle}`}
      </p>
    );
  }
  return (
    <p role="status" className={`mt-2 text-sm ${availability === "taken" ? "text-destructive-text" : "text-muted-foreground"}`}>
      {!isValidHandle(handle) ? "3–30 caracteres: letras, números e sublinhados."
        : availability === "taken" ? "Já está em uso"
        : availability === "failed" ? "Não conseguimos verificar agora."
        : "Verificando…"}
    </p>
  );
}

export function OnboardProfileStep({ profile, onContinue }: { profile: OnboardProfile; onContinue: () => void }) {
  const { name, handle, handleError, availability } = profile;
  return (
    <>
      <h1 className="text-2xl font-bold">Seu perfil</h1>
      <p className="mt-2 text-muted-foreground">
        Como a galera vai te encontrar.
      </p>

      <div className="mt-8 space-y-4">
        <div>
          <label htmlFor="onboard-name" className="mb-2 block text-sm font-medium">
            Nome
           </label>
          <Input
            id="onboard-name"
            placeholder="Seu nome completo"
            value={name}
            onChange={(e) => profile.changeName(e.target.value)}
            autoFocus
            onKeyDown={(e) => e.key === "Enter" && onContinue()}
          />
        </div>

        <div>
          <label htmlFor="onboard-handle" className="mb-2 block text-sm font-medium">
            Handle
          </label>
          <div className="flex items-center">
            <div aria-hidden="true" className="flex h-11 items-center rounded-l-xl border border-r-0 border-input bg-muted px-3 text-base text-muted-foreground">
              @
            </div>
            <Input
              id="onboard-handle"
              className="rounded-l-none"
              placeholder="seu_handle"
              value={handle}
              onChange={(e) => profile.changeHandle(e.target.value)}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              onKeyDown={(e) => e.key === "Enter" && onContinue()}
            />
          </div>
          <HandleStatus handle={handle} error={handleError} availability={availability} />
        </div>
      </div>

      <Button
        className="mt-6 w-full gap-2"
        size="lg"
        onClick={onContinue}
        disabled={!name.trim() || !handle || (isValidHandle(handle) && !profile.canUseHandle)}
      >
        Continuar
        <ArrowRight className="h-4 w-4" />
      </Button>
    </>
  );
}
