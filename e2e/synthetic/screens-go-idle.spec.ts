import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures";
import { expectRpcIdle } from "../network-idle";

interface TopLevelScreen {
  name: string;
  path: string;
  ready: (page: Page) => Promise<void>;
}

const topLevelScreens: TopLevelScreen[] = [
  {
    name: "Home",
    path: "/app",
    ready: (page) =>
      expect(page.getByRole("button", { name: "Cobrar rápido" })).toBeVisible({ timeout: 15_000 }),
  },
  {
    name: "Conversations",
    path: "/app/conversations",
    ready: (page) =>
      expect(page.getByText("Dora Ociosa", { exact: true })).toBeVisible({ timeout: 15_000 }),
  },
  {
    name: "Groups",
    path: "/app/groups",
    ready: (page) =>
      expect(page.getByText("Grupo Ocioso", { exact: true })).toBeVisible({ timeout: 15_000 }),
  },
  {
    name: "Profile",
    path: "/app/profile",
    ready: (page) =>
      expect(page.getByRole("heading", { name: "Perfil", exact: true })).toBeVisible({ timeout: 15_000 }),
  },
];

test.describe("Top-level screens go idle", () => {
  for (const screen of topLevelScreens) {
    test(`${screen.name} stops calling the server once it has loaded`, async ({
      page,
      seed,
      loginAs,
    }) => {
      test.setTimeout(120_000);
      const viewer = await seed.createUser({ name: "Vera Ociosa" });
      const peer = await seed.createUser({ name: "Dora Ociosa" });
      const member = await seed.createUser({ name: "Gil Ocioso" });
      const inviter = await seed.createUser({ name: "Ivo Ocioso" });

      await seed.createGroup(viewer.id, [member.id], "Grupo Ocioso");

      const dm = await seed.createDmGroup(viewer, peer);
      await seed.createExpense(dm.id, viewer.id, [viewer.id, peer.id], {
        title: "Almoço ocioso",
        totalCents: 4000,
      });
      await seed.sendChatMessage(dm.id, viewer.id, "mensagem ociosa");

      await seed.createDmGroup(inviter, viewer, { autoAcceptCounterparty: false });

      await loginAs(viewer, { navigate: false });
      await page.goto(screen.path);
      await screen.ready(page);
      await expectRpcIdle(page);
    });
  }
});
