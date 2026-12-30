import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PhoneWaiting } from "./demo-waiting";
import { demoAt } from "./demos";

function Demo() {
  return <p>Mesa posta</p>;
}

async function pass(ms: number) {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

function placeAt(top: number) {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, top, 390, 700));
}

beforeEach(() => {
  vi.useFakeTimers();
  placeAt(0);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the place of a demo", () => {
  it("shows the wait until the demo arrives", async () => {
    let arrive: (demo: typeof Demo) => void = () => {};
    const Slot = demoAt(() => new Promise<typeof Demo>((resolve) => (arrive = resolve)), PhoneWaiting);
    render(<Slot />);
    await pass(200);
    expect(screen.getByRole("status", { name: "Carregando a demonstração" })).toBeInTheDocument();

    await act(async () => arrive(Demo));
    expect(screen.getByText("Mesa posta")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("keeps a lost download to itself and reloads only once the connection is back", async () => {
    const request = vi
      .fn<() => Promise<Response>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(new Response());
    vi.stubGlobal("fetch", request);
    const reload = vi.spyOn(window.location, "reload").mockReturnValue();
    const Slot = demoAt(() => Promise.reject(new Error("offline")), PhoneWaiting);
    render(
      <>
        <h2>Foto, marcou, Pix.</h2>
        <Slot />
      </>,
    );
    await pass(200);
    expect(screen.getByRole("alert")).toHaveTextContent("Não deu pra carregar a demonstração.");
    expect(screen.getByRole("heading", { name: "Foto, marcou, Pix." })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(screen.getByRole("status", { name: "Carregando a demonstração" })).toBeInTheDocument();
    await pass(0);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await pass(0);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("downloads nothing while the demo is far below", async () => {
    placeAt(5_000);
    const load = vi.fn<() => Promise<typeof Demo>>().mockResolvedValue(Demo);
    const Slot = demoAt(load, PhoneWaiting);
    render(<Slot />);
    await pass(1_000);
    expect(load).not.toHaveBeenCalled();
  });
});
