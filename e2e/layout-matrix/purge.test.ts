import { describe, expect, it } from "vitest";
import { assertLocalSupabaseUrl } from "./purge";

describe("layout matrix purge guard", () => {
  it.each(["http://localhost:54321", "http://127.0.0.1:59621"])("accepts %s", (url) => {
    expect(assertLocalSupabaseUrl(url)).toBe(url);
  });

  it.each<string | undefined>([
    undefined,
    "https://abcdwxyz.supabase.co",
    "http://localhost.evil.com:54321",
    "http://127.0.0.1.nip.io:54321",
    "http://10.0.0.5:54321",
  ])("refuses %s", (url) => {
    expect(() => assertLocalSupabaseUrl(url)).toThrow();
  });
});
