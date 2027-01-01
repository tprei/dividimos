import { beforeAll, describe, expect, it, vi } from "vitest";
import { resolveAuthProfile } from "@/account/server/signed-in-profile";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { createTestUsers, withPg, type TestUser } from "@/test/integration-helpers";
import { actAs } from "@/test/request-session";

vi.mock("next/headers", async () => (await import("@/test/request-session")).requestHeaders);

describe.skipIf(!isIntegrationTestReady)("resolveAuthProfile", () => {
  let user: TestUser;

  beforeAll(async () => {
    [user] = await createTestUsers(1);
  });

  it("resolves the signed-in profile", async () => {
    actAs(user);
    const result = await resolveAuthProfile();
    expect(result.kind).toBe("ok");
  });

  it("reports account_deleted once the tombstone is set", async () => {
    await withPg(async (pg) => {
      await pg.query("update users set deleted_at = now() where id = $1", [user.id]);
    });

    actAs(user);
    const result = await resolveAuthProfile();
    expect(result).toEqual({ kind: "account_deleted" });
  });
});
