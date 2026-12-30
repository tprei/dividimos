"use client";

import { motion, useReducedMotion } from "framer-motion";
import { Mic, MicOff, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useVoiceInput } from "@/expenses/ui/voice/use-voice-input";
import { useAiConsentGate } from "@/expenses/ui/consent/use-ai-consent-gate";
import { AiConsentDialog } from "@/expenses/ui/consent/ai-consent-dialog";
import { haptics } from "@/shared/device/haptics";
import { parseVoiceExpenseCommand } from "@/expenses/application/capture-voice";
import { sketchSpokenDraft } from "@/expenses/domain/spoken-draft-sketch";
import type { SpokenExpense, MemberContext } from "@/expenses/domain/parsed-expense";
import { VoicePreview, VoiceExamples } from "@/expenses/ui/voice/voice-preview";
import { VoiceLevelMeter, type VoiceMeterState } from "@/expenses/ui/voice/voice-level-meter";
import { OpenAppSettingsButton } from "@/shared/ui/open-app-settings-button";
import { Button } from "@/shared/ui/button";
import { opensAppSettings } from "@/shared/device/app-settings";
import { fade, popIn } from "@/shared/ui/animations";
import { BrandMark } from "@/shared/ui/brand-mark";

interface VoiceExpenseButtonProps {
  members?: MemberContext[];
  onResult: (result: SpokenExpense) => void;
  onError: (message: string) => void;
  /** A new recording started; the caller drops any parsed bill and error it holds. */
  onRecordStart: () => void;
  /** Full-screen step: add the live bill preview and example phrases under the mic. */
  preview?: boolean;
  /** Shown under the mic card in place of the live preview once a parsed bill is ready; not rendered while recording or busy. */
  review?: ReactNode;
}

function statusLabel(
  recording: boolean,
  transcribing: boolean,
  parsing: boolean,
  attempted: boolean,
  reviewing: boolean,
): string {
  if (recording) return "Ouvindo…";
  if (transcribing) return "Entendendo…";
  if (parsing) return "Entendendo sua conta…";
  if (reviewing) return "Conta entendida";
  if (attempted) return "Tentar novamente";
  return "Falar conta";
}

function VoiceError({ message, permissionDenied }: { message: string; permissionDenied: boolean }) {
  return (
    <>
      <p
        role="alert"
        className="flex items-start gap-2 rounded-panel bg-destructive/10 px-3 py-2 text-sm text-destructive-text"
      >
        <MicOff className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        {message}
      </p>
      {permissionDenied && opensAppSettings() && <OpenAppSettingsButton />}
    </>
  );
}

