import { opensAppSettings } from "@/shared/device/app-settings";
import { startNativeListening, type SpeechStartOutcome } from "@/shared/device/native-speech";
import { silenceTimer, type VoiceEvents, type VoiceFailure, type VoiceSession } from "@/shared/device/voice-session";

const PERMISSION_DENIED_MESSAGE = "Permissão do microfone negada. Verifique as configurações.";
const IOS_PERMISSION_DENIED_MESSAGE = "Permita o microfone e o reconhecimento de fala nos Ajustes.";

function startFailure(outcome: Exclude<SpeechStartOutcome, { kind: "started" }>): VoiceFailure {
  switch (outcome.kind) {
    case "permission_denied":
      return {
        message: opensAppSettings() ? IOS_PERMISSION_DENIED_MESSAGE : PERMISSION_DENIED_MESSAGE,
        permissionDenied: true,
      };
    case "unavailable":
      return { message: "Este aparelho não reconhece voz." };
    case "error":
      return { message: outcome.message || "Erro ao iniciar reconhecimento de voz." };
  }
}

/** Dictation by the phone's recognizer. */
export function startNativeSpeech(events: VoiceEvents): VoiceSession {
  let interim = "";
  let stopListening: (() => Promise<void>) | null = null;
  // The recognizer can still be starting when the person gives up on it.
  let abandoned = false;
  let ended = false;

  const silence = silenceTimer(() => void stopListening?.());

  function finish() {
    ended = true;
    silence.clear();
    if (interim.trim()) events.onFinal(interim);
    events.onEnd();
  }

  function abandon() {
    abandoned = true;
    silence.clear();
    void stopListening?.();
    stopListening = null;
  }

  void startNativeListening(
    (text) => {
      if (abandoned) return;
      interim = text;
      events.onInterim(text);
      silence.restart();
    },
    (message) => {
      if (abandoned) return;
      silence.clear();
      events.onFailure({ message });
    },
    () => {
      if (!abandoned) finish();
    },
  ).then((outcome) => {
    if (abandoned) {
      if (outcome.kind === "started") void outcome.stop();
      return;
    }
    if (outcome.kind === "started") {
      stopListening = outcome.stop;
      events.onStart();
      silence.restart();
      return;
    }
    events.onFailure(startFailure(outcome));
    if (!ended) finish();
  });

  return {
    stop: () => {
      if (abandoned || ended) return;
      abandon();
      finish();
    },
    cancel: abandon,
  };
}
