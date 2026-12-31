import { afterEach, describe, expect, it, vi } from "vitest";
import { parseVoiceExpenseCommand, transcribeVoiceAudio } from "./capture-voice";
import type { SpokenExpense } from "../domain/parsed-expense";
import { spokenExpense } from "@/test/receipt-fixtures";
import { jsonResponse } from "./json-response-test-support";

const result: SpokenExpense = spokenExpense({
  title: "Uber",
  amountCents: 2500,
  participants: [{ spokenName: "João", matchedHandle: "joao", confidence: "high" }],
});

describe("parseVoiceExpenseCommand", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("POSTs the trimmed transcript and members and returns the parsed result", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(result));
    vi.stubGlobal("fetch", fetchMock);

    const members = [{ handle: "joao", name: "João Silva" }];
    await expect(parseVoiceExpenseCommand({ text: "uber com João 25 reais", members })).resolves.toEqual(result);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/voice/parse");
    expect(init).toMatchObject({
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    expect(JSON.parse(init!.body as string)).toEqual({
      text: "uber com João 25 reais",
      members,
    });
  });

  it("throws the route's message on a refusal", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ error: "Texto muito curto" }, 400)));

    await expect(parseVoiceExpenseCommand({ text: "oi" })).rejects.toThrow("Texto muito curto");
  });

  it("falls back to the fixed message when the refusal body is unreadable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("Server Error", { status: 500 })));

    await expect(parseVoiceExpenseCommand({ text: "oi" })).rejects.toThrow("Erro ao processar comando de voz");
  });

  it("throws RequestError(network) when offline", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));

    await expect(parseVoiceExpenseCommand({ text: "oi" })).rejects.toMatchObject({ code: "network" });
  });
});

describe("transcribeVoiceAudio", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("POSTs the blob as multipart form data and returns the transcript", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ transcript: "Uber com João 25 reais" }));
    vi.stubGlobal("fetch", fetchMock);

    const controller = new AbortController();
    const blob = new Blob(["audio-bytes"], { type: "audio/mp4" });
    await expect(transcribeVoiceAudio(blob, controller.signal)).resolves.toBe("Uber com João 25 reais");

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/voice/transcribe");
    expect(init).toMatchObject({ method: "POST", signal: controller.signal });
    const form = init!.body as FormData;
    expect(form.get("audio")).toBeInstanceOf(Blob);
  });

  it("throws the route's message on a refusal", async () => {
    const refusal = jsonResponse({ error: "Não ouvi nada. Tente de novo." }, 422);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(refusal));

    await expect(transcribeVoiceAudio(new Blob(["x"]), new AbortController().signal)).rejects.toThrow(
      "Não ouvi nada. Tente de novo.",
    );
  });

  it("falls back to the fixed message when the refusal body is unreadable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("Server Error", { status: 500 })));

    await expect(transcribeVoiceAudio(new Blob(["x"]), new AbortController().signal)).rejects.toThrow(
      "Não foi possível transcrever o áudio",
    );
  });

  it("throws RequestError(network) when offline", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));

    await expect(transcribeVoiceAudio(new Blob(["x"]), new AbortController().signal)).rejects.toMatchObject({
      code: "network",
    });
  });

  it("lets an aborted request pass through as AbortError", async () => {
    const abort = new DOMException("aborted", "AbortError");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(abort));

    await expect(transcribeVoiceAudio(new Blob(["x"]), new AbortController().signal)).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it("throws RequestError(invalid_wire) when the transcript is missing", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ nope: true })));

    await expect(transcribeVoiceAudio(new Blob(["x"]), new AbortController().signal)).rejects.toMatchObject({
      code: "invalid_wire",
    });
  });
});
