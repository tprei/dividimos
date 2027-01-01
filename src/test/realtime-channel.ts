import type { RealtimeChannel } from "@supabase/supabase-js";
import { expect } from "vitest";

type Payload = Record<string, unknown>;

// Every deadline below is wall-clock time against a real socket: Realtime sends no answer for a refused
// join or an event that never comes, and fake timers cannot drive the server.

export function joinOutcome(channel: RealtimeChannel, timeoutMs = 6_000): Promise<"subscribed" | "denied"> {
  const { promise, resolve } = Promise.withResolvers<"subscribed" | "denied">();
  const timer = setTimeout(() => resolve("denied"), timeoutMs);
  channel.subscribe((status) => {
    if (status === "SUBSCRIBED") {
      clearTimeout(timer);
      resolve("subscribed");
    } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
      clearTimeout(timer);
      resolve("denied");
    }
  });
  return promise;
}

/** For a join that has to succeed. A server still warming up looks like a denial, so each attempt takes a new channel. */
export async function joinSubscribed(makeChannel: () => RealtimeChannel): Promise<RealtimeChannel> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const channel = makeChannel();
    if ((await joinOutcome(channel, 4_000)) === "subscribed") return channel;
    await channel.unsubscribe();
  }
  throw new Error("the private channel did not subscribe");
}

/** The first `event` after this call. `matching` skips the ones it returns false for. */
export function nextBroadcast(
  channel: RealtimeChannel,
  event: string,
  { timeoutMs = 8_000, matching = () => true }: { timeoutMs?: number; matching?: (payload: Payload) => boolean } = {},
): Promise<{ payload: Payload; receivedAt: number }> {
  const { promise, resolve, reject } = Promise.withResolvers<{ payload: Payload; receivedAt: number }>();
  const timer = setTimeout(() => reject(new Error(`missing ${event} broadcast`)), timeoutMs);
  channel.on("broadcast", { event }, ({ payload }) => {
    if (!matching(payload)) return;
    clearTimeout(timer);
    resolve({ payload, receivedAt: performance.now() });
  });
  return promise;
}

/** Passes when `windowMs` go by without `event`. */
export function expectNoBroadcast(channel: RealtimeChannel, event: string, windowMs: number): Promise<void> {
  return expect(nextBroadcast(channel, event, { timeoutMs: windowMs })).rejects.toThrow(`missing ${event} broadcast`);
}

/** Records `event` from the moment it is made, so nothing sent before `next` is lost. */
export function channelObserver(channel: RealtimeChannel, event: string) {
  const seen: Payload[] = [];
  const waiters: Array<(payload: Payload) => void> = [];
  channel.on("broadcast", { event }, ({ payload }) => {
    const wake = waiters.shift();
    if (wake) wake(payload);
    else seen.push(payload);
  });

  function next(timeoutMs = 8_000): Promise<Payload> {
    const pending = seen.shift();
    if (pending) return Promise.resolve(pending);
    const { promise, resolve, reject } = Promise.withResolvers<Payload>();
    const wake = (payload: Payload) => {
      clearTimeout(timer);
      resolve(payload);
    };
    const timer = setTimeout(() => {
      waiters.splice(waiters.indexOf(wake), 1);
      reject(new Error(`missing ${event} on ${channel.topic}`));
    }, timeoutMs);
    waiters.push(wake);
    return promise;
  }

  return {
    next,
    expectNone: (windowMs: number): Promise<void> => expect(next(windowMs)).rejects.toThrow(`missing ${event}`),
  };
}
