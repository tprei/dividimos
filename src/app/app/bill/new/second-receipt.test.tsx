import { render, screen, waitFor } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useDraftStore } from "@/expenses/application/draft-store";
import type * as ScanReceiptModule from "@/expenses/application/scan-receipt";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import { __resetAiConsentForTests, grantAiConsent } from "@/expenses/infrastructure/ai-consent";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { me } from "@/test/store-fixtures";
import NewBillPage from "./page";
import "@/expenses/ui/wizard/type-step";

const mocks = vi.hoisted(() => ({ createRoom: vi.fn(), scanReceipt: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/rooms/application/open-room", () => ({ createRoom: mocks.createRoom }));
vi.mock("@/expenses/application/scan-receipt", async (importOriginal) => ({
  ...(await importOriginal<typeof ScanReceiptModule>()),
  scanReceipt: mocks.scanReceipt,
}));
vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const receipt: ScannedReceipt = {
  merchant: "Bar do Tião",
  items: [{ description: "Chopp", quantity: 2, unitPriceCents: 1_290, totalCents: 2_580 }],
  serviceFeeBasisPoints: 0,
  fixedFeesCents: 0,
  totalCents: 2_580,
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.createRoom.mockRejectedValue(new RequestError("network"));
  mocks.scanReceipt.mockResolvedValue(receipt);
  useDraftStore.getState().reset();
  useAppStore.getState().reset();
  useAppStore.setState({ me, groups: {}, groupOrder: [], bootstrapStatus: "ready" });
  grantAiConsent(me.id);
});

afterEach(() => __resetAiConsentForTests());

async function press(user: UserEvent, name: string): Promise<void> {
  await user.click(await screen.findByRole("button", { name }));
}

async function scanAndLoseTheRoom(user: UserEvent, times: number): Promise<void> {
  await press(user, "Ler a nota");
  const input = await waitFor(() => {
    const field = document.querySelector<HTMLInputElement>('input[type="file"]');
    if (field === null) throw new Error("the scanner is not open");
    return field;
  });
  await user.upload(input, new File(["nota"], "nota.jpg", { type: "image/jpeg" }));
  await press(user, "Processar");
  await press(user, "Criar sala de divisão");
  await waitFor(() => expect(mocks.createRoom).toHaveBeenCalledTimes(times));
}

it("opens another room for the next receipt after the draft is kept over the first one", async () => {
  useDraftStore.getState().createExpense("Churrasco", "single_amount");
  useDraftStore.getState().updateExpense({ totalAmountInput: 18_600 });
  const user = userEvent.setup();
  render(<NewBillPage />);
  await scanAndLoseTheRoom(user, 1);
  await press(user, "Dividir manualmente");
  await press(user, "Manter rascunho");

  await scanAndLoseTheRoom(user, 2);

  const [[, first], [, second]] = mocks.createRoom.mock.calls;
  expect(first).toEqual(expect.any(String));
  expect(second).toEqual(expect.any(String));
  expect(second).not.toBe(first);
});