export function VoiceExpenseButton({
  members,
  onResult,
  onError,
  onRecordStart,
  preview = false,
  review,
}: VoiceExpenseButtonProps) {
  const {
    isListening,
    transcript,
    interimTranscript,
    error: voiceError,
    permissionDenied,
    startListening,
    stopListening,
    isSupported,
    phase,
    level,
    engine,
  } = useVoiceInput();
  const { requestConsent, dialogProps } = useAiConsentGate();
  const reduceMotion = useReducedMotion();
  const [parsing, setParsing] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const wasListeningRef = useRef(false);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const transcribing = phase === "transcribing";
  const recording = isListening && !transcribing;
  const busy = parsing || transcribing;
  const reviewing = review != null && !recording && !busy;

  const parseTranscript = useCallback(
    async (text: string) => {
      setParsing(true);
      try {
        const result = await parseVoiceExpenseCommand({ text: text.trim(), members });
        if (!aliveRef.current) return;
        haptics.success();
        onResult(result);
      } catch (err) {
        if (!aliveRef.current) return;
        haptics.error();
        onError(err instanceof Error ? err.message : "Erro ao processar comando de voz");
      } finally {
        if (aliveRef.current) setParsing(false);
      }
    },
    [members, onResult, onError],
  );

  useEffect(() => {
    if (wasListeningRef.current && !isListening) {
      if (transcript.trim() && !voiceError) {
        parseTranscript(transcript);
      } else if (!voiceError) {
        onError("Nenhuma fala detectada. Tente novamente.");
      }
    }
    wasListeningRef.current = isListening;
  }, [isListening, transcript, voiceError, parseTranscript, onError]);

  if (!isSupported) return null;
  let micAriaLabel = "Gravar conta";
  if (attempted) micAriaLabel = "Tentar novamente";
  if (reviewing) micAriaLabel = "Gravar novamente";
  if (recording) micAriaLabel = "Parar gravação";
  const message = statusLabel(recording, transcribing, parsing, attempted, reviewing);
  let hint = preview ? "O que foi, quanto e com quem" : "“Uber com João, 25 reais”";
  if (reviewing) hint = "Toque no microfone para gravar de novo";
  if (recording) hint = "Toque para parar e revisar";
  let meterState: VoiceMeterState = "idle";
  if (recording) meterState = "listening";
  else if (busy) meterState = "working";
  const liveLevel = engine === "recorder";
  let micIcon = <Mic className="size-6" />;
  if (recording) micIcon = <Square className="size-5 fill-current" />;
  if (busy) micIcon = <BrandMark from="seed" state={transcribing ? "dots" : "looking"} className="size-8" />;

  const card = (
    <motion.div
      variants={reduceMotion ? fade : popIn}
      initial="hidden"
      animate="visible"
      className="gradient-mesh space-y-2 overflow-hidden rounded-2xl border border-border bg-card p-4"
    >
      <div className="flex items-center gap-4">
        <div className="relative flex size-16 shrink-0 items-center justify-center">
          {recording && liveLevel && (
            <span
              aria-hidden="true"
              className="absolute inset-0 rounded-full bg-primary/25 transition-transform duration-100 ease-out"
              style={reduceMotion ? undefined : { transform: `scale(${1 + level * 0.45})` }}
            />
          )}
          {recording && !liveLevel && (
            <span aria-hidden="true" className="absolute inset-0 rounded-full bg-primary/20 motion-safe:animate-ping" />
          )}
          {recording && (
            <span aria-hidden="true" className="absolute -inset-1.5 rounded-full border border-primary/40" />
          )}
          <Button
            disabled={busy}
            aria-busy={busy || undefined}
            data-waiting={busy ? "" : undefined}
            aria-label={micAriaLabel}
            onClick={() => {
              haptics.tap();
              if (recording) stopListening();
              else {
                requestConsent(() => {
                  setAttempted(true);
                  onRecordStart();
                  startListening();
                });
              }
            }}
            className="relative size-14 rounded-full shadow-sm"
          >
            {micIcon}
          </Button>
        </div>
        <div className="min-w-0">
          <p className="text-base font-semibold" role="status">
            {message}
          </p>
          <p className="mt-0.5 text-sm text-muted-foreground">{hint}</p>
        </div>
      </div>
      <VoiceLevelMeter state={meterState} level={level} live={liveLevel} />
      {(transcript || interimTranscript) && (
        <p
          aria-live="polite"
          className="rounded-panel border border-border bg-background/70 px-3 py-2 text-base leading-snug"
        >
          {transcript}
          {interimTranscript && <span className="text-muted-foreground"> {interimTranscript}</span>}
        </p>
      )}
      {voiceError && <VoiceError message={voiceError} permissionDenied={permissionDenied} />}
    </motion.div>
  );

  return (
    <div className="space-y-4">
      {card}
      {reviewing
        ? review
        : preview && (
            <>
              <VoicePreview
                sketch={sketchSpokenDraft(`${transcript} ${interimTranscript}`)}
                state={recording || busy ? "active" : "idle"}
              />
              <VoiceExamples />
            </>
          )}
      <AiConsentDialog {...dialogProps} />
    </div>
  );
}
