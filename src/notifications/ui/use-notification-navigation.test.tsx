import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { router } from "@/test/next-navigation";
import { useNotificationNavigation } from "./use-notification-navigation";
const BILL_PATH = "/app/bill/0b6f3a1e-5c2d-4f8a-9e7b-1d2c3b4a5f60";

type PostMessageSpy = Mock<(message: unknown) => void>;

class FakeServiceWorkerContainer extends EventTarget {
  controller: { postMessage: PostMessageSpy } | null;
  ready: Promise<unknown>;

  constructor() {
    super();
    this.controller = { postMessage: vi.fn() };
    this.ready = Promise.resolve({});
  }

  receive(data: unknown, ports: MessagePort[] = []): void {
    this.dispatchEvent(new MessageEvent("message", { data, ports }));
  }
}

let serviceWorker: FakeServiceWorkerContainer;

/** Lets the hook's async handshake settle before assertions. */
function settle(): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, 0);
  return promise;
}

async function renderReadyHook(): Promise<void> {
  renderHook(() => useNotificationNavigation());
  await waitFor(() =>
    expect(serviceWorker.controller?.postMessage).toHaveBeenCalledWith({
      type: "notification-navigate-ready",
    }),
  );
}

describe("useNotificationNavigation", () => {
  beforeEach(() => {
    serviceWorker = new FakeServiceWorkerContainer();
    vi.stubGlobal("navigator", { ...navigator, serviceWorker });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("pushes a notification destination relayed by the worker", async () => {
    await renderReadyHook();

    serviceWorker.receive({ type: "notification-navigate", url: "/app" });
    serviceWorker.receive({ type: "notification-navigate", url: BILL_PATH });

    expect(router.push).toHaveBeenCalledTimes(2);
    expect(router.push).toHaveBeenNthCalledWith(1, "/app");
    expect(router.push).toHaveBeenNthCalledWith(2, BILL_PATH);
  });

  it("acks the relay over the transferred port", async () => {
    await renderReadyHook();

    const port = new MessagePort();
    const postMessage = vi.spyOn(port, "postMessage");
    serviceWorker.receive({ type: "notification-navigate", url: BILL_PATH }, [port]);

    expect(postMessage).toHaveBeenCalledWith("ack");
    expect(router.push).toHaveBeenCalledWith(BILL_PATH);
  });

  it("ignores urls that are not in-app notification paths", async () => {
    await renderReadyHook();

    serviceWorker.receive({ type: "notification-navigate", url: "https://evil.example/app" });
    serviceWorker.receive({ type: "notification-navigate", url: "/api/x" });
    serviceWorker.receive({ type: "notification-navigate", url: "/appx" });
    serviceWorker.receive({ type: "notification-navigate", url: "/app/bill/x" });
    serviceWorker.receive({ type: "notification-navigate", url: "/room/tok-1" });
    serviceWorker.receive({ type: "notification-navigate", url: `${BILL_PATH}?next=/evil` });
    serviceWorker.receive({ type: "notification-navigate", url: 42 });
    serviceWorker.receive({ type: "notification-navigate" });
    serviceWorker.receive({ type: "something-else", url: BILL_PATH });
    await settle();

    expect(router.push).not.toHaveBeenCalled();
  });

  it.each([
    null,
    "notification-navigate",
    { type: "notification-navigate" },
    { type: "notification-navigate", url: 7 },
    { type: "other", url: BILL_PATH },
  ])("ignores the malformed message %j", async (data) => {
    await renderReadyHook();

    serviceWorker.receive(data);
    await settle();

    expect(router.push).not.toHaveBeenCalled();
  });

  it("navigates on a notification message that carries extra fields", async () => {
    await renderReadyHook();

    serviceWorker.receive({ type: "notification-navigate", url: BILL_PATH, extra: true });

    expect(router.push).toHaveBeenCalledWith(BILL_PATH);
  });

  it("announces readiness to the controlling worker once", async () => {
    renderHook(() => useNotificationNavigation());

    await waitFor(() =>
      expect(serviceWorker.controller?.postMessage).toHaveBeenCalledWith({
        type: "notification-navigate-ready",
      }),
    );
    await settle();
    expect(serviceWorker.controller?.postMessage).toHaveBeenCalledTimes(1);
  });

  it("stays inert when service workers are unavailable", () => {
    vi.unstubAllGlobals();

    expect(() => renderHook(() => useNotificationNavigation())).not.toThrow();
    expect(router.push).not.toHaveBeenCalled();
  });
});
