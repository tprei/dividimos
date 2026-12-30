import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock dependencies
vi.mock("@/shared/backend/supabase-admin", () => ({
  createAdminClient: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@/shared/backend/server-secrets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/backend/server-secrets")>()),
  openServerSecret: vi.fn(),
}));

vi.mock("./send-web-push", () => ({
  sendPushNotification: vi.fn(),
}));

vi.mock("./send-fcm", () => ({
  sendFcmNotification: vi.fn(),
  isFcmConfigured: vi.fn(),
}));

import { createAdminClient } from "@/shared/backend/supabase-admin";
import { openServerSecret, ServerSecretError } from "@/shared/backend/server-secrets";
import { sendPushNotification } from "./send-web-push";
import { sendFcmNotification, isFcmConfigured } from "./send-fcm";
import { notifyUser } from "./notify-user";
import type { PushDevice } from "./push-devices";

const DIGEST = "\\x" + "ab".repeat(32);

function device(id: string, sealed: string, channel: string | null = "web"): PushDevice {
  return { id, subscription_encrypted: sealed, channel, endpoint_digest: DIGEST } as PushDevice;
}

const sealedPreview = {
  v: 1 as const,
  groupId: "group-1",
  epoch: 2,
  eventId: 7,
  kind: "expense_created" as const,
  ct: "Y3Q",
};
const webPreview = { namespace: "https://example.supabase.co", sealed: sealedPreview };

