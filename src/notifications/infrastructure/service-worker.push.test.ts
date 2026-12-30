import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";

/**
 * Tests for push notification handling in the service worker.
 */

type EventHandler = (event: Record<string, unknown>) => void;

/**
 * Peer-linked ports, so a fake window client can ack the relay by posting on
 * the transferred port and the worker's port1.onmessage fires.
 */
class FakeMessagePort {
  peer: FakeMessagePort | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;

  postMessage(data: unknown): void {
    queueMicrotask(() => this.peer?.onmessage?.({ data }));
  }
}

class FakeMessageChannel {
  port1 = new FakeMessagePort();
  port2 = new FakeMessagePort();

  constructor() {
    this.port1.peer = this.port2;
    this.port2.peer = this.port1;
  }
}

function createSWEnv(origin = "https://dividimos.app") {
  const listeners: Record<string, EventHandler[]> = {};

  const registration = {
    showNotification: vi.fn(async () => {}),
  };

  const env: Record<string, unknown> = {
    self: {},
    caches: {
      open: vi.fn(async () => ({
        addAll: vi.fn(async () => {}),
        put: vi.fn(async () => {}),
        match: vi.fn(async () => undefined),
      })),
      keys: vi.fn(async () => []),
      delete: vi.fn(async () => true),
    },
    clients: {
      claim: vi.fn(async () => {}),
      matchAll: vi.fn(async () => []),
      openWindow: vi.fn(async () => null),
    },
    location: new URL(origin),
    skipWaiting: vi.fn(),
    importScripts: vi.fn(),
    fetch: vi.fn(),
    addEventListener: (type: string, handler: EventHandler) => {
      (listeners[type] ??= []).push(handler);
    },
    registration,
    Response: class {
      ok = true;
      clone() {
        return this;
      }
    },
    Request: class {
      url: string;
      method = "GET";
      mode = "cors";
      constructor(url: string) {
        this.url = url;
      }
    },
    URL,
    Promise,
    Set,
    console,
    JSON,
    MessageChannel: FakeMessageChannel,
  };
  env.self = env;

  return {
    env,
    listeners,
    registration,
    clients: env.clients as {
      matchAll: ReturnType<typeof vi.fn>;
      openWindow: ReturnType<typeof vi.fn>;
    },
  };
}

function loadSW(env: Record<string, unknown>) {
  const src = readFileSync(resolve(__dirname, "../../../public/sw.js"), "utf-8");
  const keys = Object.keys(env);
  const values = keys.map((k) => env[k]);
  const factory = new Function(...keys, src);
  factory(...values);
}

function makeExtendableEvent() {
  const promises: Promise<unknown>[] = [];
  return {
    waitUntil: (p: Promise<unknown>) => {
      promises.push(p);
    },
    _promises: promises,
  };
}

