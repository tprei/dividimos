import { describe, expect, it } from "vitest";
import { RequestError } from "@/shared/kernel/request-error";
import {
  type BoundReportNotification,
  formatReportNotification,
  isReportReason,
  isReportUuid,
  parseBoundReportInput,
} from "@/conversations/domain/report";

const UUID = "6f1a2b3c-4d5e-4f60-8a71-9b0c1d2e3f40";

function notification(overrides: Partial<BoundReportNotification> = {}): BoundReportNotification {
  return {
    report_id: UUID,
    reason: "assedio",
    details: null,
    message_snapshot: null,
    reporter_handle: "ana",
    target_handle: "bruno",
    group_id: null,
    ...overrides,
  };
}

describe("report guards", () => {
  it("accepts known reasons and uuid-shaped ids only", () => {
    expect(isReportReason("assedio")).toBe(true);
    expect(isReportReason("nao-existe")).toBe(false);
    expect(isReportUuid(UUID)).toBe(true);
    expect(isReportUuid("nao")).toBe(false);
  });
});

describe("parseBoundReportInput", () => {
  const PERSON = { targetUserId: UUID, messageId: null, reason: "outro", details: null, evidence: null };
  const MESSAGE_ID = "a0cb00c9-4134-423c-bc91-82ae4d7f297b";
  const SALT = "A".repeat(43);
  const MESSAGE = { ...PERSON, messageId: MESSAGE_ID, evidence: { text: "oi", salt: SALT } };

  it("rejects non-objects, arrays, and null payloads", () => {
    for (const value of [null, 42, "denúncia", [], true]) {
      expect(() => parseBoundReportInput(value))
        .toThrow(expect.objectContaining({ code: "invalid_argument" }));
    }
  });

  it("rejects invalid uuids, categories, and detail types", () => {
    for (const bad of [
      { ...PERSON, targetUserId: "nao-e-um-uuid" },
      { ...PERSON, reason: "spamzao" },
      { ...PERSON, reason: 42 },
      { ...PERSON, messageId: "curto" },
      { ...PERSON, details: 42 },
      { ...PERSON, details: true },
      { ...PERSON, details: "\u0000esconde um nulo" },
      { ...PERSON, details: "quebra\r\nwindows" },
    ]) {
      expect(() => parseBoundReportInput(bad)).toThrow(RequestError);
    }
    expect(parseBoundReportInput({ ...PERSON, details: "linha\nnova e\ttabulada" }).details)
      .toBe("linha\nnova e\ttabulada");
  });

  it("requires explicit null message fields for a person report", () => {
    expect(parseBoundReportInput(PERSON)).toEqual(PERSON);
    expect(() => parseBoundReportInput({ ...PERSON, evidence: MESSAGE.evidence })).toThrow(RequestError);
    expect(() => parseBoundReportInput({ ...PERSON, messageId: MESSAGE_ID })).toThrow(RequestError);
    expect(() => parseBoundReportInput({ ...PERSON, messageId: undefined })).toThrow(RequestError);
    expect(() => parseBoundReportInput({ ...MESSAGE, evidence: undefined })).toThrow(RequestError);
  });

  it("requires every own key and rejects extras at both levels", () => {
    for (const key of Object.keys(MESSAGE)) {
      const missing: Record<string, unknown> = { ...MESSAGE };
      delete missing[key];
      expect(() => parseBoundReportInput(missing)).toThrow(RequestError);
    }
    const { messageId, ...withoutMessageId } = MESSAGE;
    const inheritedMessageId: unknown = Object.assign(Object.create({ messageId }), withoutMessageId);
    for (const bad of [
      null,
      [MESSAGE],
      inheritedMessageId,
      { ...MESSAGE, messageSnapshot: "forged" },
      { ...MESSAGE, details: undefined },
      { ...MESSAGE, targetUserId: UUID.toUpperCase() },
      { ...MESSAGE, messageId: MESSAGE_ID.toUpperCase() },
      { ...MESSAGE, reason: "constructor" },
      { ...MESSAGE, evidence: ["oi", SALT] },
      { ...MESSAGE, evidence: { text: "oi" } },
      { ...MESSAGE, evidence: { salt: SALT } },
      { ...MESSAGE, evidence: { ...MESSAGE.evidence, v: 1 } },
    ]) {
      expect(() => parseBoundReportInput(bad)).toThrow(RequestError);
    }
  });

  it.each([" ", "\uFEFF\t e\u0301\r\n ", "😀".repeat(2000)])("preserves and freezes exact evidence (%j)", (text) => {
    const raw = { ...MESSAGE, details: "  nota  ", evidence: { text, salt: SALT } };
    const parsed = parseBoundReportInput(raw);
    raw.details = "changed";
    raw.evidence.text = "changed";
    expect(parsed).toEqual({ ...MESSAGE, details: "nota", evidence: { text, salt: SALT } });
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed.evidence)).toBe(true);
  });

  it("rejects text outside chat's scalar bounds and invalid Unicode", () => {
    for (const text of ["", "😀".repeat(2001), "a\0b", "\ud800x", "x\udfff", false]) {
      expect(() => parseBoundReportInput({ ...MESSAGE, evidence: { text, salt: SALT } }))
        .toThrow(expect.objectContaining({ code: "invalid_argument" }));
    }
  });

  it("requires canonical unpadded base64url for exactly 32 salt bytes", () => {
    for (const salt of [
      "A".repeat(42), "A".repeat(44), `${SALT}=`, `${SALT.slice(1)}B`, `+${SALT.slice(1)}`, null,
    ]) {
      expect(() => parseBoundReportInput({ ...MESSAGE, evidence: { text: "oi", salt } }))
        .toThrow(expect.objectContaining({ code: "invalid_argument" }));
    }
  });

  it("keeps current normalized details bounds and rejects lone surrogates", () => {
    const details = "😀".repeat(1000);
    expect(parseBoundReportInput({ ...PERSON, details: `\t${details}\n` }).details).toBe(details);
    expect(parseBoundReportInput({ ...PERSON, details: "  \t\n" }).details).toBeNull();
    for (const bad of [`${details}😀`, "no\0ta", "no\rta", "no\ud800ta", 1000]) {
      expect(() => parseBoundReportInput({ ...PERSON, details: bad })).toThrow(RequestError);
    }
  });
});

