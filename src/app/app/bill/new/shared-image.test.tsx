import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDraftStore } from "@/expenses/application/draft-store";
import { ReceiptInvalidError } from "@/expenses/application/scan-receipt";
import type * as ScanReceiptModule from "@/expenses/application/scan-receipt";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import { __resetAiConsentForTests, grantAiConsent } from "@/expenses/infrastructure/ai-consent";
import { useAppStore } from "@/store/app-store";
import { pngFile, shareImage } from "@/test/shared-image";
import { me } from "@/test/store-fixtures";
import NewBillPage from "./page";
import "@/expenses/ui/wizard/type-step";

const mocks = vi.hoisted(() => ({
  back: vi.fn(),
  push: vi.fn(),
  scanReceipt: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, replace: vi.fn(), back: mocks.back }),
  useSearchParams: () => new URLSearchParams("shared=true"),
}));
vi.mock("@/expenses/application/scan-receipt", async (importOriginal) => ({
  ...(await importOriginal<typeof ScanReceiptModule>()),
  scanReceipt: mocks.scanReceipt,
}));
vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const order: ScannedReceipt = {
  merchant: "Cantina da Praça",
  items: [{ description: "Lasanha", quantity: 1, unitPriceCents: 4_500, totalCents: 4_500 }],
  printedSubtotalCents: 0,
  adjustments: [],
  totalCents: 4_500,
};

const button = (name: string | RegExp) => screen.findByRole("button", { name });
const cameraOrGallery = () => document.querySelector('video, input[type="file"][capture]');

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.scanReceipt.mockResolvedValue(order);
  useDraftStore.getState().reset();
  useAppStore.getState().reset();
  useAppStore.setState({ me, groups: {}, groupOrder: [], bootstrapStatus: "ready" });
  Object.defineProperty(window, "navigation", { configurable: true, value: { canGoBack: true } });
});

afterEach(() => {
  __resetAiConsentForTests();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, "navigation");
});

describe("a bill from an image shared by another app", () => {
  it("is read right away, without the camera, and the image is dropped when the bill has its items", async () => {
    grantAiConsent(me.id);
    const device = shareImage(pngFile());
    const user = userEvent.setup();
    render(<NewBillPage />);

    expect(await screen.findByDisplayValue("Cantina da Praça")).toBeInTheDocument();
    expect(await mocks.scanReceipt.mock.calls[0][0].text()).toBe("image");
    expect(cameraOrGallery()).toBeNull();
    expect(device.kept()).toBe(true);

    await user.click(await button("Dividir manualmente"));

    await waitFor(() => expect(device.kept()).toBe(false));
    expect(useDraftStore.getState().items.map((item) => item.description)).toEqual(["Lasanha"]);
  });

  it("is only sent to be read after the person allows it", async () => {
    shareImage(pngFile());
    const user = userEvent.setup();
    render(<NewBillPage />);

    const allow = await button(/^Permitir/);
    expect(mocks.scanReceipt).not.toHaveBeenCalled();
    await user.click(allow);

    expect(await screen.findByDisplayValue("Cantina da Praça")).toBeInTheDocument();
    expect(mocks.scanReceipt).toHaveBeenCalledOnce();
  });

  it("goes back to where it came from while it is being read, and stops the reading", async () => {
    grantAiConsent(me.id);
    const device = shareImage(pngFile());
    mocks.scanReceipt.mockReturnValue(Promise.withResolvers<ScannedReceipt>().promise);
    const user = userEvent.setup();
    const page = render(<NewBillPage />);

    await screen.findByText("Lendo a nota…");
    await user.click(await button("Voltar"));

    expect(mocks.back).toHaveBeenCalledOnce();
    expect(device.kept()).toBe(true);
    page.unmount();
    expect(mocks.scanReceipt.mock.calls[0][1].aborted).toBe(true);
  });

  it("shows the image again when it cannot be read", async () => {
    grantAiConsent(me.id);
    shareImage(pngFile());
    mocks.scanReceipt.mockRejectedValue(new ReceiptInvalidError());
    render(<NewBillPage />);

    expect(await screen.findByText("Não deu pra ler a nota")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Foto da nota fiscal" })).toHaveAttribute(
      "src",
      expect.stringMatching(/^blob:/),
    );
  });

  it("opens an empty bill when the image is no longer there", async () => {
    grantAiConsent(me.id);
    shareImage(null);
    render(<NewBillPage />);

    expect(await screen.findByRole("textbox", { name: "Nome da conta" })).toBeInTheDocument();
    expect(mocks.scanReceipt).not.toHaveBeenCalled();
  });
});
