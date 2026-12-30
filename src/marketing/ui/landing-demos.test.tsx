import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RoomDemo as RoomDemoSlot } from "./demos";
import { InviteDemo } from "./invite-demo";
import { KeyDemo } from "./key-demo";
import { RoomDemo } from "./room-demo";
import { SpokenBillDemo } from "./spoken-bill-demo";

function preferReducedMotion(reduced: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: reduced && query.includes("reduce"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

async function pass(ms: number) {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

function tap(name: RegExp | string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 390, 700));
  preferReducedMotion(false);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("landing demos", () => {
  it("charges the visitor for exactly what they marked", async () => {
    render(<RoomDemo />);
    tap(/Porção de fritas/);
    tap(/Guaraná lata/);
    expect(screen.getByRole("button", { name: "R$ 17,05, ver cálculo" })).toBeInTheDocument();

    tap("Já escolhi tudo");
    await pass(1_000);
    expect(screen.getByRole("heading", { name: "Pagar Ana Costa" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Copiar Pix de R\$\s17,05/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Pagar Ana Costa" })).toHaveFocus();

    tap("Fechar");
    expect(screen.getByRole("heading", { name: "Boteco da Esquina" })).toHaveFocus();
  });

  it("loads on a page opened from inside the app, even after leaving once", async () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 5_000, 390, 700));
    const { unmount } = render(<RoomDemoSlot />);
    await pass(200);
    expect(screen.getByRole("status", { name: "Carregando a demonstração" })).toBeInTheDocument();
    unmount();

    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 390, 700));
    render(<RoomDemoSlot />);
    await pass(200);
    await act(() => vi.dynamicImportSettled());
    expect(screen.getByRole("list", { name: "Itens" })).toBeInTheDocument();
  });

  it("leaves the name field to the visitor who reaches for it", async () => {
    render(<InviteDemo />);
    await pass(4_100);
    const field = screen.getByRole("textbox", { name: "Seu nome" });
    act(() => field.focus());
    await pass(10_000);
    expect(field).toHaveFocus();
    fireEvent.change(field, { target: { value: "Joana" } });
    tap("Entrar na sala");
    expect(screen.getByRole("list", { name: "Itens" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Boteco da Esquina" })).toHaveFocus();
  });

  it("empties a name it was still typing when the visitor takes the field", async () => {
    render(<InviteDemo />);
    await pass(3_700);
    const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Seu nome" });
    for (let waited = 0; field.value.length < 3 && waited < 5_000; waited += 20) await pass(20);
    expect(field.value).toBe("Car");

    act(() => field.focus());
    await pass(1_000);
    expect(field.value).toBe("");
  });

  it("promises no Pix to someone without an account", async () => {
    render(<InviteDemo />);
    await pass(3_700);
    act(() => screen.getByRole("textbox", { name: "Seu nome" }).focus());
    fireEvent.change(screen.getByRole("textbox", { name: "Seu nome" }), { target: { value: "Joana" } });
    tap("Entrar na sala");
    tap(/Guaraná lata/);
    tap("Já escolhi tudo");
    await pass(3_000);
    expect(screen.queryByRole("button", { name: /Copiar Pix/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Já escolhi tudo" })).toBeInTheDocument();
  });

  it("keeps the keyboard inside the phone after a spoken bill is confirmed", async () => {
    render(<SpokenBillDemo />);
    tap("Gravar conta");
    for (let step = 0; step < 15; step += 1) await pass(400);
    tap("Confirmar");
    expect(screen.getByRole("heading", { name: "Nova conta" })).toHaveFocus();
  });

  it("says when the browser refuses to copy the Pix", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: () => Promise.reject(new Error("denied")) } });
    render(<RoomDemo />);
    tap(/Guaraná lata/);
    tap("Já escolhi tudo");
    await pass(1_000);
    tap(/Copiar Pix/);
    await pass(0);
    expect(screen.getByText("Não deu pra copiar o código.")).toBeInTheDocument();
  });

  it("plays by itself until the Pix for what Carla had", async () => {
    render(<RoomDemo />);
    await pass(14_000);
    expect(screen.getByRole("button", { name: /Copiar Pix de R\$\s36,85/ })).toBeInTheDocument();
  });

  it("stops playing by itself once the visitor touches the phone", async () => {
    render(<RoomDemo />);
    tap(/Porção de fritas/);
    await pass(30_000);
    expect(screen.getByRole("button", { name: "R$ 8,80, ver cálculo" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Pagar Ana Costa" })).not.toBeInTheDocument();

    tap("Ver de novo");
    const phone = screen.getByRole("group", { name: "A conta do boteco no celular da Carla" });
    expect(phone).toHaveFocus();
    fireEvent.keyDown(phone, { key: "ArrowDown" });
    await pass(14_000);
    expect(screen.getByRole("heading", { name: "Pagar Ana Costa" })).toBeInTheDocument();
  });

  it("goes straight to the finished screen under reduced motion", async () => {
    preferReducedMotion(true);
    const complaints = vi.spyOn(console, "error");
    render(<RoomDemo />);
    await pass(1_200);
    expect(screen.getByRole("heading", { name: "Pagar Ana Costa" })).toBeInTheDocument();
    await pass(30_000);
    expect(screen.getByRole("heading", { name: "Pagar Ana Costa" })).toBeInTheDocument();
    expect(complaints).not.toHaveBeenCalled();
  });

  it("changes the key when someone leaves the group", () => {
    render(<KeyDemo />);
    expect(screen.getByText("Quem lê: Ana, Bruno, você e Diego")).toBeInTheDocument();
    expect(screen.getByText("Picanha na chapa")).toBeInTheDocument();

    tap("Chave de Diego");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Diego saiu e a chave trocou. A próxima conta só abre pra quem ficou.",
    );
    expect(screen.getByText("Quem lê: Ana, Bruno e você")).toBeInTheDocument();
    expect(screen.getByText("e Diego")).toBeInTheDocument();
    expect(screen.getByText("Rodada da saideira")).toBeInTheDocument();
  });
});
