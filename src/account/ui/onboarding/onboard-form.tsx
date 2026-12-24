"use client";

import { ArrowRight, Clipboard, IdCard, KeyRound, LogOut, Mail, Shield, Smartphone, type LucideIcon } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Logo } from "@/shared/ui/logo";
import { Button } from "@/shared/ui/button";
import { readClipboardText } from "@/shared/device/clipboard";
import { isApplePrivateRelayEmail } from "@/account/domain/apple-private-relay";
import { AccountLocalWipeError, deleteAccount } from "@/account/application/delete-account";
import { attachAuthListener } from "@/account/application/sign-in-listener";
import { getAuthGeneration } from "@/shared/backend/session";
import { useAppStore } from "@/store/app-store";
import { Input } from "@/shared/ui/input";
import type { PixKeyType } from "@/settlements/domain/pix-key";
import type { Me } from "@/people/domain/person";
import type { OnboardingSubmit } from "@/account/domain/onboarding";
import { haptics } from "@/shared/device/haptics";
import { usePendingSignInName } from "@/account/ui/onboarding/use-pending-sign-in-name";
import { springs } from "@/shared/ui/animations";
import { findPersonByHandle } from "@/groups/application/find-person";
import { nameToHandle } from "@/people/domain/handle";
import { onboardingNameFallback } from "@/account/infrastructure/pending-sign-in-name";

type OnboardingFormProps = {
  me: Me;
  submit: OnboardingSubmit;
  next: string;
};

type OnboardStep = "profile" | "pix";
type HandleAvailability = "available" | "taken" | "failed";

const HANDLE_REGEX = /^[a-z0-9_]{3,30}$/;

function isValidHandle(value: string): boolean {
  return HANDLE_REGEX.test(value);
}

function formatCPF(digits: string): string {
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
  if (digits.length <= 9)
    return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
}

