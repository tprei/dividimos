import { opensAppSettings } from "@/shared/device/app-settings";
import { stopStreamTracks } from "@/shared/device/camera-stream";
import { watchVoiceLevel } from "@/shared/device/voice-level";
import type { VoiceEvents, VoiceFailure, VoiceSession } from "@/shared/device/voice-session";

/** Recording formats, most iOS-friendly first. */
const MIME_TYPES = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"];
const HARD_CAP_MS = 15_000;

const PERMISSION_DENIED_MESSAGE =
  "Permissão do microfone negada. Libere nas configurações do navegador.";
const IOS_MIC_DENIED_MESSAGE = "Permita o microfone nos Ajustes.";
const MIC_UNAVAILABLE_MESSAGE = "Não foi possível acessar o microfone.";
const RECORD_FAILED_MESSAGE = "Não foi possível gravar o áudio. Tente de novo.";

export function canRecordVoice(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.MediaRecorder === "function" &&
    typeof window.MediaRecorder.isTypeSupported === "function" &&
    typeof navigator !== "undefined" &&
    !!navigator.mediaDevices?.getUserMedia
  );
}

function microphoneFailure(cause: unknown): VoiceFailure {
  const name = cause instanceof Error ? cause.name : "";
  if (name !== "NotAllowedError" && name !== "SecurityError") return { message: MIC_UNAVAILABLE_MESSAGE };
  return { message: opensAppSettings() ? IOS_MIC_DENIED_MESSAGE : PERMISSION_DENIED_MESSAGE, permissionDenied: true };
}

type RecordingEvents = Pick<VoiceEvents, "onStart" | "onLevel" | "onFailure" | "onEnd"> & {
  onRecorded: (audio: Blob) => void;
};

/** Records until the person stops talking, asks to stop, or 15 seconds pass. */
export function recordVoice(events: RecordingEvents): VoiceSession {
  let cancelled = false;
  let recorder: MediaRecorder | null = null;
  let release = () => {};

  function stop() {
    if (recorder && recorder.state !== "inactive") recorder.stop();
  }

  function fail(message: string) {
    release();
    recorder = null;
    if (cancelled) return;
    events.onFailure({ message });
    events.onEnd();
  }

  function record(stream: MediaStream) {
    release = () => stopStreamTracks(stream);
    const mimeType = MIME_TYPES.find((type) => window.MediaRecorder.isTypeSupported(type));
    let current: MediaRecorder;
    try {
      current = new window.MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    } catch {
      fail(MIC_UNAVAILABLE_MESSAGE);
      return;
    }
    recorder = current;

    const chunks: Blob[] = [];
    current.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    current.onerror = () => {
      if (recorder === current) fail(RECORD_FAILED_MESSAGE);
    };
    current.onstop = () => {
      if (recorder !== current) return;
      release();
      recorder = null;
      events.onRecorded(new Blob(chunks, { type: current.mimeType || mimeType || "audio/webm" }));
    };

    const closeLevel = watchVoiceLevel(stream, { onLevel: events.onLevel, onSpeechEnd: stop });
    const hardCap = setTimeout(stop, HARD_CAP_MS);
    release = () => {
      clearTimeout(hardCap);
      closeLevel();
      stopStreamTracks(stream);
    };
    try {
      current.start();
    } catch {
      fail(RECORD_FAILED_MESSAGE);
      return;
    }
    events.onStart();
  }

  void navigator.mediaDevices.getUserMedia({ audio: true }).then(
    (stream) => {
      if (cancelled) stopStreamTracks(stream);
      else record(stream);
    },
    (cause: unknown) => {
      if (!cancelled) events.onFailure(microphoneFailure(cause));
    },
  );

  return {
    stop,
    cancel: () => {
      cancelled = true;
      const current = recorder;
      recorder = null;
      if (current && current.state !== "inactive") current.stop();
      release();
    },
  };
}