describe("formatReportNotification", () => {
  it("keeps markup-like evidence as plain data", () => {
    const text = formatReportNotification(
      notification({
        details: "<b>negrito</b> e *itálico* em <i>HTML</i>",
      }),
    );
    const detailsLine = text.split("\n").find((line) => line.startsWith("Detalhes:"));
    expect(detailsLine).toBe("Detalhes: <b>negrito</b> e *itálico* em <i>HTML</i>");
  });

  it("sends handles without the mention-forming @ prefix", () => {
    const text = formatReportNotification(notification());
    expect(text).toContain("Quem denunciou: ana");
    expect(text).toContain("Pessoa denunciada: bruno");
    expect(text).not.toContain("@ana");
    expect(text).not.toContain("@bruno");
  });

  it("collapses newlines, control, and bidi injection in evidence", () => {
    const text = formatReportNotification(
      notification({
        details: "linha1\nlinha2\u202Ereversed\u0000fim",
        message_snapshot: "parágrafo\r\ncom\rquebra\u200Fmark",
      }),
    );
    expect(text).not.toMatch(/linha1\nlinha2/);
    expect(text).not.toContain("\u202E");
    expect(text).not.toContain("\u0000");
    expect(text).not.toContain("\u200F");
    expect(text).toContain("linha1 linha2 reversed fim");
  });

  it("truncates emoji evidence without half-surrogates", () => {
    const snapshot = "😀".repeat(600);
    const text = formatReportNotification(notification({ message_snapshot: snapshot }));
    const messageLine = text.split("\n").find((line) => line.startsWith("Mensagem:"));
    expect(messageLine).toBeDefined();
    const preview = messageLine!.slice("Mensagem: ".length);
    expect(preview.endsWith("…")).toBe(true);
    for (const char of Array.from(preview)) {
      expect(char).not.toMatch(/[\uD800-\uDBFF]$/);
    }
    expect(Array.from(preview.slice(0, -1)).length).toBeLessThanOrEqual(500);
  });

  it("bounds maximum output below the Telegram 4096 limit", () => {
    const text = formatReportNotification(
      notification({
        reporter_handle: "r".repeat(400),
        target_handle: "t".repeat(400),
        group_id: "g".repeat(5000),
        message_snapshot: "m".repeat(5000),
        details: "d".repeat(5000),
      }),
    );
    expect(text.length).toBeLessThan(4096);
  });

  it("distinguishes null evidence without inventing text", () => {
    const text = formatReportNotification(notification());
    expect(text).toContain("Grupo: Sem grupo disponível");
    expect(text).toContain("Mensagem: Sem texto disponível");
    expect(text).toContain("Detalhes: Não informados");
    expect(text).toContain(`Denúncia Dividimos: ${UUID}`);
  });

  it("shows the group id in place of a group name", () => {
    const text = formatReportNotification(notification({ group_id: UUID }));
    expect(text).toContain(`Grupo: ${UUID}`);
    expect(text).not.toContain("Sem grupo disponível");
  });
});
