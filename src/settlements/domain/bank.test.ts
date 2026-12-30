import { readdirSync } from "node:fs";
import { basename } from "node:path";
import { describe, expect, it } from "vitest";
import { BANKS } from "./bank";

describe("bank icon assets", () => {
  it("has one icon for every bank and none left over", () => {
    const icons = readdirSync(new URL("../../../public/images/banks/", import.meta.url)).map((file) =>
      basename(file, ".webp"),
    );

    expect(icons.sort()).toEqual(BANKS.map(({ id }) => id).sort());
  });
});