describe("notifyUser", () => {
  const mockDelete = vi.fn();
  const mockIn = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();

    // Chain: admin.from("push_subscriptions").delete().in(...)
    mockIn.mockResolvedValue({ error: null });
    mockDelete.mockReturnValue({ in: mockIn });
    vi.mocked(createAdminClient).mockReturnValue({ from: () => ({ delete: mockDelete }) } as never);
    vi.mocked(isFcmConfigured).mockReturnValue(true);
  });

  it("returns zeros when user has no subscriptions", async () => {
    const result = await notifyUser("user-1", { title: "Hi", body: "Test" }, []);

    expect(result).toEqual({ sent: 0, cleaned: 0, failed: 0 });
  });

  it("sends to all valid web subscriptions", async () => {
    const subJson = JSON.stringify({ endpoint: "https://fcm.example.com/abc" });
    vi.mocked(openServerSecret).mockReturnValue(subJson);
    vi.mocked(sendPushNotification).mockResolvedValue({ status: "accepted" });

    const result = await notifyUser("user-1", { title: "Hi", body: "Test" }, [
      device("sub-1", "encrypted-1"),
      device("sub-2", "encrypted-2"),
    ]);

    expect(result).toEqual({ sent: 2, cleaned: 0, failed: 0 });
    expect(sendPushNotification).toHaveBeenCalledTimes(2);
    expect(sendFcmNotification).not.toHaveBeenCalled();
  });

  it("sends to FCM subscriptions via sendFcmNotification", async () => {
    vi.mocked(openServerSecret).mockReturnValue("device-token-123");
    vi.mocked(sendFcmNotification).mockResolvedValue(true);

    const payload = { title: "Hi", body: "Test" };
    const result = await notifyUser("user-1", payload, [device("sub-1", "encrypted-fcm-token", "fcm")]);

    expect(result).toEqual({ sent: 1, cleaned: 0, failed: 0 });
    expect(sendFcmNotification).toHaveBeenCalledWith("device-token-123", payload);
    expect(sendPushNotification).not.toHaveBeenCalled();
  });

  it("gives the web preview only to the web subscription of its recipient", async () => {
    const webSubJson = JSON.stringify({ endpoint: "https://push.example.com/abc" });
    vi.mocked(openServerSecret).mockReturnValue(webSubJson);
    vi.mocked(sendPushNotification).mockResolvedValue({ status: "accepted" });

    const payload = { title: "Dividimos", body: "Nova atividade em um grupo", tag: "event-7" };
    const result = await notifyUser("user-1", payload, [device("sub-1", "encrypted-web")], webPreview);

    expect(result).toEqual({ sent: 1, cleaned: 0, failed: 0 });
    expect(sendPushNotification).toHaveBeenCalledWith(webSubJson, payload, {
      ...webPreview,
      recipientUserId: "user-1",
    });
  });

  it("never hands the web preview to FCM subscriptions", async () => {
    vi.mocked(openServerSecret).mockReturnValue("device-token-123");
    vi.mocked(sendFcmNotification).mockResolvedValue(true);

    const payload = { title: "Dividimos", body: "Nova atividade em um grupo", tag: "event-7" };
    const result = await notifyUser("user-1", payload, [device("sub-1", "encrypted-fcm-token", "fcm")], webPreview);

    expect(result).toEqual({ sent: 1, cleaned: 0, failed: 0 });
    expect(sendFcmNotification).toHaveBeenCalledWith("device-token-123", payload);
    expect(sendPushNotification).not.toHaveBeenCalled();
  });

  it("routes web and FCM subscriptions to correct senders", async () => {
    const webSubJson = JSON.stringify({ endpoint: "https://push.example.com/abc" });

    vi.mocked(openServerSecret).mockImplementation((_scope, encrypted: string) => {
      if (encrypted === "encrypted-web") return webSubJson;
      if (encrypted === "encrypted-fcm") return "device-token-456";
      throw new Error("unknown");
    });

    vi.mocked(sendPushNotification).mockResolvedValue({ status: "accepted" });
    vi.mocked(sendFcmNotification).mockResolvedValue(true);

    const payload = { title: "Hi", body: "Test" };
    const result = await notifyUser("user-1", payload, [
      device("web-1", "encrypted-web"),
      device("fcm-1", "encrypted-fcm", "fcm"),
    ]);

    expect(result).toEqual({ sent: 2, cleaned: 0, failed: 0 });
    expect(sendPushNotification).toHaveBeenCalledWith(webSubJson, payload, undefined);
    expect(sendFcmNotification).toHaveBeenCalledWith("device-token-456", payload);
  });

  it("reports an unconfigured FCM provider as a failure, not a silent success", async () => {
    vi.mocked(isFcmConfigured).mockReturnValue(false);

    vi.mocked(openServerSecret).mockReturnValue("device-token");

    const result = await notifyUser("user-1", { title: "Hi", body: "Test" }, [device("fcm-1", "encrypted-fcm", "fcm")]);

    expect(result).toEqual({ sent: 0, cleaned: 0, failed: 1 });
    expect(sendFcmNotification).not.toHaveBeenCalled();
  });

  it("cleans up stale subscriptions (410/404)", async () => {
    const subJson = JSON.stringify({ endpoint: "https://fcm.example.com/abc" });
    vi.mocked(openServerSecret).mockReturnValue(subJson);
    vi.mocked(sendPushNotification)
      .mockResolvedValueOnce({ status: "accepted" })
      .mockResolvedValueOnce({ status: "stale" });

    const result = await notifyUser("user-1", { title: "Hi", body: "Test" }, [
      device("sub-1", "encrypted-1"),
      device("sub-2", "encrypted-2"),
    ]);

    expect(result).toEqual({ sent: 1, cleaned: 1, failed: 0 });
    expect(mockDelete).toHaveBeenCalled();
    expect(mockIn).toHaveBeenCalledWith("id", ["sub-2"]);
  });
  it("retains web subscriptions after transient failures", async () => {
    vi.mocked(openServerSecret).mockReturnValue(JSON.stringify({ endpoint: "https://fcm.example.com/abc" }));
    vi.mocked(sendPushNotification).mockResolvedValue({ status: "failed" });

    const result = await notifyUser("user-1", { title: "Hi", body: "Test" }, [device("sub-1", "encrypted-1")]);

    expect(result).toEqual({ sent: 0, cleaned: 0, failed: 1 });
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it("cleans up stale FCM subscriptions", async () => {
    vi.mocked(openServerSecret).mockReturnValue("stale-device-token");
    vi.mocked(sendFcmNotification).mockResolvedValue(false);

    const result = await notifyUser("user-1", { title: "Hi", body: "Test" }, [device("fcm-1", "encrypted-fcm", "fcm")]);

    expect(result).toEqual({ sent: 0, cleaned: 1, failed: 0 });
    expect(mockIn).toHaveBeenCalledWith("id", ["fcm-1"]);
  });

  it("cleans up subscriptions that fail to decrypt", async () => {
    vi.mocked(openServerSecret).mockImplementation(() => {
      throw new ServerSecretError("server_secret_invalid", "sealed wire does not match this scope or key");
    });

    const result = await notifyUser("user-1", { title: "Hi", body: "Test" }, [device("sub-1", "corrupted")]);

    expect(result).toEqual({ sent: 0, cleaned: 1, failed: 0 });
    expect(sendPushNotification).not.toHaveBeenCalled();
  });

  it("keeps subscriptions when the server secret keyset is unavailable", async () => {
    vi.mocked(openServerSecret).mockImplementation(() => {
      throw new ServerSecretError("server_secret_key_unavailable", "keyset is not configured");
    });

    const result = await notifyUser("user-1", { title: "Hi", body: "Test" }, [device("sub-1", "sealed")]);

    expect(result).toEqual({ sent: 0, cleaned: 0, failed: 1 });
    expect(mockDelete).not.toHaveBeenCalled();
    expect(sendPushNotification).not.toHaveBeenCalled();
  });

  it("defaults to web channel when channel is null", async () => {
    const subJson = JSON.stringify({ endpoint: "https://push.example.com/abc" });
    vi.mocked(openServerSecret).mockReturnValue(subJson);
    vi.mocked(sendPushNotification).mockResolvedValue({ status: "accepted" });

    const result = await notifyUser("user-1", { title: "Hi", body: "Test" }, [device("sub-1", "encrypted-1", null)]);

    expect(result).toEqual({ sent: 1, cleaned: 0, failed: 0 });
    expect(sendPushNotification).toHaveBeenCalledWith(subJson, { title: "Hi", body: "Test" }, undefined);
    expect(sendFcmNotification).not.toHaveBeenCalled();
  });

  it("settles every device: valid ones send, stale ones are cleaned, failures are reported", async () => {
    vi.mocked(openServerSecret).mockImplementation((_scope, v: string) => v);
    vi.mocked(sendPushNotification).mockImplementation(async (sub: string) => {
      if (sub === "e1") return { status: "accepted" as const };
      if (sub === "e2") return { status: "stale" as const };
      // A provider that throws must not take its siblings down.
      throw new Error("provider exploded");
    });

    const result = await notifyUser("user-1", { title: "Hi", body: "Test" }, [
      device("ok", "e1"),
      device("gone", "e2"),
      device("flaky", "e3"),
    ]);

    expect(result).toEqual({ sent: 1, cleaned: 1, failed: 1 });
    // Cleanup still runs even though a sibling rejected.
    expect(mockIn).toHaveBeenCalledWith("id", ["gone"]);
  });
});
