import { vi, type Mock } from "vitest";

/** A MediaStream lookalike whose tracks record stop() calls. */
export function createFakeStream(trackCount = 1): {
  stream: MediaStream;
  stops: Mock<() => void>[];
} {
  const stops: Mock<() => void>[] = [];
  const tracks = Array.from({ length: trackCount }, () => {
    const stop = vi.fn<() => void>();
    stops.push(stop);
    return { stop };
  });
  // happy-dom's srcObject setter requires a real MediaStream instance, so
  // the fake builds on it and shadows only the track accessors.
  const stream = new MediaStream();
  Object.defineProperty(stream, "getTracks", { value: () => tracks });
  Object.defineProperty(stream, "getVideoTracks", { value: () => tracks });
  Object.defineProperty(stream, "getAudioTracks", { value: () => [] });
  return { stream, stops };
}

export type GetUserMedia = (constraints: MediaStreamConstraints) => Promise<MediaStream>;

export function stubMediaDevices(getUserMedia: GetUserMedia): void {
  Object.defineProperty(window.navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia },
  });
}
