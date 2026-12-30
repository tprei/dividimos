"use client";

import { Fragment, useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { AlertCircle, Info, KeyRound, Smartphone, Users, type LucideIcon } from "lucide-react";
import { BrandMark } from "@/shared/ui/brand-mark";
import { Logo } from "@/shared/ui/logo";
import { Miniature, preloadMiniature } from "@/shared/ui/miniature";
import { Button } from "@/shared/ui/button";
import { haptics } from "@/shared/device/haptics";
import { fade, popIn } from "@/shared/ui/animations";
import { cn } from "@/shared/ui/cn";
import { ComparisonCode } from "@/keys/ui/approval/comparison-code";

export type PasskeyFailureReason = "no_prf" | "cancelled" | "not_found";

export type UnlockScreenState =
  | { kind: "choose" }
  | { kind: "passkey_pending" }
  | { kind: "passkey_failed"; reason: PasskeyFailureReason }
  | { kind: "waiting_approval"; code: string | null }
  | { kind: "loading"; done: number; total: number; unlocking?: boolean }
  | { kind: "error"; message: string; retry?: boolean };

export interface UnlockAccountsScreenProps {
  hasPasskeyBackup: boolean;
  passkeySupported: boolean;
  hasOtherDevice: boolean;
  state: UnlockScreenState;
  onUsePasskey: () => void;
  onApproveFromOtherDevice: () => void;
  onStartWithoutBackup: () => void;
  onCancelApproval: () => void;
}

type UnlockOption = "passkey" | "device" | "groups";
type Phase = "options" | "waiting" | "loading";

const CLOSED_GROUPS_COPY = {
  choice: "Sem o backup, seus grupos atuais ficam fechados pra você até alguém de cada um abrir o Dividimos.",
  only: "Seus grupos atuais ficam fechados pra você até alguém de cada um abrir o Dividimos.",
};
const LOST_COPY = "Grupos em que só você entrou não voltam, e você precisa cadastrar seu Pix de novo.";

function phaseOf(state: UnlockScreenState): Phase {
  if (state.kind === "waiting_approval") return "waiting";
  if (state.kind === "loading") return "loading";
  return "options";
}

/** The first option is the filled primary; the rest keep their fixed order. */
function rankedOptions(input: { passkey: boolean; passkeyFailedHard: boolean; device: boolean }): UnlockOption[] {
  const available: UnlockOption[] = [];
  if (input.passkey) available.push("passkey");
  if (input.device) available.push("device");
  available.push("groups");
  const leader: UnlockOption =
    input.passkey && !input.passkeyFailedHard ? "passkey" : input.device ? "device" : "groups";
  return [leader, ...available.filter((option) => option !== leader)];
}

type Notice = { tone: "info" | "warning" | "danger"; text: string };

function noticeFor(state: UnlockScreenState): Notice | null {
  if (state.kind === "error") return { tone: "danger", text: state.message };
  if (state.kind !== "passkey_failed") return null;
  switch (state.reason) {
    case "cancelled":
      return { tone: "info", text: "A chave de acesso não foi usada. Dá pra tentar de novo quando quiser." };
    case "no_prf":
      return { tone: "warning", text: "Essa chave de acesso não consegue desbloquear neste navegador." };
    case "not_found":
      return {
        tone: "warning",
        text: "Não achamos uma chave de acesso do Dividimos aqui. Ela pode estar em outro aparelho ou gerenciador de senhas.",
      };
  }
}

const NOTICE_TONES: Record<Notice["tone"], { className: string; icon: LucideIcon }> = {
  info: { className: "border-border bg-muted text-muted-foreground", icon: Info },
  warning: { className: "border-warning/30 bg-warning/10 text-warning-text", icon: AlertCircle },
  danger: { className: "border-destructive/25 bg-destructive/10 text-destructive-text", icon: AlertCircle },
};

/** Moves focus to the heading when a phase swaps in, so screen readers land on the new content. */
function PhaseHeading({ focusOnMount, children }: { focusOnMount: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusOnMount) ref.current?.focus();
  }, [focusOnMount]);
  return (
    <h1 ref={ref} tabIndex={-1} className="mt-5 text-2xl leading-tight font-bold outline-none">
      {children}
    </h1>
  );
}

