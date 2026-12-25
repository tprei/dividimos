import { NextResponse } from "next/server";
import * as z from "zod/mini";
import { parseReceiptImage } from "@/expenses/server/read-receipt";
import { aiRoute } from "@/shared/backend/ai-route";
import { refusal } from "@/shared/backend/api-route";
import { detectImageMimeType } from "@/shared/device/image-format";
import { WireString } from "@/shared/kernel/wire";

export const runtime = "nodejs";
export const maxDuration = 15;

/** A compressed photo is well under this. */
const MAX_BODY_BYTES = 4 * 1024 * 1024;

const JsonBodySchema = z.object({ image: WireString.check(z.minLength(1)) });

type ReceiptImage = { base64: string; mimeType: string };

/**
 * The body readers buffer without a bound, so a declared length above the cap
 * is refused before the read. A missing header leaves the size check after the
 * read as the only gate.
 */
function refuseLargeImage(request: Request): Response | null {
  const header = request.headers.get("content-length");
  if (header === null) return null;
  const declared = Number(header);
  return Number.isInteger(declared) && declared >= 0 && declared <= MAX_BODY_BYTES ? null : tooLarge();
}

function tooLarge(): Response {
  return refusal("Imagem muito grande (max 4MB)", 413);
}

async function readImage(request: Request): Promise<ReceiptImage | Response> {
  const isForm = (request.headers.get("content-type") ?? "").includes("multipart/form-data");
  return isForm ? readFormImage(await request.formData()) : readJsonImage(await request.json());
}

async function readFormImage(form: FormData): Promise<ReceiptImage | Response> {
  const file = form.get("image");
  if (!(file instanceof File)) return refusal("Campo 'image' obrigatorio", 400);
  if (file.size > MAX_BODY_BYTES) return tooLarge();
  const bytes = new Uint8Array(await file.arrayBuffer());
  return withDetectedType(bytes, Buffer.from(bytes).toString("base64"));
}

function readJsonImage(raw: unknown): ReceiptImage | Response {
  const body = JsonBodySchema.safeParse(raw);
  if (!body.success) return refusal("Campo 'image' (base64) obrigatorio", 400);
  const bytes = Buffer.from(body.data.image, "base64");
  return bytes.length > MAX_BODY_BYTES ? tooLarge() : withDetectedType(bytes, body.data.image);
}

/** The model receives the type found in the bytes, never the one the caller claims. */
function withDetectedType(bytes: Uint8Array, base64: string): ReceiptImage | Response {
  const mimeType = detectImageMimeType(bytes);
  if (!mimeType) return refusal("Formato de imagem não suportado. Envie uma foto em JPG, PNG ou WEBP.", 415);
  return { base64, mimeType };
}

export const POST = aiRoute({
  name: "receipt/ocr",
  rateLimit: "receipt.ocr",
  notConfigured: "OCR nao configurado",
  refuseBeforeSpending: refuseLargeImage,
  readInput: readImage,
  answer: async ({ base64, mimeType }, apiKey) => NextResponse.json(await parseReceiptImage(base64, mimeType, apiKey)),
});
