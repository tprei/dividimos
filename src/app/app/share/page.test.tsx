import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "@/store/app-store";
import { pngFile, shareImage } from "@/test/shared-image";
import { me } from "@/test/store-fixtures";
import SharePage from "./page";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const button = (name: string | RegExp) => screen.findByRole("button", { name });

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/app/share");
  useAppStore.getState().reset();
  useAppStore.setState({ me, hydrated: true, bootstrapStatus: "ready" });
});

afterEach(() => vi.unstubAllGlobals());

describe("the image another app shared", () => {
  it("is asked about before anything is done with it", async () => {
    const answer = Promise.withResolvers<Response | undefined>();
    vi.stubGlobal("caches", { match: () => answer.promise, delete: vi.fn() });
    render(<SharePage />);

    expect(screen.getByRole("status", { name: "Carregando" })).toBeInTheDocument();
    expect(screen.queryByText("Uma conta")).not.toBeInTheDocument();
    answer.resolve(new Response(pngFile(), { headers: { "X-Shared-At": String(Date.now()) } }));

    expect(await button(/^Uma conta/)).toBeEnabled();
    expect(screen.getByRole("img", { name: "Imagem que você compartilhou" })).toHaveAttribute("src", expect.stringMatching(/^blob:/));
  });

  it("goes to the bill and stays on the device for the way back", async () => {
    const device = shareImage(pngFile());
    const user = userEvent.setup();
    render(<SharePage />);

    await user.click(await button(/^Uma conta/));

    expect(router.push).toHaveBeenCalledExactlyOnceWith("/app/bill/new?shared=true");
    expect(device.kept()).toBe(true);
  });
});

describe("leaving the shared image", () => {
  it("forgets the image", async () => {
    const device = shareImage(pngFile());
    const user = userEvent.setup();
    render(<SharePage />);

    await button(/^Uma conta/);
    await user.click(await button("Fechar"));

    expect(router.replace).toHaveBeenCalledExactlyOnceWith("/app");
    await waitFor(() => expect(device.kept()).toBe(false));
  });

  it("forgets it even before it opens", async () => {
    const device = shareImage(pngFile());
    useAppStore.setState({ me: null });
    const user = userEvent.setup();
    render(<SharePage />);

    expect(screen.getByRole("status", { name: "Carregando" })).toBeInTheDocument();
    await user.click(await button("Fechar"));

    expect(router.replace).toHaveBeenCalledExactlyOnceWith("/app");
    await waitFor(() => expect(device.kept()).toBe(false));
  });

  it("goes home when the image is no longer there", async () => {
    shareImage(null);
    render(<SharePage />);

    await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith("/app"));
    expect(screen.queryByText("A imagem não chegou")).not.toBeInTheDocument();
  });

  it("says when an image was shared and did not arrive", async () => {
    window.history.replaceState(null, "", "/app/share?lost=1");
    shareImage(null);
    const user = userEvent.setup();
    render(<SharePage />);

    expect(screen.getByRole("heading", { name: "A imagem não chegou" })).toBeInTheDocument();
    await user.click(await button("Ir pro início"));
    expect(router.replace).toHaveBeenCalledExactlyOnceWith("/app");
  });

  it("says when the file is not a picture the phone can show, and how many images came", async () => {
    window.history.replaceState(null, "", "/app/share?images=3");
    shareImage(pngFile());
    render(<SharePage />);

    expect(await screen.findByText("Você mandou 3 imagens. Só a primeira abriu.")).toBeInTheDocument();
    fireEvent.error(screen.getByRole("img", { name: "Imagem que você compartilhou" }));

    expect(await screen.findByRole("heading", { name: "Não deu pra abrir essa imagem" })).toBeInTheDocument();
  });
});
