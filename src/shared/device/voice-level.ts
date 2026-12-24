/** Silence that ends a recording after at least one voiced frame. */
const SILENCE_MS = 1800;
const SPEECH_RMS = 0.015;
/** Maps raw RMS (spoken speech sits around 0.05-0.3) onto the 0..1 level. */
const LEVEL_GAIN = 3;
const UPDATE_INTERVAL_MS = 66;

declare global {
  interface Window {
    webkitAudioContext?: typeof AudioContext;
  }
}

function rootMeanSquare(samples: Float32Array): number {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / samples.length);
}

function openAnalyser(context: AudioContext, stream: MediaStream): AnalyserNode {
  // After the async mic permission iOS can hand the context over
  // suspended; without a resume the level stays 0 and end-of-speech
  // detection never fires. A rejected resume leaves the same
  // degradation as no Web Audio at all: stop button and hard cap
  // still end the recording.
  if (context.state === "suspended") void context.resume().catch(() => undefined);
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  context.createMediaStreamSource(stream).connect(analyser);
  return analyser;
}

/**
 * Measures how loud the microphone is and notices when the person stops
 * talking. Without Web Audio it reports nothing. Returns the teardown.
 */
export function watchVoiceLevel(
  stream: MediaStream,
  { onLevel, onSpeechEnd }: { onLevel: (level: number) => void; onSpeechEnd: () => void },
): () => void {
  const Context = window.AudioContext ?? window.webkitAudioContext;
  if (!Context) return () => undefined;
  let context: AudioContext | null = null;
  let analyser: AnalyserNode;
  let frame = 0;
  const close = () => {
    cancelAnimationFrame(frame);
    // A rejected close() only means the context was already torn down.
    if (context && context.state !== "closed") void context.close().catch(() => undefined);
    context = null;
  };
  try {
    context = new Context();
    analyser = openAnalyser(context, stream);
  } catch {
    // Without Web Audio there is no level or end-of-speech detection; the
    // recording still ends via the stop button or the hard cap.
    return close;
  }

  const samples = new Float32Array(analyser.fftSize);
  let lastVoiceAt: number | null = null;
  let lastUpdateAt = 0;
  const tick = () => {
    frame = requestAnimationFrame(tick);
    const now = Date.now();
    if (now - lastUpdateAt < UPDATE_INTERVAL_MS) return;
    lastUpdateAt = now;
    analyser.getFloatTimeDomainData(samples);
    const loudness = rootMeanSquare(samples);
    onLevel(Math.min(1, loudness * LEVEL_GAIN));
    if (loudness > SPEECH_RMS) lastVoiceAt = now;
    if (lastVoiceAt !== null && now - lastVoiceAt >= SILENCE_MS) onSpeechEnd();
  };
  frame = requestAnimationFrame(tick);
  return close;
}
