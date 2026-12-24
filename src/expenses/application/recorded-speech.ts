import { transcribeVoiceAudio } from "@/expenses/application/capture-voice";
import { recordVoice } from "@/shared/device/voice-recording";
import type { VoiceEvents, VoiceSession } from "@/shared/device/voice-session";

const NO_SPEECH_MESSAGE = "Não ouvi nada. Tente de novo.";

/** Records the person and asks the server for the text. Used where the device has no working recognizer. */
export function startRecordedSpeech(events: VoiceEvents): VoiceSession {
  const cancellation = new AbortController();
  const { signal } = cancellation;

  async function transcribe(audio: Blob) {
    if (audio.size === 0) {
      events.onFailure({ message: NO_SPEECH_MESSAGE });
      events.onEnd();
      return;
    }
    // The end is only reported with the text in hand: until then the person is
    // still waiting for what they said.
    events.onTranscribing();
    try {
      const text = await transcribeVoiceAudio(audio, signal);
      if (signal.aborted) return;
      events.onFinal(text);
    } catch (error) {
      if (signal.aborted) return;
      events.onFailure({
        message: error instanceof Error ? error.message : "Não foi possível transcrever agora. Tente de novo.",
      });
    }
    events.onEnd();
  }

  const recording = recordVoice({ ...events, onRecorded: (audio) => void transcribe(audio) });
  return {
    stop: recording.stop,
    cancel: () => {
      cancellation.abort();
      recording.cancel();
    },
  };
}
