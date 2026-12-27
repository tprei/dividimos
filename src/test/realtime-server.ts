import type { WebSocketLike } from "@supabase/supabase-js";
import * as z from "zod/mini";

const PushSchema = z.tuple([z.nullable(z.string()), z.nullable(z.string()), z.string(), z.string(), z.unknown()]);

export class RealtimeServer {
  readonly transport = socketTo(this);
  oneWayMs = 0;
  stalledUntil = 0;
  closesEveryJoin = false;
  joins: string[] = [];
  private joinRefs = new Map<string, string | null>();
  private socket: WebSocketLike | null = null;

  open(socket: WebSocketLike): void {
    this.socket = socket;
    this.joinRefs.clear();
  }

  dropSignal(): void {
    this.socket?.close();
  }

  stall(durationMs: number): void {
    this.stalledUntil = Date.now() + durationMs;
  }

  carry(socket: WebSocketLike, deliver: () => void): void {
    const wait = Math.max(0, this.stalledUntil - Date.now()) + this.oneWayMs;
    setTimeout(() => {
      if (socket.readyState === socket.OPEN) deliver();
    }, wait);
  }

  receive(text: string): void {
    const [joinRef, ref, topic, event] = PushSchema.parse(JSON.parse(text));
    if (event === "phx_join") {
      this.joins.push(topic);
      const replaced = this.joinRefs.get(topic);
      this.joinRefs.set(topic, joinRef);
      this.push([joinRef, ref, topic, "phx_reply", { status: "ok", response: { postgres_changes: [] } }]);
      if (replaced !== undefined) this.push([replaced, replaced, topic, "phx_close", {}]);
      if (this.closesEveryJoin) this.close(topic);
      return;
    }
    this.push([joinRef, ref, topic, "phx_reply", { status: "ok", response: {} }]);
    if (event === "phx_leave" && this.joinRefs.get(topic) === joinRef) this.close(topic);
  }

  close(topic: string): void {
    const joinRef = this.joinRefs.get(topic);
    this.joinRefs.delete(topic);
    this.push([joinRef, joinRef, topic, "phx_close", {}]);
  }

  hears(topic: string): boolean {
    return this.joinRefs.has(topic);
  }

  broadcast(topic: string, event: string, payload: unknown): void {
    if (!this.hears(topic)) return;
    this.push([null, null, topic, "broadcast", { type: "broadcast", event, payload }]);
  }

  private push(message: unknown[]): void {
    const socket = this.socket;
    if (socket === null) return;
    this.carry(socket, () => socket.onmessage?.(new MessageEvent("message", { data: JSON.stringify(message) })));
  }
}

function socketTo(server: RealtimeServer) {
  return class FakeSocket implements WebSocketLike {
    readonly CONNECTING = 0;
    readonly OPEN = 1;
    readonly CLOSING = 2;
    readonly CLOSED = 3;
    readonly protocol = "";
    readonly url: string;
    readyState = 0;
    onopen: WebSocketLike["onopen"] = null;
    onmessage: WebSocketLike["onmessage"] = null;
    onclose: WebSocketLike["onclose"] = null;
    onerror: WebSocketLike["onerror"] = null;

    constructor(address: string | URL) {
      this.url = String(address);
      setTimeout(() => {
        this.readyState = this.OPEN;
        server.open(this);
        this.onopen?.(new Event("open"));
      }, 0);
    }

    send(data: string): void {
      server.carry(this, () => server.receive(data));
    }

    close(): void {
      this.readyState = this.CLOSING;
      setTimeout(() => {
        this.readyState = this.CLOSED;
        this.onclose?.(Object.assign(new Event("close"), { code: 1000, reason: "", wasClean: true }));
      }, 0);
    }

    addEventListener(): void {}
    removeEventListener(): void {}
  };
}
