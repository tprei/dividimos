import {
  ME_ID,
  OTHER_ID,
  cleanupMutationRace,
  resetMutationRace,
  sealPeerExpense,
  seedServer,
  setupMutationRaceKeys,
  startSession,
  uuid,
} from "@/test/encrypted-mutations-race-test-support";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { readGroup } from "@/groups/application/read-group";
import { currentEpochKey } from "@/keys/application/load-group-keys";
import { sealGroupPix } from "@/settlements/infrastructure/pix-key-format";
import { rpc } from "@/shared/backend/rpc";
import { toPgBytea } from "@/shared/kernel/bytes";
import { useAppStore } from "@/store/app-store";
import { DashboardContent } from "./dashboard-content";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/app",
}));

const PATIENCE = { timeout: 15_000 };

const enabled = (name: RegExp) => waitFor(() => {
  const button = screen.getByRole("button", { name });
  expect(button).toBeEnabled();
  return button;
}, PATIENCE);

async function answerWithPayee(groupId: string, name: string, pixKey: string): Promise<void> {
  const { key } = await currentEpochKey(groupId);
  const ct = toPgBytea(await sealGroupPix({
    groupId, userId: OTHER_ID, epoch: 1, key, pix: { v: 1, type: "random", key: pixKey },
  }));
  const answer = vi.mocked(rpc).getMockImplementation();
  if (answer === undefined) throw new Error("the server is not bound");
  vi.mocked(rpc).mockImplementation(async (fn, args, decode) => {
    if (fn !== "get_group_pix") {
      return answer(fn, args, (raw) => decode(JSON.parse(JSON.stringify(raw).replaceAll("Amigo", name))));
    }
    const decoded = decode({ epoch: 1, ct });
    if (!decoded.ok) throw new Error("invalid Pix fixture");
    return decoded.value;
  });
}

beforeAll(setupMutationRaceKeys);
beforeEach(resetMutationRace);
afterEach(cleanupMutationRace);

it("copies a code any bank can read when the friend's name has a curly apostrophe and an emoji", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { ...navigator, onLine: true, clipboard: { writeText } });
  const groupId = uuid(2, 1);
  const server = await seedServer({ groupId, expenseId: uuid(3, 1), memberIds: [OTHER_ID, ME_ID] });
  await sealPeerExpense({ server, expenseId: uuid(3, 2), totalCents: 6_168, authorId: OTHER_ID });
  await startSession(server);
  await answerWithPayee(groupId, "Caetano Sant’Anna 🌵", "0f1e2d3c-4b5a-6978-8976-a5b4c3d2e1f0");
  await readGroup(groupId);
  useAppStore.setState({ hydrated: true });
  render(<DashboardContent />);

  fireEvent.click(await enabled(/^Caetano.*, você deve R\$\s80,84/));
  fireEvent.click(await enabled(/^Pagar via Pix$/));
  fireEvent.click(await enabled(/^Copiar Pix de R\$\s80,84$/));

  await waitFor(() => expect(writeText).toHaveBeenCalledWith(
    "00020126580014br.gov.bcb.pix01360f1e2d3c-4b5a-6978-8976-a5b4c3d2e1f0520400005303986540580.845802BR"
    + "5916Caetano SantAnna6009SAO PAULO62070503***6304760D",
  ), PATIENCE);
});
