"use client";

import { useMemo } from "react";
import toast from "react-hot-toast";
import { OnboardForm } from "./onboard-form";
import type { OnboardingInput, OnboardingSubmit } from "@/account/domain/onboarding";
import type { Me } from "@/people/domain/person";
import { validatePixKey } from "@/settlements/domain/pix-code";
import { correctOnboarding } from "@/account/application/correct-onboarding";
import { completeOnboarding } from "@/account/application/finish-onboarding";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";

const SAVE_FAILED = "Não foi possível salvar sua conta. Tente novamente.";
const INVALID_PIX_KEY = "Chave Pix inválida para o tipo selecionado";
const KEYS_LOCKED = "Desbloqueie sua conta neste aparelho para salvar a chave Pix, ou pule esta etapa.";

function saveErrorCopy(error: unknown): string {
  if (!(error instanceof RequestError)) return SAVE_FAILED;
  switch (error.code) {
    case "handle_taken":
      return "Handle já em uso. Escolha outro.";
    case "invalid_handle":
      return "Handle inválido. Use 3 a 30 caracteres: letras, números e sublinhados.";
    case "invalid_name":
      return "Nome inválido.";
    case "unauthenticated":
    case "session_revoked":
      return "Sessão expirada";
    case "account_locked":
    case "no_account_keys":
      return KEYS_LOCKED;
    default:
      return SAVE_FAILED;
  }
}

export function vaultOnboardingSubmit(expectedUserId: string): OnboardingSubmit {
  const failed: OnboardingInput[] = [];
  return async (input) => {
    if (input.pix && !validatePixKey(input.pix.key, input.pix.type)) {
      return { error: INVALID_PIX_KEY };
    }
    try {
      const { kind } = await completeOnboarding({ expectedUserId, ...input });
      if (kind === "already_completed") {
        const { keptAnotherPix } = await correctOnboarding(input, failed);
        if (keptAnotherPix) toast.error(requestErrorMessage(new RequestError("pix_changed")));
      }
      return undefined;
    } catch (error) {
      failed.push(input);
      return { error: saveErrorCopy(error) };
    }
  };
}

export function OnboardVaultForm({ me, next }: { me: Me; next: string }) {
  const submit = useMemo(() => vaultOnboardingSubmit(me.id), [me.id]);
  return <OnboardForm me={me} submit={submit} next={next} />;
}
