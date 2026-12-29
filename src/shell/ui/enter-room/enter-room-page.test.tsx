import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findRoomByWords } from "@/rooms/application/room-words";
import { RequestError } from "@/shared/kernel/request-error";
import { EnterRoomPage } from "./enter-room-page";

const mocks = vi.hoisted(() => ({ push: vi.fn(), scanned: "" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push, back: vi.fn() }) }));
vi.mock("@/rooms/application/room-words", () => ({ findRoomByWords: vi.fn() }));
vi.mock("@/expenses/ui/receipt/qr-scanner-view", () => ({
  QrScannerView: ({ onDecode }: { onDecode: (data: string) => void }) => (
    <button type="button" aria-label="câmera" onClick={() => onDecode(mocks.scanned)} />
  ),
}));

const ROOM_URL = `/room/00000000-0000-4000-8000-000000000001#armj1_${"A".repeat(43)}~${"A".repeat(43)}`;
const pudimTenso = { first: "pudim", second: "tenso" };

function setCamera({ exists = true, allowed = false } = {}) {
  vi.stubGlobal("navigator", {
    ...navigator,
    mediaDevices: { enumerateDevices: () => Promise.resolve(exists ? [{ kind: "videoinput" }] : []) },
    permissions: { query: () => Promise.resolve({ state: allowed ? "granted" : "prompt" }) },
  });
}

function tap(letters: string) {
  for (const letter of letters) fireEvent.click(screen.getByRole("button", { name: letter }));
}

function press(keys: string) {
  for (const key of keys) fireEvent.keyDown(window, { key });
}

async function settle() {
  await act(() => vi.advanceTimersByTimeAsync(1_000));
}

beforeEach(() => {
  vi.useFakeTimers();
  mocks.push.mockReset();
  mocks.scanned = `https://www.dividimos.ai${ROOM_URL}`;
  vi.mocked(findRoomByWords).mockReset().mockResolvedValue(ROOM_URL);
  setCamera();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the camera", () => {
  it("opens the room from its QR code on the same screen", async () => {
    render(<EnterRoomPage />);
    await settle();
    expect(screen.queryByRole("button", { name: "câmera" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Ler o QR code" }));
    expect(screen.getByRole("button", { name: "P" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "câmera" }));

    expect(mocks.push).toHaveBeenCalledExactlyOnceWith(ROOM_URL);
  });

  it("is already on for someone who allowed it before", async () => {
    setCamera({ allowed: true });
    render(<EnterRoomPage />);
    await settle();

    expect(screen.getByRole("button", { name: "câmera" })).toBeInTheDocument();
  });

  it("also opens a group invite and ignores any other code", async () => {
    setCamera({ allowed: true });
    render(<EnterRoomPage />);
    await settle();

    mocks.scanned = "https://example.com/cardapio";
    fireEvent.click(screen.getByRole("button", { name: "câmera" }));
    expect(mocks.push).not.toHaveBeenCalled();

    mocks.scanned = `https://www.dividimos.ai/join/${"a".repeat(32)}#${"B".repeat(43)}`;
    fireEvent.click(screen.getByRole("button", { name: "câmera" }));
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith(`/join/${"a".repeat(32)}#${"B".repeat(43)}`);
  });

  it("is left out on a device that has none", async () => {
    setCamera({ exists: false });
    render(<EnterRoomPage />);
    await settle();

    expect(screen.queryByRole("button", { name: "Ler o QR code" })).not.toBeInTheDocument();
    expect(screen.getByText("Digite as duas palavras")).toBeInTheDocument();
  });
});

describe("the two words", () => {
  it("opens the room by itself once both words are complete", async () => {
    render(<EnterRoomPage />);

    tap("PUD");
    expect(screen.getByText("pudim")).toBeInTheDocument();
    tap("TEN");
    expect(screen.getByText("tenso")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Procurando a sala…");
    await settle();

    expect(findRoomByWords).toHaveBeenCalledExactlyOnceWith(pudimTenso);
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith(ROOM_URL);
  });

  it("follows someone who types both words to the end", async () => {
    render(<EnterRoomPage />);

    tap("PUDIMTENSO");
    await settle();

    expect(findRoomByWords).toHaveBeenCalledExactlyOnceWith(pudimTenso);
    expect(mocks.push).toHaveBeenCalledOnce();
  });

  it("takes a real keyboard, accents and a space", async () => {
    render(<EnterRoomPage />);

    press("lápis épico");
    await settle();

    expect(findRoomByWords).toHaveBeenCalledExactlyOnceWith({ first: "lápis", second: "épico" });
  });

  it("only lets through letters that lead to a word", () => {
    render(<EnterRoomPage />);

    expect(screen.getByRole("button", { name: "H" })).toBeDisabled();
    tap("PU");
    expect(screen.getByRole("button", { name: "D" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Z" })).toBeDisabled();
  });

  it("takes both words from a paste", async () => {
    render(<EnterRoomPage />);

    fireEvent.paste(window, { clipboardData: { getData: () => "Pudim Tenso" } });
    await settle();

    expect(mocks.push).toHaveBeenCalledExactlyOnceWith(ROOM_URL);
  });

  it("says when no room has the words and starts over at the next letter", async () => {
    vi.mocked(findRoomByWords).mockRejectedValueOnce(new RequestError("room_words_not_found"));
    render(<EnterRoomPage />);

    tap("PUDTEN");
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent("Nenhuma sala com essas palavras.");
    expect(mocks.push).not.toHaveBeenCalled();

    tap("GANS");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("ganso")).toBeInTheDocument();
  });

  it("keeps the words and tries again after losing the connection", async () => {
    vi.mocked(findRoomByWords).mockRejectedValueOnce(new RequestError("network"));
    render(<EnterRoomPage />);
    tap("PUDTEN");
    await settle();

    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await settle();

    expect(findRoomByWords).toHaveBeenCalledTimes(2);
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith(ROOM_URL);
  });

  it("does not open a room whose words were erased while it was being looked for", async () => {
    render(<EnterRoomPage />);
    tap("PUDTEN");
    fireEvent.click(screen.getByRole("button", { name: "Apagar letra" }));
    await settle();

    expect(mocks.push).not.toHaveBeenCalled();
  });
});