describe("Service Worker — push events", () => {
  let sw: ReturnType<typeof createSWEnv>;

  beforeEach(() => {
    sw = createSWEnv();
    loadSW(sw.env);
  });

  describe("push event", () => {
    it("shows notification with JSON payload", async () => {
      const payload = {
        title: "Dividimos",
        body: "Nova atividade em um grupo",
        url: "/app/bill/456",
        tag: "event-456",
      };

      const event = {
        ...makeExtendableEvent(),
        data: {
          json: () => payload,
          text: () => JSON.stringify(payload),
        },
      };

      sw.listeners["push"]![0]!(event);
      await Promise.all(event._promises);

      expect(sw.registration.showNotification).toHaveBeenCalledWith("Dividimos", {
        body: "Nova atividade em um grupo",
        icon: "/icon-192.png",
        badge: "/badge-72.png",
        tag: "event-456",
        data: { url: "/app/bill/456" },
      });
    });

    it("shows nothing when the payload is undecodable or not an object", async () => {
      const jsonParsers = [
        () => {
          throw new Error("not json");
        },
        () => "Plain text message",
        () => 42,
        () => null,
        () => ["Dividimos"],
      ];

      for (const json of jsonParsers) {
        const event = {
          ...makeExtendableEvent(),
          data: { json, text: () => "Plain text message" },
        };

        sw.listeners["push"]![0]!(event);
        await Promise.all(event._promises);

        expect(event._promises).toHaveLength(0);
        expect(sw.registration.showNotification).not.toHaveBeenCalled();
      }
    });

    it("degrades unsupported copy to the generic body without echoing it", async () => {
      const event = {
        ...makeExtendableEvent(),
        data: {
          json: () => ({
            title: "Nova despesa",
            body: "Alice adicionou uma despesa de R$ 50,00",
            url: "/app/groups/123",
            icon: "https://evil.example.com/icon.png",
            tag: "expense-456",
          }),
          text: () => "",
        },
      };

      sw.listeners["push"]![0]!(event);
      await Promise.all(event._promises);

      expect(sw.registration.showNotification).toHaveBeenCalledWith("Dividimos", {
        body: "Nova atividade em um grupo",
        icon: "/icon-192.png",
        badge: "/badge-72.png",
        tag: undefined,
        data: { url: "/app/groups/123" },
      });
    });

    it("falls back to /app for unsafe or non-string urls", async () => {
      for (const url of ["https://evil.example.com/steal", "javascript:alert(1)", 7]) {
        const event = {
          ...makeExtendableEvent(),
          data: {
            json: () => ({
              title: "Dividimos",
              body: "Nova atividade em uma conversa",
              url,
              tag: "event-1",
            }),
            text: () => "",
          },
        };

        sw.listeners["push"]![0]!(event);
        await Promise.all(event._promises);

        expect(sw.registration.showNotification).toHaveBeenCalledWith("Dividimos", {
          body: "Nova atividade em uma conversa",
          icon: "/icon-192.png",
          badge: "/badge-72.png",
          tag: "event-1",
          data: { url: "/app" },
        });
      }
    });

    it("does nothing when push has no data", () => {
      const event = {
        ...makeExtendableEvent(),
        data: null,
      };

      sw.listeners["push"]![0]!(event);
      expect(event._promises).toHaveLength(0);
      expect(sw.registration.showNotification).not.toHaveBeenCalled();
    });
  });

  describe("push preview title", () => {
    const NAMESPACE = "https://db.example.com";
    const RECIPIENT = "0d9c5a3f-2f6f-4d0e-8f7a-9b1c2d3e4f5a";
    const SEALED = {
      v: 1,
      groupId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
      epoch: 7,
      eventId: 456,
      kind: "expense_created",
      ct: "AAECAwQFBgcICQ",
    };

    function previewPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
      return {
        title: "Dividimos",
        body: "Nova atividade em um grupo",
        url: "/app/groups/456",
        tag: "event-456",
        preview: { namespace: NAMESPACE, recipientUserId: RECIPIENT, sealed: SEALED },
        ...overrides,
      };
    }

    function installPreviewApi(impl: (input: unknown) => Promise<unknown>) {
      const openWebPushPreview = vi.fn(impl);
      sw.env.DividimosPushPreview = { openWebPushPreview };
      return openWebPushPreview;
    }

    async function dispatchPreview(payload: Record<string, unknown>): Promise<void> {
      const event = {
        ...makeExtendableEvent(),
        data: {
          json: () => payload,
          text: () => JSON.stringify(payload),
        },
      };
      sw.listeners["push"]![0]!(event);
      await Promise.all(event._promises);
    }

    it("shows the opened group name as the title", async () => {
      const openWebPushPreview = installPreviewApi(async () => ({
        kind: "group_name",
        groupName: "Republica 9",
      }));

      await dispatchPreview(previewPayload());

      expect(openWebPushPreview).toHaveBeenCalledTimes(1);
      expect(openWebPushPreview).toHaveBeenCalledWith({
        namespace: NAMESPACE,
        recipientUserId: RECIPIENT,
        eventId: 456,
        sealed: SEALED,
      });
      expect(sw.registration.showNotification).toHaveBeenCalledWith("Republica 9", {
        body: "Nova atividade em um grupo",
        icon: "/icon-192.png",
        badge: "/badge-72.png",
        tag: "event-456",
        data: { url: "/app/groups/456" },
      });
    });

    it("keeps the brand title when the outcome is generic", async () => {
      installPreviewApi(async () => ({ kind: "generic" }));

      await dispatchPreview(previewPayload());

      expect(sw.registration.showNotification).toHaveBeenCalledWith("Dividimos", {
        body: "Nova atividade em um grupo",
        icon: "/icon-192.png",
        badge: "/badge-72.png",
        tag: "event-456",
        data: { url: "/app/groups/456" },
      });
    });

    it("never calls the preview worker for malformed bindings", async () => {
      const openWebPushPreview = installPreviewApi(async () => ({
        kind: "group_name",
        groupName: "Republica 9",
      }));

      const malformed = [
        previewPayload({ preview: { namespace: 7, recipientUserId: RECIPIENT, sealed: SEALED } }),
        previewPayload({ preview: { namespace: NAMESPACE, sealed: SEALED } }),
        previewPayload({ preview: { namespace: NAMESPACE, recipientUserId: RECIPIENT } }),
        previewPayload({ preview: null }),
        previewPayload({ preview: "sealed" }),
      ];

      for (const payload of malformed) {
        await dispatchPreview(payload);
        expect(sw.registration.showNotification).toHaveBeenCalledWith("Dividimos", {
          body: "Nova atividade em um grupo",
          icon: "/icon-192.png",
          badge: "/badge-72.png",
          tag: "event-456",
          data: { url: "/app/groups/456" },
        });
      }

      expect(openWebPushPreview).not.toHaveBeenCalled();
    });

    it("skips the preview when the tag does not name an event", async () => {
      const openWebPushPreview = installPreviewApi(async () => ({
        kind: "group_name",
        groupName: "Republica 9",
      }));

      await dispatchPreview(previewPayload({ tag: "expense-456" }));

      expect(openWebPushPreview).not.toHaveBeenCalled();
      expect(sw.registration.showNotification).toHaveBeenCalledWith("Dividimos", {
        body: "Nova atividade em um grupo",
        icon: "/icon-192.png",
        badge: "/badge-72.png",
        tag: undefined,
        data: { url: "/app/groups/456" },
      });
    });

    it("keeps the brand title when the preview worker is missing", async () => {
      await dispatchPreview(previewPayload());

      expect(sw.registration.showNotification).toHaveBeenCalledWith("Dividimos", {
        body: "Nova atividade em um grupo",
        icon: "/icon-192.png",
        badge: "/badge-72.png",
        tag: "event-456",
        data: { url: "/app/groups/456" },
      });
    });

    it("keeps the brand title when the preview worker throws or answers garbage", async () => {
      installPreviewApi(async () => {
        throw new Error("worker failure");
      });
      await dispatchPreview(previewPayload());

      installPreviewApi(async () => ({ kind: "group_name", groupName: 7 }));
      await dispatchPreview(previewPayload());

      installPreviewApi(async () => ({ kind: "unknown", groupName: "Republica 9" }));
      await dispatchPreview(previewPayload());

      expect(sw.registration.showNotification).toHaveBeenCalledWith("Dividimos", {
        body: "Nova atividade em um grupo",
        icon: "/icon-192.png",
        badge: "/badge-72.png",
        tag: "event-456",
        data: { url: "/app/groups/456" },
      });
    });

    it("still routes a tap on a previewed notification through the url payload", async () => {
      installPreviewApi(async () => ({ kind: "group_name", groupName: "Republica 9" }));
      await dispatchPreview(previewPayload());

      sw.clients.matchAll.mockResolvedValue([]);
      const event = {
        ...makeExtendableEvent(),
        notification: {
          close: vi.fn(),
          data: { url: "/app/groups/456" },
        },
      };
      sw.listeners["notificationclick"]![0]!(event);
      await Promise.all(event._promises);

      expect(sw.clients.openWindow).toHaveBeenCalledWith("https://dividimos.app/app/groups/456");
    });
  });

  describe("notificationclick event", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("focuses the window, relays the url, and skips navigate when it acks", async () => {
      vi.useFakeTimers();
      const mockClient = {
        url: "https://dividimos.app/app",
        focus: vi.fn(async () => mockClient),
        postMessage: vi.fn((_data: unknown, transfer: FakeMessagePort[]) => {
          transfer[0].postMessage("ack");
        }),
        navigate: vi.fn(async () => mockClient),
      };
      sw.clients.matchAll.mockResolvedValue([mockClient]);

      const event = {
        ...makeExtendableEvent(),
        notification: {
          close: vi.fn(),
          data: { url: "/app/groups/123" },
        },
      };

      sw.listeners["notificationclick"]![0]!(event);
      await Promise.all(event._promises);
      await vi.advanceTimersByTimeAsync(1500);

      expect(event.notification.close).toHaveBeenCalled();
      expect(mockClient.focus).toHaveBeenCalled();
      expect(mockClient.postMessage).toHaveBeenCalled();
      expect(mockClient.navigate).not.toHaveBeenCalled();
    });

    it("navigates to the absolute url when no ack arrives in time", async () => {
      vi.useFakeTimers();
      const mockClient = {
        url: "https://dividimos.app/app",
        focus: vi.fn(async () => mockClient),
        postMessage: vi.fn(),
        navigate: vi.fn(async () => mockClient),
      };
      sw.clients.matchAll.mockResolvedValue([mockClient]);

      const event = {
        ...makeExtendableEvent(),
        notification: {
          close: vi.fn(),
          data: { url: "/app/groups/123" },
        },
      };

      sw.listeners["notificationclick"]![0]!(event);
      await vi.advanceTimersByTimeAsync(1500);

      expect(mockClient.focus).toHaveBeenCalled();
      expect(mockClient.navigate).toHaveBeenCalledWith("https://dividimos.app/app/groups/123");
      await Promise.all(event._promises);
    });

    it("opens new window when no client exists", async () => {
      sw.clients.matchAll.mockResolvedValue([]);

      const event = {
        ...makeExtendableEvent(),
        notification: {
          close: vi.fn(),
          data: { url: "/app/settings" },
        },
      };

      sw.listeners["notificationclick"]![0]!(event);
      await Promise.all(event._promises);

      expect(sw.clients.openWindow).toHaveBeenCalledWith("https://dividimos.app/app/settings");
    });

    it("defaults to /app when notification has no URL", async () => {
      sw.clients.matchAll.mockResolvedValue([]);

      const event = {
        ...makeExtendableEvent(),
        notification: {
          close: vi.fn(),
          data: {},
        },
      };

      sw.listeners["notificationclick"]![0]!(event);
      await Promise.all(event._promises);

      expect(sw.clients.openWindow).toHaveBeenCalledWith("https://dividimos.app/app");
    });

    it("falls back to /app for javascript: URLs", async () => {
      sw.clients.matchAll.mockResolvedValue([]);

      const event = {
        ...makeExtendableEvent(),
        notification: {
          close: vi.fn(),
          data: { url: "javascript:alert(1)" },
        },
      };

      sw.listeners["notificationclick"]![0]!(event);
      await Promise.all(event._promises);

      expect(sw.clients.openWindow).toHaveBeenCalledWith("https://dividimos.app/app");
    });

    it("falls back to /app for cross-origin URLs", async () => {
      sw.clients.matchAll.mockResolvedValue([]);

      const event = {
        ...makeExtendableEvent(),
        notification: {
          close: vi.fn(),
          data: { url: "https://evil.example.com/steal" },
        },
      };

      sw.listeners["notificationclick"]![0]!(event);
      await Promise.all(event._promises);

      expect(sw.clients.openWindow).toHaveBeenCalledWith("https://dividimos.app/app");
    });

    it("falls back to /app for malformed URLs that cannot be parsed", async () => {
      sw.clients.matchAll.mockResolvedValue([]);

      const event = {
        ...makeExtendableEvent(),
        notification: {
          close: vi.fn(),
          data: { url: "http://[::bad" },
        },
      };

      sw.listeners["notificationclick"]![0]!(event);
      await Promise.all(event._promises);

      expect(sw.clients.openWindow).toHaveBeenCalledWith("https://dividimos.app/app");
    });
  });

  describe("message event", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    async function parkPendingUrl(url: string): Promise<void> {
      sw.clients.matchAll.mockResolvedValue([]);
      const event = {
        ...makeExtendableEvent(),
        notification: {
          close: vi.fn(),
          data: { url },
        },
      };
      sw.listeners["notificationclick"]![0]!(event);
      await Promise.all(event._promises);
    }

    it("replies to a fresh window with the pending url once", async () => {
      await parkPendingUrl("/app/bill/1");

      const source = { postMessage: vi.fn() };
      sw.listeners["message"]![0]!({
        data: { type: "notification-navigate-ready" },
        source,
      });
      expect(source.postMessage).toHaveBeenCalledWith({
        type: "notification-navigate",
        url: "/app/bill/1",
      });

      source.postMessage.mockClear();
      sw.listeners["message"]![0]!({
        data: { type: "notification-navigate-ready" },
        source,
      });
      expect(source.postMessage).not.toHaveBeenCalled();
    });

    it("ignores message types other than the ready handshake", () => {
      const source = { postMessage: vi.fn() };

      sw.listeners["message"]![0]!({ data: { type: "skip-waiting" }, source });
      sw.listeners["message"]![0]!({ data: null, source });
      sw.listeners["message"]![0]!({ data: undefined, source });

      expect(source.postMessage).not.toHaveBeenCalled();
    });

    it("drops the pending url once it is older than 60s", async () => {
      vi.useFakeTimers();
      await parkPendingUrl("/app/bill/1");
      vi.advanceTimersByTime(61000);

      const source = { postMessage: vi.fn() };
      sw.listeners["message"]![0]!({
        data: { type: "notification-navigate-ready" },
        source,
      });

      expect(source.postMessage).not.toHaveBeenCalled();
    });

    it("clears a parked url once a click finds an open window", async () => {
      await parkPendingUrl("/app/bill/1");

      const mockClient = {
        url: "https://dividimos.app/app",
        focus: vi.fn(async () => mockClient),
        postMessage: vi.fn((_data: unknown, transfer: FakeMessagePort[]) => {
          transfer[0].postMessage("ack");
        }),
        navigate: vi.fn(async () => mockClient),
      };
      sw.clients.matchAll.mockResolvedValue([mockClient]);
      const click = {
        ...makeExtendableEvent(),
        notification: {
          close: vi.fn(),
          data: { url: "/app/bill/2" },
        },
      };
      sw.listeners["notificationclick"]![0]!(click);
      await Promise.all(click._promises);

      const source = { postMessage: vi.fn() };
      sw.listeners["message"]![0]!({
        data: { type: "notification-navigate-ready" },
        source,
      });

      expect(source.postMessage).not.toHaveBeenCalled();
    });
  });
});
