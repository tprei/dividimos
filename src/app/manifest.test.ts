import { describe, it, expect } from "vitest";
import manifest from "./manifest";

describe("manifest", () => {
  it("returns a valid PWA manifest with required fields", () => {
    const m = manifest();

    expect(m.short_name).toBe("Dividimos");
    expect(m.start_url).toBe("/app");
    expect(m.display).toBe("fullscreen");
  });

  it("includes id field for Android installability", () => {
    const m = manifest();

    expect(m.id).toBe("ai.dividimos.app");
  });

  it("offers itself for images only, through a post that stays inside the app", () => {
    expect(manifest().share_target).toEqual({
      action: "/app/share/receive",
      method: "post",
      enctype: "multipart/form-data",
      params: { files: [{ name: "image", accept: ["image/*"] }] },
    });
  });

  it("includes maskable icons for adaptive icon support", () => {
    const m = manifest();
    const maskable = m.icons?.filter((i) => i.purpose === "maskable");

    expect(maskable).toBeDefined();
    expect(maskable!.length).toBeGreaterThanOrEqual(1);
  });
});