function formatPhoneInput(digits: string): string {
  if (digits.length <= 2) return digits;
  if (digits.length <= 7) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

function toPixKeyValue(type: PixKeyType, displayValue: string): string {
  if (type === "phone") {
    const digits = displayValue.replace(/\D/g, "");
    return `+55${digits}`;
  }
  if (type === "cpf") {
    return displayValue.replace(/\D/g, "");
  }
  return displayValue;
}

const PIX_KEY_OPTIONS: { type: PixKeyType; label: string; short?: string; icon: LucideIcon }[] = [
  { type: "email", label: "E-mail", icon: Mail },
  { type: "phone", label: "Telefone", icon: Smartphone },
  { type: "cpf", label: "CPF", icon: IdCard },
  { type: "random", label: "Chave aleatória", short: "Aleatória", icon: KeyRound },
];

function OnboardPageContent({ me, submit, next }: OnboardingFormProps) {
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);
  const [leaveFailed, setLeaveFailed] = useState(false);
  const authUrl = `/auth?next=${encodeURIComponent(next)}`;
  const leaveToAuth = useCallback(() => router.replace(authUrl), [router, authUrl]);

  useEffect(() => {
    // This route has no AppShell, so it owns the listener that resets the
    // local stores when the session ends (here or in another tab).
    void useAppStore.persist.rehydrate();
    return attachAuthListener(leaveToAuth, () => {
      // The form reads `me` from the server render, not the store, so a
      // failed background bootstrap has nothing to show on this screen.
    });
  }, [leaveToAuth]);

  // An account that has not finished onboarding has no confirmed handle, Pix
  // key or groups, so leaving discards it instead of only signing out. Otherwise an
  // accidental second account (Apple with Hide My Email, say) would keep that
  // Apple or Google identity tied to an empty profile, and linking it to the
  // person's real account would fail with "identity already in use".
  const handleSwitchAccount = async () => {
    if (leaving) return;
    setLeaving(true);
    setLeaveFailed(false);
    // The discard belongs to the profile this screen displays. Once its own
    // sign-out runs, the deletion confirms the epoch it left behind instead,
    // so an account that took over mid-flight keeps its navigation.
    let settledAuth = getAuthGeneration();
    let left = false;
    try {
      const result = await deleteAccount(me.id, (auth) => {
        settledAuth = auth;
      });
      if (result.ok) {
        if (getAuthGeneration() === settledAuth) {
          left = true;
          leaveToAuth();
        }
        return;
      }
      if (getAuthGeneration() === settledAuth) setLeaveFailed(true);
      else console.error("[onboard] unfinished account discard failed after the session changed:", result);
    } catch (error) {
      if (error instanceof AccountLocalWipeError) {
        if (getAuthGeneration() === settledAuth) {
          left = true;
          leaveToAuth();
        } else console.error("[onboard] unfinished account discard left local data behind:", error.causes);
        return;
      }
      if (getAuthGeneration() === settledAuth) setLeaveFailed(true);
      else console.error("[onboard] unfinished account discard failed after the session changed:", error);
    } finally {
      if (!left) setLeaving(false);
    }
  };

  const [step, setStep] = useState<OnboardStep>("profile");
  const pendingName = usePendingSignInName(me.id);
  const [editedName, setEditedName] = useState<string | null>(null);
  const name = editedName ?? pendingName ?? onboardingNameFallback(me);
  const [handle, setHandle] = useState(me.handle);
  const [handleTouched, setHandleTouched] = useState(false);
  const [handleError, setHandleError] = useState("");
  const userEmail = me.email;
  const pixEmail = isApplePrivateRelayEmail(userEmail) ? "" : userEmail;
  const [pixKeyType, setPixKeyType] = useState<PixKeyType>("email");
  const [customPixInput, setCustomPixInput] = useState("");
  const [pixError, setPixError] = useState("");
  const [isSubmitting, startSubmit] = useTransition();
  const [isSkipping, startSkip] = useTransition();
  const isBusy = isSubmitting || isSkipping;
  const timerRef = useRef<number | NodeJS.Timeout | undefined>(undefined);
  const [handleCheck, setHandleCheck] = useState<{ handle: string; status: HandleAvailability } | null>(null);
  const availability = handle === me.handle ? "available" : handleCheck?.handle === handle ? handleCheck.status : "checking";

  useEffect(() => {
    if (step !== "profile" || !isValidHandle(handle) || handle === me.handle) return;
    const controller = new AbortController();
    timerRef.current = setTimeout(async () => {
      try {
        const profile = await findPersonByHandle(handle, controller.signal);
        if (!controller.signal.aborted) {
          setHandleCheck({ handle, status: profile && profile.id !== me.id ? "taken" : "available" });
        }
      } catch {
        if (!controller.signal.aborted) setHandleCheck({ handle, status: "failed" });
      }
    }, 500);
    return () => {
      clearTimeout(timerRef.current);
      controller.abort();
    };
  }, [handle, me.handle, me.id, step]);

  const handleNameChange = (value: string) => {
    setEditedName(value);
    if (!handleTouched) {
      setHandle(nameToHandle(value));
      setHandleCheck(null);
    }
  };

  const handleHandleChange = (value: string) => {
    const cleaned = value.toLowerCase().replace(/[^a-z0-9_]/g, "");
    setHandle(cleaned);
    setHandleTouched(true);
    setHandleError("");
    setHandleCheck(null);
  };

  const selectPixKeyType = (type: PixKeyType) => {
    haptics.selectionChanged();
    setPixKeyType(type);
    setCustomPixInput("");
    setPixError("");
  };

  const handleCPFInput = (value: string) => {
    const digits = value.replace(/\D/g, "").slice(0, 11);
    setCustomPixInput(formatCPF(digits));
    setPixError("");
  };

  const handlePhonePixInput = (value: string) => {
    const digits = value.replace(/\D/g, "").slice(0, 11);
    setCustomPixInput(formatPhoneInput(digits));
    setPixError("");
  };

  const handleRandomInput = (value: string) => {
    const cleaned = value.replace(/[^0-9a-fA-F-]/g, "").slice(0, 36).toLowerCase();
    setCustomPixInput(cleaned);
    setPixError("");
  };

  const handleEmailInput = (value: string) => {
    setCustomPixInput(value);
    setPixError("");
  };

  const getInputHandler = () => {
    switch (pixKeyType) {
      case "phone": return handlePhonePixInput;
      case "cpf": return handleCPFInput;
      case "random": return handleRandomInput;
      default: return handleEmailInput;
    }
  };

  const getInputPlaceholder = () => {
    switch (pixKeyType) {
      case "phone": return "(11) 99999-9999";
      case "cpf": return "000.000.000-00";
      case "random": return "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx";
      default: return pixEmail || "seu@email.com";
    }
  };

  const handleContinue = () => {
    if (!name.trim()) return;
    if (!isValidHandle(handle)) {
      setHandleError(
        "Handle deve ter entre 3 e 30 caracteres, apenas letras minúsculas, números e sublinhados.",
      );
      return;
    }
    if (availability === "checking" || availability === "taken") return;
    haptics.selectionChanged();
    setStep("pix");
  };

  const handlePaste = async () => {
    const text = await readClipboardText();
    if (text) getInputHandler()(text.trim());
  };

  const handleSubmit = () => {
    const pixKeyValue = toPixKeyValue(pixKeyType, customPixInput);

    startSubmit(async () => {
      const result = await submit({
        handle,
        name: name.trim(),
        pix: { v: 1, type: pixKeyType, key: pixKeyValue },
      });
      if (result === undefined) {
        router.replace(next);
      } else if (result.error.includes("Handle")) {
        setStep("profile");
        setHandleError(result.error);
      } else {
        setPixError(result.error);
      }
    });
  };

  const handleSkip = () => {
    startSkip(async () => {
      const result = await submit({ handle, name: name.trim(), pix: null });
      if (result === undefined) {
        router.replace(next);
      } else if (result.error.includes("Handle") || result.error.includes("Nome")) {
        setStep("profile");
        setHandleError(result.error);
      } else {
        setPixError(result.error);
      }
    });
  };

  const showEmailSuggestion =
    Boolean(pixEmail) && pixKeyType === "email" && customPixInput !== pixEmail;

  const steps: OnboardStep[] = ["profile", "pix"];
  const currentIndex = steps.indexOf(step);

  return (
    <div className="flex h-dvh flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col px-6 py-12">
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
        >
          <Logo size="md" animated />
        </motion.div>

        <div className="mt-12 flex-1">
          <AnimatePresence mode="wait">
            {step === "profile" && (
              <motion.div
                key="profile"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                transition={{ duration: 0.3 }}
              >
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
                      onChange={(e) => handleNameChange(e.target.value)}
                      autoFocus
                      onKeyDown={(e) => e.key === "Enter" && handleContinue()}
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
                        onChange={(e) => handleHandleChange(e.target.value)}
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        onKeyDown={(e) => e.key === "Enter" && handleContinue()}
                      />
                    </div>
                    {handleError && (
                      <p role="alert" className="mt-2 text-sm text-destructive-text">{handleError}</p>
                    )}
                    {handle && !handleError && !(isValidHandle(handle) && availability === "available") && (
                      <p role="status" className={`mt-2 text-sm ${availability === "taken" ? "text-destructive-text" : "text-muted-foreground"}`}>
                        {!isValidHandle(handle) ? "3–30 caracteres: letras, números e sublinhados."
                          : availability === "taken" ? "Já está em uso"
                          : availability === "failed" ? "Não conseguimos verificar agora."
                          : "Verificando…"}
                      </p>
                    )}
                    {handle && !handleError && isValidHandle(handle) && availability === "available" && (
                      <p className="mt-2 text-xs text-muted-foreground">
                        {`A galera vai te adicionar como @${handle}`}
                      </p>
                    )}
                  </div>
                </div>

                <Button
                  className="mt-6 w-full gap-2"
                  size="lg"
                  onClick={handleContinue}
                  disabled={!name.trim() || !handle || (isValidHandle(handle) && (availability === "checking" || availability === "taken"))}
                >
                  Continuar
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </motion.div>
            )}

            {step === "pix" && (
              <motion.div
                key="pix"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                transition={{ duration: 0.3 }}
              >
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
                      onClick={() => handleEmailInput(pixEmail)}
                      className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-primary/20 bg-primary/10 px-4 text-sm font-medium text-primary-text transition-colors hover:bg-primary/20"
                    >
                      <Mail className="size-4" />
                      Usar meu e-mail
                    </button>
                  </div>
                )}

                <div className="mt-6 grid grid-cols-4 gap-1 rounded-2xl border border-border/70 bg-card/60 p-1 backdrop-blur-sm">
                  {PIX_KEY_OPTIONS.map((opt) => {
                    const selected = pixKeyType === opt.type;
                    return (
                      <button
                        key={opt.type}
                        type="button"
                        onClick={() => selectPixKeyType(opt.type)}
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
                      type={pixKeyType === "email" ? "email" : "text"}
                      placeholder={getInputPlaceholder()}
                      value={customPixInput}
                      onChange={(e) => getInputHandler()(e.target.value)}
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      inputMode={
                        pixKeyType === "phone" || pixKeyType === "cpf"
                          ? "numeric"
                          : "text"
                      }
                    />
                    <Button
                      variant="outline"
                      size="default"
                      onClick={handlePaste}
                      className="shrink-0 gap-1.5 text-xs"
                    >
                      <Clipboard className="h-3.5 w-3.5" />
                      Colar
                    </Button>
                  </div>
                  {pixError && (
                    <p role="alert" className="mt-2 text-sm text-destructive-text">{pixError}</p>
                  )}
                </div>

                <div className="mt-6 space-y-2">
                  <div className="flex items-start gap-2 rounded-xl bg-muted/50 p-3">
                    <Shield className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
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
                    onClick={() => setStep("profile")}
                    className="flex-1"
                  >
                    Voltar
                  </Button>
                  <Button
                    className="flex-1 gap-2"
                    size="lg"
                    onClick={handleSubmit}
                    disabled={!customPixInput || isBusy}
                    pending={isSubmitting}
                    pendingLabel="Salvando…"
                  >
                    Começar a usar
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                </div>
                <Button
                  variant="ghost"
                  onClick={handleSkip}
                  disabled={isBusy}
                  pending={isSkipping}
                  pendingLabel="Pulando…"
                  className="mt-4 w-full rounded-lg text-sm text-muted-foreground hover:text-foreground"
                >
                  Pular por agora
                </Button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="mt-8 flex justify-center gap-2">
          {steps.map((s, i) => (
            <motion.div
              key={s}
              animate={{
                width: i === currentIndex ? 24 : 8,
                backgroundColor:
                  i === currentIndex
                    ? "var(--onboard-step-fill)"
                    : "var(--onboard-step-track-fill)",
              }}
              transition={{ type: "spring", stiffness: 300, damping: 25 }}
              className="h-2 rounded-full"
            />
          ))}
        </div>

        <div className="mt-6 flex flex-col gap-3 rounded-2xl border bg-card p-4 text-center shadow-sm">
          {userEmail && (
            <p className="text-sm text-muted-foreground">
              Entrou como
              <span className="block truncate font-medium text-foreground">{userEmail}</span>
            </p>
          )}
          <Button
            variant="outline"
            size="lg"
            onClick={handleSwitchAccount}
            disabled={isBusy}
            pending={leaving}
            pendingLabel="Saindo…"
            className="w-full gap-2"
          >
            <LogOut className="h-4 w-4" />
            Usar outra conta
          </Button>
          <p className="text-xs text-muted-foreground">
            Esta conta ainda não foi concluída. Se você sair agora, ela é descartada.
          </p>
          {leaveFailed && (
            <p role="alert" className="text-sm text-destructive-text">
              Não deu pra sair agora. Tenta de novo.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

export function OnboardForm({ me, submit, next }: OnboardingFormProps) {
  return <OnboardPageContent me={me} submit={submit} next={next} />;
}
