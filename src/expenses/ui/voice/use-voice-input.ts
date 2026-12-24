"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { startRecordedSpeech } from "@/expenses/application/recorded-speech";
import { hasAiConsent } from "@/expenses/infrastructure/ai-consent";
import { useSpeechEngine } from "@/expenses/ui/voice/use-speech-engine";
import { haptics } from "@/shared/device/haptics";
import { startNativeSpeech } from "@/shared/device/native-voice-session";
import type { SpeechEngine } from "@/shared/device/speech-engine";
import type { VoiceEvents, VoiceSession } from "@/shared/device/voice-session";
import { startWebSpeech } from "@/shared/device/web-speech";
import { useAppStore } from "@/store/app-store";

export type VoicePhase = "idle" | "listening" | "transcribing";

export interface UseVoiceInputReturn {
  isListening: boolean;
  transcript: string;
  interimTranscript: string;
  error: string | null;
  /** The last attempt failed because the microphone or recognizer permission is refused. */
  permissionDenied: boolean;
  startListening: () => void;
  stopListening: () => void;
  isSupported: boolean;
  engine: SpeechEngine;
  phase: VoicePhase;
  /** Mic loudness 0..1 for a recording visualizer; 0 when not listening. */
  level: number;
}

function startEngine(engine: SpeechEngine, events: VoiceEvents): VoiceSession | null {
  switch (engine) {
    case "native":
      return startNativeSpeech(events);
    case "web-speech":
      return startWebSpeech(events);
    case "recorder":
      return startRecordedSpeech(events);
    case "none":
      return null;
  }
}

export function useVoiceInput(): UseVoiceInputReturn {
  const engine = useSpeechEngine();
  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [interimTranscript, setInterimTranscript] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [phase, setPhase] = useState<VoicePhase>("idle");
  const [level, setLevel] = useState(0);
  const sessionRef = useRef<VoiceSession | null>(null);

  // Unmount must never wait on the mic or the network, so Back and Close stay
  // responsive.
  useEffect(() => () => sessionRef.current?.cancel(), []);

  const startListening = useCallback(() => {
    if (!hasAiConsent(useAppStore.getState().me?.id ?? null)) return;
    sessionRef.current?.cancel();
    setTranscript("");
    setInterimTranscript("");
    setError(null);
    setPermissionDenied(false);
    sessionRef.current = startEngine(engine, {
      onStart: () => {
        setIsListening(true);
        setPhase("listening");
      },
      onInterim: setInterimTranscript,
      onFinal: setTranscript,
      onLevel: setLevel,
      onTranscribing: () => setPhase("transcribing"),
      onFailure: (failure) => {
        haptics.error();
        setError(failure.message);
        setPermissionDenied(failure.permissionDenied === true);
        setPhase("idle");
      },
      onEnd: () => {
        setIsListening(false);
        setInterimTranscript("");
        setPhase("idle");
        setLevel(0);
      },
    });
  }, [engine]);

  const stopListening = useCallback(() => sessionRef.current?.stop(), []);

  return {
    isListening,
    transcript,
    interimTranscript,
    error,
    permissionDenied,
    startListening,
    stopListening,
    isSupported: engine !== "none",
    engine,
    phase,
    level,
  };
}
