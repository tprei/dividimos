// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { RequestError } from "@/shared/kernel/request-error";
import { reportContent } from "@/conversations/application/report-content";
import type { BoundReportInput } from "@/conversations/domain/report";

const UUID = "6f1a2b3c-4d5e-4f60-8a71-9b0c1d2e3f40";
const SALT = "A".repeat(43);
const input: BoundReportInput = {
  targetUserId: UUID,
  messageId: null,
  evidence: null,
  reason: "assedio",
  details: null,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("reportContent", () => {
  it("returns the report id and delivered flag from a valid response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ reportId: UUID, delivered: true }), { status: 200 })),
    );
    await expect(reportContent(input)).resolves.toEqual({
      reportId: UUID,
      delivered: true,
    });
  });

  it("maps a non-JSON error response to invalid_wire", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html>gateway timeout</html>", { status: 504 })));
    const error = await reportContent(input).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RequestError);
    expect(error).toMatchObject({ code: "invalid_wire" });
  });

  it("passes the server error code through as a RequestError", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ error: { code: "not_a_member", message: "Você não faz parte desse grupo." } }),
            { status: 403 },
          ),
        ),
    );
    const error = await reportContent(input).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RequestError);
    expect(error).toMatchObject({ code: "not_a_member" });
  });

  it("maps a fetch transport failure to network", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("connection refused")));
    const error = await reportContent(input).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RequestError);
    expect(error).toMatchObject({ code: "network" });
  });

  it("marks a transport failure that outlived a page leave as abandoned", async () => {
    const response = Promise.withResolvers<Response>();
    vi.stubGlobal("fetch", vi.fn().mockReturnValue(response.promise));

    const outcome = reportContent(input).catch((error: unknown) => error);
    window.dispatchEvent(new Event("pagehide"));
    response.reject(new TypeError("Failed to fetch"));

    expect(await outcome).toMatchObject({ name: "RequestError", code: "network", abandoned: true });
  });

  it("rejects a malformed success payload as invalid_wire", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ reportId: "não-é-um-uuid", delivered: true }), { status: 200 }),
        ),
    );
    const error = await reportContent(input).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RequestError);
    expect(error).toMatchObject({ code: "invalid_wire" });
  });

  it("posts the bound report body with message evidence", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ reportId: UUID, delivered: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await reportContent({
      targetUserId: UUID,
      messageId: UUID,
      evidence: { text: "oi", salt: SALT },
      reason: "assedio",
      details: "  detalhes  ",
    });
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      targetUserId: UUID,
      messageId: UUID,
      evidence: { text: "oi", salt: SALT },
      reason: "assedio",
      details: "detalhes",
    });
  });

  it("posts the profile report body with null message fields", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ reportId: UUID, delivered: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await reportContent(input);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      targetUserId: UUID,
      messageId: null,
      evidence: null,
      reason: "assedio",
      details: null,
    });
  });
});
