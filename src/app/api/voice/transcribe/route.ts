import { NextResponse } from "next/server";
import { transcribeVoiceAudio } from "@/expenses/server/transcribe-audio";
import { aiRoute } from "@/shared/backend/ai-route";
import { refusal } from "@/shared/backend/api-route";

export const runtime = "nodejs";
export const maxDuration = 15;

const MAX_AUDIO_BYTES = 2 * 1024 * 1024;
/** Multipart framing (boundary and part headers) allowed on top of the audio. */
const MAX_MULTIPART_OVERHEAD_BYTES = 64 * 1024;
const MAX_MULTIPART_BYTES = MAX_AUDIO_BYTES + MAX_MULTIPART_OVERHEAD_BYTES;

const ALLOWED_AUDIO_TYPES: ReadonlySet<string> = new Set([
  "audio/mp4",
  "audio/webm",
  "audio/ogg",
  "audio/mpeg",
  "audio/aac",
  "audio/wav",
  "audio/x-m4a",
]);

type Recording = { audio: File; mimeType: string };

function tooLarge(): Response {
  return refusal("Áudio muito grande (max 2 MB)", 413);
}

/**
 * The multipart parser buffers the body without a bound, so the declared
 * length gates the read. A missing or unreadable length is refused.
 */
function declaresAllowedLength(request: Request): boolean {
  const header = request.headers.get("content-length");
  const declared = header === null ? Number.NaN : Number(header);
  return Number.isInteger(declared) && declared >= 0 && declared <= MAX_MULTIPART_BYTES;
}

async function readRecording(request: Request): Promise<Recording | Response> {
  if (!declaresAllowedLength(request)) return tooLarge();

  let audio: FormDataEntryValue | null;
  try {
    audio = (await request.formData()).get("audio");
  } catch {
    return refusal("Corpo da requisição inválido", 400);
  }
  if (!(audio instanceof File)) return refusal("Campo 'audio' obrigatório", 400);

  // Browsers append codec parameters ("audio/mp4;codecs=..."), so only the base type counts.
  const mimeType = audio.type.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!ALLOWED_AUDIO_TYPES.has(mimeType)) return refusal("Formato de áudio não suportado", 415);
  if (audio.size > MAX_AUDIO_BYTES) return tooLarge();
  return { audio, mimeType };
}

export const POST = aiRoute({
  name: "voice/transcribe",
  rateLimit: "voice.transcribe",
  notConfigured: "Transcrição de voz não configurada",
  readInput: readRecording,
  answer: async ({ audio, mimeType }, apiKey) => {
    const audioBase64 = Buffer.from(await audio.arrayBuffer()).toString("base64");
    const transcript = (await transcribeVoiceAudio({ audioBase64, mimeType, apiKey })).trim();
    return transcript ? NextResponse.json({ transcript }) : refusal("Não ouvi nada. Tente de novo.", 422);
  },
});
