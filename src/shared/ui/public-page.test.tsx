import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ExcluirContaPage from "@/app/excluir-conta/page";
import SuportePage from "@/app/suporte/page";

const router = vi.hoisted(() => ({ back: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const openWithHistory = (entries: number) => vi.spyOn(window.history, "length", "get").mockReturnValue(entries);
const goBack = () => userEvent.click(screen.getByRole("button", { name: "Voltar" }));

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("returns to the screen that opened it", async () => {
  openWithHistory(2);
  render(<SuportePage />);
  await goBack();

  expect(router.back).toHaveBeenCalledOnce();
  expect(router.push).not.toHaveBeenCalled();
});

it("goes home when a link opened it in a new tab", async () => {
  openWithHistory(1);
  render(<SuportePage />);
  await goBack();

  expect(router.push).toHaveBeenCalledExactlyOnceWith("/");
  expect(router.back).not.toHaveBeenCalled();
});

it("goes home when the only other pages in the tab are ahead of it", async () => {
  openWithHistory(2);
  vi.stubGlobal("navigation", { canGoBack: false });
  render(<SuportePage />);
  await goBack();

  expect(router.push).toHaveBeenCalledExactlyOnceWith("/");
  expect(router.back).not.toHaveBeenCalled();
});

it("never returns to the account that was just deleted", async () => {
  openWithHistory(5);
  render(await ExcluirContaPage({ searchParams: Promise.resolve({ excluida: "1" }) }));
  await goBack();

  expect(router.push).toHaveBeenCalledExactlyOnceWith("/auth");
  expect(router.back).not.toHaveBeenCalled();
});
