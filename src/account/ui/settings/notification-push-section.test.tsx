import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UsePushNotificationsReturn } from "@/notifications/ui/use-push-notifications";
import { useAppStore } from "@/store/app-store";
import { NotificationPushSection } from "./notification-push-section";

const unsubscribe = vi.fn<() => Promise<void>>();
const SUBSCRIBED: UsePushNotificationsReturn = {
  permission: "granted",
  isSubscribed: true,
  isLoading: false,
  isInitializing: false,
  isNative: false,
  error: null,
  retry: vi.fn(),
  subscribe: vi.fn(),
  unsubscribe,
};

beforeEach(() => {
  localStorage.clear();
  useAppStore.setState({
    me: {
      id: "u1",
      name: "Ana",
      handle: "ana",
      email: "ana@test.com",
      avatarUrl: null,
      isBot: false,
      onboarded: true,
      notificationPreferences: {},
    },
  });
  vi.useFakeTimers({ toFake: ["Date"], now: 1_800_000_000_000 });
});

describe("NotificationPushSection", () => {
  it("counts turning notifications off as closing the prompt", async () => {
    const user = userEvent.setup();
    render(
      <NotificationPushSection
        push={SUBSCRIBED}
        preview={{ available: false, enabled: false, isLoading: false, error: null, setEnabled: vi.fn() }}
      />,
    );

    await user.click(screen.getByRole("switch"));

    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(localStorage.getItem("dividimos.prompts.closed")).toBe('{"accounts":{"u1":{"notify":1800000000000}}}');
    vi.useRealTimers();
  });
});