export function UnlockAccountsScreen({
  hasPasskeyBackup,
  passkeySupported,
  hasOtherDevice,
  state,
  onUsePasskey,
  onApproveFromOtherDevice,
  onStartWithoutBackup,
  onCancelApproval,
}: UnlockAccountsScreenProps): React.JSX.Element {
  const reducedMotion = useReducedMotion();
  const phase = phaseOf(state);
  const [initialPhase] = useState(phase);
  const focusHeading = phase !== initialPhase;
  const entrance = reducedMotion ? fade : popIn;

  useEffect(() => {
    preloadMiniature("cadeado");
    preloadMiniature("chave");
    if (hasOtherDevice) preloadMiniature("celular");
  }, [hasOtherDevice]);

  return (
    <main
      className="flex min-h-0 flex-1 flex-col overflow-y-auto"
      aria-busy={state.kind === "passkey_pending" || state.kind === "loading"}
    >
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col px-6 pt-10 pb-6">
        <Logo size="md" />
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={phase}
            variants={entrance}
            initial="hidden"
            animate="visible"
            exit="exit"
            className="mt-10 flex flex-1 flex-col"
          >
            {phase === "options" && (
              <OptionsPhase
                state={state}
                passkey={hasPasskeyBackup && passkeySupported}
                device={hasOtherDevice}
                focusHeading={focusHeading}
                onUsePasskey={onUsePasskey}
                onApproveFromOtherDevice={onApproveFromOtherDevice}
                onStartWithoutBackup={onStartWithoutBackup}
              />
            )}
            {state.kind === "waiting_approval" && (
              <WaitingPhase code={state.code} focusHeading={focusHeading} onCancel={onCancelApproval} />
            )}
            {state.kind === "loading" && (
              <LoadingPhase
                done={state.done}
                total={state.total}
                unlocking={state.unlocking === true}
                focusHeading={focusHeading}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    </main>
  );
}

const OPTION_COPY: Record<UnlockOption, { label: string; icon: LucideIcon | null }> = {
  passkey: { label: "Usar chave de acesso", icon: KeyRound },
  device: { label: "Aprovar em outro aparelho", icon: Smartphone },
  groups: { label: "Continuar sem backup", icon: null },
};

function OptionsPhase({
  state,
  passkey,
  device,
  focusHeading,
  onUsePasskey,
  onApproveFromOtherDevice,
  onStartWithoutBackup,
}: {
  state: UnlockScreenState;
  passkey: boolean;
  device: boolean;
  focusHeading: boolean;
  onUsePasskey: () => void;
  onApproveFromOtherDevice: () => void;
  onStartWithoutBackup: () => void;
}) {
  const costId = useId();
  const pending = state.kind === "passkey_pending";
  const passkeyFailedHard = state.kind === "passkey_failed" && state.reason !== "cancelled";
  const retry = state.kind === "error" && state.retry;
  const options = retry ? (["groups"] as const) : rankedOptions({ passkey, passkeyFailedHard, device });
  const groupsOnly = !retry && options.length === 1;
  const notice = noticeFor(state);
  const handlers: Record<UnlockOption, () => void> = {
    passkey: onUsePasskey,
    device: onApproveFromOtherDevice,
    groups: onStartWithoutBackup,
  };

  return (
    <>
      <Miniature kind="chave" className="-ml-9 [--size:8rem] compact:-ml-6 compact:[--size:6rem]" />
      <PhaseHeading focusOnMount={focusHeading}>Desbloquear suas contas</PhaseHeading>
      <p className="mt-2 text-base leading-relaxed text-muted-foreground">
        Suas contas são criptografadas. Falta liberar este aparelho.
      </p>

      {groupsOnly && (
        <div className="mt-6 flex items-start gap-3 rounded-2xl border bg-card p-4">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
            <Users aria-hidden="true" className="size-5" />
          </div>
          <div className="min-w-0 space-y-1">
            <p className="text-base font-semibold">Sem backup nem outro aparelho</p>
            <WithoutBackupCost id={costId} closedGroups={CLOSED_GROUPS_COPY.only} />
          </div>
        </div>
      )}

      {notice && <UnlockNotice notice={notice} />}

      <div className="mt-auto space-y-3 pt-8">
        {options.map((option, index) => {
          const primary = index === 0;
          const busy = pending && option === "passkey";
          const { label, icon: Icon } = OPTION_COPY[option];
          const costsGroups = option === "groups" && !retry;
          return (
            <Fragment key={option}>
              {costsGroups && !groupsOnly && (
                <div className={cn(!primary && "mt-3 border-t pt-5")}>
                  <WithoutBackupCost id={costId} closedGroups={CLOSED_GROUPS_COPY.choice} />
                </div>
              )}
              <Button
                type="button"
                size="lg"
                variant={primary ? "default" : option === "groups" ? "ghost" : "outline"}
                className={cn(
                  "w-full gap-2",
                  !primary && option === "groups" && "text-muted-foreground hover:text-foreground",
                )}
                disabled={pending}
                pending={busy}
                pendingLabel="Esperando a chave de acesso…"
                aria-describedby={costsGroups ? costId : undefined}
                onClick={() => {
                  haptics.tap();
                  handlers[option]();
                }}
              >
                {Icon && <Icon aria-hidden="true" />}
                {retry ? "Tentar novamente" : label}
              </Button>
            </Fragment>
          );
        })}
      </div>
      {pending && (
        <p role="status" className="sr-only">
          Esperando a chave de acesso…
        </p>
      )}
    </>
  );
}

function WithoutBackupCost({ id, closedGroups }: { id: string; closedGroups: string }) {
  return (
    <div id={id} className="space-y-2 text-sm leading-relaxed text-pretty">
      <p>{closedGroups}</p>
      <p className="text-muted-foreground">{LOST_COPY}</p>
    </div>
  );
}

function UnlockNotice({ notice }: { notice: Notice }) {
  const { className, icon: Icon } = NOTICE_TONES[notice.tone];
  return (
    <div
      role={notice.tone === "info" ? "status" : "alert"}
      className={cn("mt-6 flex items-start gap-2 rounded-xl border px-3 py-3 text-sm leading-relaxed", className)}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <p className="min-w-0 flex-1">{notice.text}</p>
    </div>
  );
}

function WaitingPhase({
  code,
  focusHeading,
  onCancel,
}: {
  code: string | null;
  focusHeading: boolean;
  onCancel: () => void;
}) {
  return (
    <>
      <Miniature kind="celular" className="-ml-8 [--size:8rem] compact:-ml-6 compact:[--size:6rem]" />
      <PhaseHeading focusOnMount={focusHeading}>Aprove no outro aparelho</PhaseHeading>
      <p className="mt-2 grid text-base leading-relaxed text-muted-foreground">
        <span aria-hidden={code !== null} className="col-start-1 row-start-1 aria-hidden:invisible">
          Abra o Dividimos no aparelho que você já usa e toque no pedido de aprovação.
        </span>
        <span aria-hidden={code === null} className="col-start-1 row-start-1 aria-hidden:invisible">
          Abra o Dividimos no aparelho que você já usa. Ele vai mostrar este mesmo código.
        </span>
      </p>
      <div className="mt-8 rounded-2xl border bg-card px-4 py-6 text-center">
        <p className="text-xs font-semibold text-muted-foreground">Código para conferir</p>
        <div className="mt-2 grid min-h-11 place-items-center">
          {code === null ? (
            <p role="status" className="text-sm text-muted-foreground">
              Esperando o outro aparelho…
            </p>
          ) : (
            <ComparisonCode code={code} size="lg" />
          )}
        </div>
      </div>
      <div className="mt-4 min-h-5">
        {code !== null && (
          <p role="status" className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
            <BrandMark state="working" className="size-4" />
            Esperando aprovação…
          </p>
        )}
      </div>
      <div className="mt-auto pt-8">
        <Button type="button" size="lg" variant="outline" className="w-full" onClick={onCancel}>
          Cancelar
        </Button>
      </div>
    </>
  );
}

function LoadingPhase({
  done,
  total,
  unlocking,
  focusHeading,
}: {
  done: number;
  total: number;
  unlocking: boolean;
  focusHeading: boolean;
}) {
  const counted = total > 0;
  const clamped = Math.min(Math.max(done, 0), total);
  const percent = counted ? Math.round((clamped / total) * 100) : 0;
  const countLabel = `${clamped} de ${total} ${total === 1 ? "grupo" : "grupos"}`;
  return (
    <>
      {unlocking && <Miniature kind="cadeado" className="-ml-6 [--size:8rem]" />}
      {!unlocking &&
        (counted ? (
          <Miniature kind="chave" className="-ml-9 [--size:8rem] compact:-ml-6 compact:[--size:6rem]" />
        ) : (
          <BrandMark state="working" className="size-14" />
        ))}
      <PhaseHeading focusOnMount={focusHeading}>Carregando suas contas…</PhaseHeading>
      {counted ? (
        <>
          <div
            role="progressbar"
            aria-label="Grupos carregados"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={clamped}
            aria-valuetext={countLabel}
            className="mt-8 h-2 overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full origin-left rounded-full bg-primary motion-safe:transition-transform motion-safe:duration-300"
              style={{ transform: `scaleX(${percent / 100})` }}
            />
          </div>
          <p className="mt-2 text-sm text-muted-foreground tabular-nums">{countLabel}</p>
        </>
      ) : (
        <p role="status" className="mt-4 text-sm text-muted-foreground">
          Só um instante
        </p>
      )}
    </>
  );
}
