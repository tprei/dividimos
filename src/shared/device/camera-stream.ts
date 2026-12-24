/** Rear camera when available; the device falls back to whatever it offers. */
const CAPTURE_CONSTRAINTS: MediaStreamConstraints = {
  video: { facingMode: { ideal: "environment" } },
  audio: false,
};

export function openCameraStream(): Promise<MediaStream> {
  const mediaDevices = navigator.mediaDevices;
  if (mediaDevices && typeof mediaDevices.getUserMedia === "function") {
    return mediaDevices.getUserMedia(CAPTURE_CONSTRAINTS);
  }
  return Promise.reject(Object.assign(new Error("getUserMedia indisponível"), { name: "CameraUnavailableError" }));
}

export function stopStreamTracks(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}

export function playStream(video: HTMLVideoElement, stream: MediaStream): void {
  video.srcObject = stream;
  try {
    video.play()?.catch(() => {});
  } catch {
    // Autoplay refusal must not break the camera preview.
  }
}

/** Maps a getUserMedia failure to a PT-BR message with a next step. */
export function describeCameraError(cause: unknown): string {
  const name = cause instanceof Error ? cause.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Permita o acesso à câmera para tirar uma foto.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "Nenhuma câmera foi encontrada neste aparelho.";
  }
  if (name === "NotReadableError") {
    return "A câmera está em uso por outro aplicativo.";
  }
  if (name === "CameraUnavailableError") {
    return "A câmera não está disponível nesta conexão. Escolha uma foto da galeria ou abra o app em https.";
  }
  return "Não foi possível abrir a câmera.";
}

/** The current video frame as a JPEG, or null when the browser cannot make one. */
export function captureFrame(video: HTMLVideoElement, fileName: string): Promise<File | null> {
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext("2d");
  if (!context) return Promise.resolve(null);
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => {
    canvas.toBlob(
      (blob) => resolve(blob && new File([blob], fileName, { type: "image/jpeg" })),
      "image/jpeg",
      0.92,
    );
  });
}
