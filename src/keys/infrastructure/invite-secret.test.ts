import { describe, expect, it } from "vitest";
import { toHex } from "@/shared/kernel/bytes";
import { credentialsFromInviteSecret, newInviteSecret } from "./invite-secret";

describe("invite secret", () => {
  // Computed outside this code. A link made by one version of the app is opened by another, so these never change.
  it.each([
    ["AAECAwQFBgcICQoLDA0ODw", "iaqcX6vybbCUibQhc3o5twtRhFdutujl7PmV44gI", "479f37d4d8c45f693b3dff2d2d45d7e679303779596b1eb5bce278335c0d4c2f"],
    ["_____________________w", "jb3htvH60n8mAZviPxjHJOmj_i6AHG_uaxVKV1ef", "a2e363cd496d2c32bd20362639a65a0e24baf22a89ca35abb4d483667f06f9bf"],
  ])("gives the same token and key for %s every time", async (secret, token, key) => {
    const credentials = await credentialsFromInviteSecret(secret);

    expect(credentials.token).toBe(token);
    expect(toHex(credentials.key)).toBe(key);
  });

  it("makes a new one of 22 characters for every link", () => {
    const secrets = Array.from({ length: 50 }, newInviteSecret);

    expect(new Set(secrets).size).toBe(50);
    for (const secret of secrets) expect(secret).toMatch(/^[\w-]{21}[AQgw]$/);
  });
});
