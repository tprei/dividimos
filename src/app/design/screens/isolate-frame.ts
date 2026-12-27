interface LeavingEvent extends Event {
  destination: { url: string; sameDocument: boolean };
}

declare global {
  interface Navigation {
    addEventListener: (type: "navigate", listener: (event: LeavingEvent) => void) => void;
  }
  interface Window {
    navigation?: Navigation;
  }
}

const RPC_PATH = "/rest/v1/rpc/";
const answers = new Map<string, unknown>();
let isolated = false;

function memoryStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() {
      return entries.size;
    },
    clear: () => entries.clear(),
    getItem: (key) => entries.get(key) ?? null,
    key: (index) => [...entries.keys()][index] ?? null,
    removeItem: (key) => {
      entries.delete(key);
    },
    setItem: (key, value) => {
      entries.set(key, value);
    },
  };
}

function unanswered(): Promise<never> {
  return Promise.withResolvers<never>().promise;
}

class SilentServiceWorker extends EventTarget {
  controller = null;
  ready = unanswered();
  register = unanswered;
  getRegistration = unanswered;
  getRegistrations = unanswered;
}

class SilentSocket extends EventTarget {
  readyState: number = 0;
  send(): void {}
  close(): void {}
}

function replace(target: object, name: string, value: unknown): void {
  Object.defineProperty(target, name, { configurable: true, writable: true, value });
}

function stayInPreviews(event: LeavingEvent): void {
  const { url, sameDocument } = event.destination;
  if (!sameDocument && !new URL(url).pathname.startsWith("/design/")) event.preventDefault();
}

export function isolateFrame(): void {
  if (isolated) return;
  isolated = true;

  const request = window.fetch;
  replace(window, "fetch", (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input, window.location.href);
    const answer = answers.get(url.pathname.replace(RPC_PATH, ""));
    if (answer !== undefined) return Promise.resolve(Response.json(answer));
    if (url.origin === window.location.origin && !url.pathname.startsWith("/api/")) return request(input, init);
    return unanswered();
  });
  replace(window, "WebSocket", SilentSocket);
  replace(window, "BroadcastChannel", undefined);
  replace(window, "localStorage", memoryStorage());
  replace(window, "sessionStorage", memoryStorage());
  replace(window, "indexedDB", { open: () => new EventTarget(), deleteDatabase: () => new EventTarget() });
  replace(window, "caches", { keys: unanswered, delete: unanswered });
  replace(window, "Notification", { permission: "default", requestPermission: unanswered });
  replace(window, "open", () => null);
  replace(navigator, "serviceWorker", new SilentServiceWorker());
  replace(navigator, "credentials", { get: unanswered, create: unanswered });
  replace(navigator, "storage", { persist: unanswered });
  Object.defineProperty(document, "cookie", { configurable: true, get: () => "", set: () => undefined });
  window.navigation?.addEventListener("navigate", stayInPreviews);
}

export function answerRequests(responses: Readonly<Record<string, unknown>>): void {
  for (const [name, answer] of Object.entries(responses)) answers.set(name, answer);
}
