import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findRoomByNumber } from "@/rooms/application/room-number";
import { RequestError } from "@/shared/kernel/request-error";
import { EnterRoomPage } from "./enter-room-page";

const mocks = vi.hoisted(() => ({ push: vi.fn(), scanned: "" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push, back: vi.fn() }) }));
vi.mock("@/rooms/application/room-number", () => ({ findRoomByNumber: vi.fn() }));
vi.mock("@/expenses/ui/receipt/qr-scanner-view", () => ({
  QrScannerView: ({ onDecode }: { onDecode: (data: string) => void }) => (
    <button type="button" aria-label="câmera" onClick={() => onDecode(mocks.scanned)} />
  ),
}));

const ROOM_URL = `/room/00000000-0000-4000-8000-000000000001#armj1_${"A".repeat(43)}~${"A".repeat(43)}`;

function setCamera({ exists = true, allowed = false } = {}) {
  vi.stubGlobal("navigator", {
    ...navigator,
    mediaDevices: { enumerateDevices: () => Promise.resolve(exists ? [{ kind: "videoinput" }] : []) },
    permissions: { query: () => Promise.resolve({ state: allowed ? "granted" : "prompt" }) },
  });
}

function tap(digits: string) {
  for (const digit of digits) fireEvent.click(screen.getByRole("button", { name: digit }));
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
  vi.mocked(findRoomByNumber).mockReset().mockResolvedValue(ROOM_URL);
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
    expect(screen.getByRole("button", { name: "7" })).toBeEnabled();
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
    expect(screen.getByText("Digite os 4 números")).toBeInTheDocument();
  });
});

describe("the number", () => {
  it("opens the room by itself at the fourth digit", async () => {
    render(<EnterRoomPage />);

    tap("482");
    await settle();
    expect(findRoomByNumber).not.toHaveBeenCalled();
    tap("7");
    expect(screen.getByRole("status")).toHaveTextContent("Procurando a sala…");
    await settle();

    expect(findRoomByNumber).toHaveBeenCalledExactlyOnceWith("4827");
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith(ROOM_URL);
  });

  it("takes a real keyboard and a paste", async () => {
    render(<EnterRoomPage />);

    press("4 8x2");
    expect(screen.getByText("482")).toBeInTheDocument();
    fireEvent.paste(window, { clipboardData: { getData: () => "Número: 1093" } });
    await settle();

    expect(findRoomByNumber).toHaveBeenCalledExactlyOnceWith("1093");
  });

  it("says when a number is wrong or expired and starts over at the next digit", async () => {
    vi.mocked(findRoomByNumber).mockRejectedValueOnce(new RequestError("room_number_not_found"));
    render(<EnterRoomPage />);

    tap("4827");
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent("Número errado ou vencido. Peça um novo.");
    expect(mocks.push).not.toHaveBeenCalled();

    tap("1");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    tap("093");
    await settle();
    expect(findRoomByNumber).toHaveBeenLastCalledWith("1093");
    expect(mocks.push).toHaveBeenCalledOnce();
  });

  it("fixes the last digit without typing the rest again", async () => {
    vi.mocked(findRoomByNumber).mockRejectedValueOnce(new RequestError("room_number_not_found"));
    render(<EnterRoomPage />);
    tap("4828");
    await settle();

    fireEvent.click(screen.getByRole("button", { name: "Apagar número" }));
    tap("7");
    await settle();

    expect(findRoomByNumber).toHaveBeenLastCalledWith("4827");
  });

  it("keeps the number and tries again after losing the connection", async () => {
    vi.mocked(findRoomByNumber).mockRejectedValueOnce(new RequestError("network"));
    render(<EnterRoomPage />);
    tap("4827");
    await settle();

    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await settle();

    expect(findRoomByNumber).toHaveBeenCalledTimes(2);
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith(ROOM_URL);
  });

  it("does not open a room whose number was erased while it was being looked for", async () => {
    render(<EnterRoomPage />);
    tap("4827");
    fireEvent.click(screen.getByRole("button", { name: "Apagar número" }));
    await settle();

    expect(mocks.push).not.toHaveBeenCalled();
  });
});
