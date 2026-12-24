import { describe, expect, it } from "vitest";
import { buildNativeWhatsAppLink, buildWhatsAppOpenUrl } from "@/shared/device/whatsapp-link";

const MESSAGE = `Entre no grupo "Viagem & cia" no Dividimos!\nhttps://www.dividimos.ai/join/tok123#${"A".repeat(43)}`;

describe("buildNativeWhatsAppLink", () => {
  it("encodes the message once, so WhatsApp reads back the exact link and its key", () => {
    const link = buildNativeWhatsAppLink(MESSAGE);

    expect(link.startsWith("whatsapp://send?text=")).toBe(true);
    expect(new URL(link).searchParams.get("text")).toBe(MESSAGE);
    expect(new URL(link).searchParams.has("phone")).toBe(false);
  });

  it("puts only the phone's digits into the scheme", () => {
    const link = buildNativeWhatsAppLink(MESSAGE, "+55 (11) 99999-8888&text=oi");

    expect(link.startsWith("whatsapp://send?phone=5511999998888&text=")).toBe(true);
    expect(new URL(link).searchParams.getAll("text")).toEqual([MESSAGE]);
  });
});

describe("buildWhatsAppOpenUrl", () => {
  it("opens WhatsApp with nothing but the phone's digits in the URL", () => {
    expect(buildWhatsAppOpenUrl()).toBe("https://wa.me/");
    expect(buildWhatsAppOpenUrl("+55 (11) 99999-8888?text=oi#chave")).toBe("https://wa.me/5511999998888");
  });
});
