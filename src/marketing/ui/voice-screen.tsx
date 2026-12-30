import type { ReactNode, Ref } from "react";
import { Mic, ReceiptText, Square, X } from "lucide-react";
import { heardSoFar, type SpokenBill } from "@/marketing/domain/spoken-bills";
import { UserAvatar } from "@/people/ui/user-avatar";
import { BrandMark } from "@/shared/ui/brand-mark";
import { buttonVariants } from "@/shared/ui/button-variants";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";
import { Skeleton } from "@/shared/ui/skeleton";
import { AppHeader } from "./app-header";
import styles from "./voice-screen.module.css";

export type VoicePhase = "idle" | "listening" | "thinking" | "ready";

interface VoiceScreenProps {
  bill: SpokenBill;
  phase: VoicePhase;
  words: number;
  titleRef: Ref<HTMLHeadingElement>;
  onMic: () => void;
  onConfirm: () => void;
  onLeave: () => void;
}

const BARS = Array.from({ length: 28 }, (_, index) => index);
const GHOST = "bg-muted-foreground/15";

const STATUS: Record<VoicePhase, { title: string; hint: string; mic: string }> = {
  idle: { title: "Falar conta", hint: "O que foi, quanto e com quem", mic: "Gravar conta" },
  listening: { title: "Ouvindo…", hint: "Toque para parar e revisar", mic: "Parar gravação" },
  thinking: { title: "Entendendo sua conta…", hint: "O que foi, quanto e com quem", mic: "Gravar conta" },
  ready: { title: "Conta entendida", hint: "Toque no microfone para gravar de novo", mic: "Gravar novamente" },
};

function Line({
  label,
  filled,
  ghost,
  children,
}: {
  label: string;
  filled: boolean;
  ghost: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-4 py-2">
      <dt className="shrink-0 text-sm text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 justify-end">
        {filled ? (
          <div className={cn("flex min-w-0 items-center justify-end gap-2", styles.filled)}>{children}</div>
        ) : (
          <>
            {ghost}
            <span className="sr-only">a definir</span>
          </>
        )}
      </dd>
    </div>
  );
}

function MicIcon({ phase }: { phase: VoicePhase }) {
  if (phase === "listening") return <Square aria-hidden="true" className="size-5 fill-current" />;
  if (phase === "thinking") return <BrandMark state="looking" className="size-8" />;
  return <Mic aria-hidden="true" className="size-6" />;
}

function Ticket({ bill, phase, words }: Pick<VoiceScreenProps, "bill" | "phase" | "words">) {
  const heard = heardSoFar(bill, words);
  const skeleton = phase === "listening" ? "shimmer" : "static";
  const title = phase === "ready" ? "Confira sua conta" : "Prévia da conta";
  return (
    <div role="group" aria-label={title} className="overflow-hidden rounded-2xl border border-border bg-card">
      <p className="flex items-center gap-2 px-4 pt-3.5 pb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        <ReceiptText className="size-3.5" aria-hidden="true" />
        {title}
      </p>
      <dl className="divide-y divide-dashed divide-border px-4">
        <Line
          label="O quê"
          filled={heard.title !== null}
          ghost={<Skeleton variant={skeleton} className={cn("h-4 w-28", GHOST)} />}
        >
          <span className="truncate text-base font-semibold">{heard.title}</span>
        </Line>
        <Line
          label="Quanto"
          filled={heard.cents !== null}
          ghost={<Skeleton variant={skeleton} className={cn("h-5 w-20", GHOST)} />}
        >
          <Money cents={heard.cents ?? 0} className="text-lg font-bold" />
        </Line>
        <Line
          label="Com quem"
          filled={heard.people.length > 0}
          ghost={<Skeleton variant={skeleton} className={cn("size-8 rounded-full", GHOST)} />}
        >
          <span className="flex -space-x-2">
            {heard.people.map(({ id, name }) => (
              <UserAvatar key={id} id={id} name={name} size="sm" className="ring-2 ring-card" />
            ))}
          </span>
          <span className="truncate text-sm font-medium">
            {heard.people.map(({ firstName }) => firstName).join(" e ")}
          </span>
        </Line>
      </dl>
    </div>
  );
}

export function VoiceScreen({ bill, phase, words, titleRef, onMic, onConfirm, onLeave }: VoiceScreenProps) {
  const spoken = bill.phrase.split(" ").slice(0, words).join(" ");
  const { title, hint, mic } = STATUS[phase];
  return (
    <div data-voice={phase} className="flex min-h-0 flex-1 flex-col">
      <AppHeader
        title="Nova conta"
        titleRef={titleRef}
        action={
          <button
            type="button"
            aria-label="Fechar"
            onClick={onLeave}
            className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "-mr-2")}
          >
            <X aria-hidden="true" className="size-5" />
          </button>
        }
      />
      <div data-scrolls="" className="min-h-0 flex-1 space-y-4 px-4 pt-3 pb-3">
        <div className="gradient-mesh space-y-2 overflow-hidden rounded-2xl border border-border bg-card p-4">
          <div className="flex items-center gap-4">
            <div className="relative flex size-16 shrink-0 items-center justify-center">
              {phase === "listening" && (
                <>
                  <i
                    aria-hidden="true"
                    className="absolute inset-0 rounded-full bg-primary/20 motion-safe:animate-ping"
                  />
                  <i aria-hidden="true" className="absolute -inset-1.5 rounded-full border border-primary/40" />
                </>
              )}
              <button
                type="button"
                data-tap="microfone"
                aria-label={mic}
                aria-disabled={phase === "thinking"}
                onClick={onMic}
                className={cn(buttonVariants(), "relative size-14 rounded-full shadow-sm")}
              >
                <MicIcon phase={phase} />
              </button>
            </div>
            <div className="min-w-0">
              <p className="text-base font-semibold">{title}</p>
              <p className="mt-0.5 text-sm text-muted-foreground">{hint}</p>
            </div>
          </div>
          <div aria-hidden="true" className="flex h-9 items-center justify-between gap-[3px] px-1">
            {BARS.map((bar) => (
              <i
                key={bar}
                className={cn(
                  styles.bar,
                  phase === "listening" ? "voice-bar-breathing bg-primary" : "bg-muted-foreground/30",
                )}
              />
            ))}
          </div>
          {spoken && (
            <p className="rounded-panel border border-border bg-background/70 px-3 py-2 text-base leading-snug">
              {spoken}
            </p>
          )}
        </div>
        <Ticket bill={bill} phase={phase} words={words} />
        {phase === "ready" && (
          <div className={cn("space-y-1", styles.filled)}>
            <button type="button" onClick={onConfirm} className={cn(buttonVariants(), "w-full")}>
              Confirmar
            </button>
            <button type="button" onClick={onLeave} className={cn(buttonVariants({ variant: "ghost" }), "w-full")}>
              Voltar
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
