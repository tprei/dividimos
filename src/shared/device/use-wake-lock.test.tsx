import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QrCard } from "@/shared/ui/qr-card";

const release = vi.fn(async () => {});
const request = vi.fn(async () => ({ released: false, release }));

function card(value: string | null) {
  return <QrCard value={value} label="QR" face={null} title="Ana" detail="Pix" />;
}

async function show(visibility: DocumentVisibilityState): Promise<void> {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(visibility);
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

beforeEach(() => {
  request.mockClear();
  release.mockClear();
  Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request } });
});

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "wakeLock");
});

describe("screen wake lock on a QR code", () => {
  it("holds the screen while the code is open and lets go on close", async () => {
    const view = await act(async () => render(card("pix")));
    expect(request).toHaveBeenCalledExactlyOnceWith("screen");

    await act(async () => view.unmount());
    expect(release).toHaveBeenCalledOnce();
  });

  it("lets go when the page hides and takes it again on return", async () => {
    await act(async () => render(card("pix")));
    await show("hidden");
    expect(release).toHaveBeenCalledOnce();

    await show("visible");
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("does not hold the screen before there is a code", async () => {
    await act(async () => render(card(null)));
    expect(request).not.toHaveBeenCalled();
  });

  it("stays quiet where the phone has no wake lock", async () => {
    Reflect.deleteProperty(navigator, "wakeLock");
    await act(async () => render(card("pix")));
    expect(request).not.toHaveBeenCalled();
  });
});
