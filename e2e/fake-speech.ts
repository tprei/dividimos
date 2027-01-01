import type { BrowserContext } from "@playwright/test";

/** What /api/voice/parse answers, as the app reads it. */
interface SpokenBill {
  title: string;
  amountCents: number;
  participants: { spokenName: string; matchedHandle: string | null; confidence: "high" | "medium" | "low" }[];
}

/**
 * Web Speech drives Chromium and Android and the iPhone project takes the MediaRecorder engine, so both are replaced
 * here and deliver the same transcript to a parser that answers with `bill`.
 */
export async function speakBill(context: BrowserContext, transcript: string, bill: SpokenBill): Promise<void> {
  await context.addInitScript((text: string) => {
    class FakeSpeechRecognition {
      lang = "";
      continuous = false;
      interimResults = false;
      maxAlternatives = 1;
      onresult: ((event: { resultIndex: number; results: unknown[] }) => void) | null = null;
      onerror: ((event: { error: string }) => void) | null = null;
      onend: (() => void) | null = null;
      onstart: (() => void) | null = null;
      start() {
        setTimeout(() => {
          this.onstart?.();
          this.onresult?.({
            resultIndex: 0,
            results: [{ 0: { transcript: text }, isFinal: true, length: 1 }],
          });
          setTimeout(() => this.onend?.(), 80);
        }, 60);
      }
      stop() {}
      abort() {}
    }
    Object.defineProperty(window, "SpeechRecognition", {
      configurable: true,
      value: FakeSpeechRecognition,
    });

    // WebKit's Linux build behind Playwright has no MediaStream constructor
    // and ignores a getUserMedia override on the MediaDevices instance, so
    // the whole mediaDevices object is replaced through the prototype.
    const track = { kind: "audio", enabled: true, stop() {} };
    const fakeStream = { getTracks: () => [track], getAudioTracks: () => [track] };
    const fakeMediaDevices = { getUserMedia: async () => fakeStream };
    Object.defineProperty(Navigator.prototype, "mediaDevices", {
      configurable: true,
      get: () => fakeMediaDevices,
    });

    class FakeMediaRecorder {
      static isTypeSupported(mimeType: string) {
        return ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"].includes(mimeType);
      }
      state = "inactive";
      mimeType: string;
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(_stream: MediaStream, options?: { mimeType?: string }) {
        this.mimeType = options?.mimeType ?? "audio/webm";
      }
      start() {
        this.state = "recording";
        setTimeout(() => {
          if (this.state === "recording") this.stop();
        }, 150);
      }
      stop() {
        if (this.state === "inactive") return;
        this.state = "inactive";
        this.ondataavailable?.({
          data: new Blob([new Uint8Array([1, 2, 3])], { type: this.mimeType }),
        });
        setTimeout(() => this.onstop?.(), 20);
      }
    }
    Object.defineProperty(window, "MediaRecorder", {
      configurable: true,
      value: FakeMediaRecorder,
    });

    class FakeAudioContext {
      state = "running";
      sampleRate = 48000;
      destination = {};
      createMediaStreamSource() {
        return { connect() {}, disconnect() {} };
      }
      createAnalyser() {
        return {
          fftSize: 1024,
          getFloatTimeDomainData: (buffer: Float32Array) => {
            buffer.fill(0);
          },
        };
      }
      async close() {}
    }
    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      value: FakeAudioContext,
    });
  }, transcript);

  await context.route("**/api/voice/parse", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...bill, expenseType: "single_amount", items: [], merchantName: null }),
    }),
  );
  await context.route("**/api/voice/transcribe", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ transcript }) }),
  );
}
