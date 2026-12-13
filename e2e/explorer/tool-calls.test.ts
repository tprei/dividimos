import { describe, expect, it } from "vitest";
import { parseToolCall } from "./tool-calls";

function decode(name: string, args: Record<string, unknown>) {
  return parseToolCall(name, JSON.stringify(args));
}

describe("explorer tool arguments", () => {
  it.each(["/", "/app", "/app/groups/029abc?view=info", "/app/settings/"])(
    "accepts the app path %s",
    (path) => expect(decode("goto", { path })).toEqual({ name: "goto", path }),
  );

  it.each([
    "https://dividimos.com.br/app",
    "//elsewhere.test/app",
    "app/settings",
    "/api/receipt/ocr",
    "/apple",
    "/app/..",
    "/app/../api",
    "/app/./settings",
    "/app/%2e%2e/api",
    "/app\\../api",
    " /app",
    "/\t/app",
  ])("rejects the path %s", (path) => expect(decode("goto", { path })).toBeNull());

  it("rejects unknown tools, unknown fields and values outside the schema", () => {
    expect(decode("upload", { target: "Foto" })).toBeNull();
    expect(decode("snapshot", { selector: "body" })).toBeNull();
    expect(decode("press", { key: "Control+L" })).toBeNull();
    expect(decode("click", { target: "Editar", role: "dialog" })).toBeNull();
    expect(parseToolCall("click", "{")).toBeNull();
    expect(parseToolCall("click", "[]")).toBeNull();
  });

  it("treats empty arguments as no arguments", () => {
    expect(parseToolCall("snapshot", "")).toEqual({ name: "snapshot" });
  });

  it("allows clearing a field but rejects oversized targets and text", () => {
    expect(decode("fill", { target: "Descrição", text: "" })).toEqual({
      name: "fill",
      target: "Descrição",
      text: "",
    });
    expect(decode("click", { target: "x".repeat(161) })).toBeNull();
    expect(decode("fill", { target: "Descrição", text: "x".repeat(501) })).toBeNull();
    expect(parseToolCall("fill", JSON.stringify({ target: "Descrição", text: "x".repeat(5_000) }))).toBeNull();
  });

  it("requires every field and a known severity for a finding", () => {
    const finding = {
      title: "Despesa não aparece",
      steps: "1. Abra o grupo\n2. Salve uma despesa de R$ 30,00",
      expected: "A despesa aparece no histórico",
      actual: "O histórico continua vazio",
      severity: "high",
    };
    expect(decode("report_issue", finding)).toEqual({ name: "report_issue", finding });
    expect(decode("report_issue", { ...finding, actual: " " })).toBeNull();
    expect(decode("report_issue", { ...finding, severity: "critical" })).toBeNull();
    expect(decode("report_issue", { ...finding, steps: "x".repeat(601) })).toBeNull();
  });
});
