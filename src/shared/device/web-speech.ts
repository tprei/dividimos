import { silenceTimer, type VoiceEvents, type VoiceSession } from "@/shared/device/voice-session";

interface SpeechRecognitionEvent {
  results: SpeechRecognitionResultList;
  resultIndex: number;
}

interface SpeechRecognitionErrorEvent {
  error: string;
  message?: string;
}

interface SpeechRecognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
}

declare global {
  interface Window {
    SpeechRecognition?: new () => SpeechRecognition;
    webkitSpeechRecognition?: new () => SpeechRecognition;
  }
}

const ERROR_MESSAGES: Record<string, string> = {
  "not-allowed": "Libere o microfone nas configurações.",
  "no-speech": "Nenhuma fala detectada. Tente novamente.",
  network: "Erro de rede. Verifique sua conexão.",
  "audio-capture": "Nenhum microfone encontrado.",
};

function recognitionConstructor(): (new () => SpeechRecognition) | null {
  if (typeof window === "undefined") return null;
  return window.SpeechRecognition ?? window.webkitSpeechRecognition ?? null;
}

export function hasWebSpeech(): boolean {
  return recognitionConstructor() !== null;
}

function heard(results: SpeechRecognitionResultList) {
  let final = "";
  let interim = "";
  for (const result of Array.from(results)) {
    if (result.isFinal) final += result[0].transcript;
    else interim += result[0].transcript;
  }
  return { final, interim };
}

/** Dictation by the browser's own recognizer. */
export function startWebSpeech(events: VoiceEvents): VoiceSession | null {
  const Recognition = recognitionConstructor();
  if (!Recognition) return null;
  const recognition = new Recognition();
  recognition.lang = "pt-BR";
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  let interim = "";
  let stopping = false;
  let over = false;

  const silence = silenceTimer(stop);
  function stop() {
    silence.clear();
    if (stopping || over) return;
    stopping = true;
    recognition.stop();
  }

  recognition.onstart = () => {
    if (over) return;
    events.onStart();
    silence.restart();
  };
  recognition.onresult = (event) => {
    if (over) return;
    const words = heard(event.results);
    interim = words.interim;
    if (words.final) events.onFinal(words.final);
    events.onInterim(interim);
    silence.restart();
  };
  recognition.onerror = (event) => {
    if (over) return;
    silence.clear();
    if (event.error === "aborted") return;
    events.onFailure({ message: ERROR_MESSAGES[event.error] ?? "Erro no reconhecimento de voz. Tente novamente." });
  };
  recognition.onend = () => {
    if (over) return;
    over = true;
    silence.clear();
    if (interim.trim()) events.onFinal(interim);
    events.onEnd();
  };

  try {
    recognition.start();
  } catch {
    over = true;
    events.onFailure({ message: "Reconhecimento de voz não disponível neste navegador." });
  }
  return {
    stop,
    cancel: () => {
      silence.clear();
      if (over) return;
      over = true;
      recognition.abort();
    },
  };
}
