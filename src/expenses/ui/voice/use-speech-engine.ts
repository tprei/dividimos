import { useEffect, useState } from "react";
import { isNativeSpeechAvailable, isNativeSpeechSupported } from "@/shared/device/native-speech";
import { isAppleMobileWebKit, pickSpeechEngine, type SpeechEngine } from "@/shared/device/speech-engine";
import { canRecordVoice } from "@/shared/device/voice-recording";
import { hasWebSpeech } from "@/shared/device/web-speech";

/**
 * Running in the native shell is not the same as having a recognizer, so
 * the native answer is asked of the plugin and stays pending until it
 * replies; while pending no engine is offered. On the web the answer is
 * known synchronously.
 */
export function useSpeechEngine(): SpeechEngine {
  const [native, setNative] = useState<"pending" | "available" | "absent">(() =>
    isNativeSpeechAvailable() ? "pending" : "absent",
  );
  useEffect(() => {
    if (native !== "pending") return;
    let cancelled = false;
    void isNativeSpeechSupported().then((supported) => {
      if (!cancelled) setNative(supported ? "available" : "absent");
    });
    return () => {
      cancelled = true;
    };
  }, [native]);

  return pickSpeechEngine({
    probePending: native === "pending",
    nativeSupported: native === "available",
    hasWebSpeech: hasWebSpeech(),
    appleMobileWebKit: typeof navigator !== "undefined" && isAppleMobileWebKit(navigator),
    hasMediaRecorder: canRecordVoice(),
  });
}
