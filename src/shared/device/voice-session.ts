export type VoiceFailure = {
  message: string;
  /** The microphone or the recognizer was refused by the person or the system. */
  permissionDenied?: boolean;
};

/** What a speech engine reports while someone speaks. */
export type VoiceEvents = {
  onStart: () => void;
  onInterim: (text: string) => void;
  onFinal: (text: string) => void;
  /** Loudness from 0 to 1. */
  onLevel: (level: number) => void;
  onTranscribing: () => void;
  onFailure: (failure: VoiceFailure) => void;
  onEnd: () => void;
};

export type VoiceSession = {
  /** The person finished speaking. What was heard is still delivered. */
  stop: () => void;
  /** Releases the microphone. Nothing is reported after this. */
  cancel: () => void;
};

const SILENCE_TIMEOUT_MS = 3000;

/** Calls back when nothing new is heard for a while. */
export function silenceTimer(onSilence: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    clear: () => clearTimeout(timer),
    restart: () => {
      clearTimeout(timer);
      timer = setTimeout(onSilence, SILENCE_TIMEOUT_MS);
    },
  };
}
