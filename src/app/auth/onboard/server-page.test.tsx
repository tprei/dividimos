import { Children, isValidElement, type ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "@/types/ledger";
import type { OnboardingInput } from "./types";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  createClient: vi.fn(),
  resolveAuthProfile: vi.fn(),
  completeOnboarding: vi.fn().mockResolvedValue(undefined),
  redirect: vi.fn((destination: string): never => {
    throw new Error(`REDIRECT:${destination}`);
  }),
}));

vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/auth", () => ({ resolveAuthProfile: mocks.resolveAuthProfile }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("./actions", () => ({ completeOnboarding: mocks.completeOnboarding }));

import OnboardPage from "./page";

const profile = (overrides: Partial<Me> = {}): Me => ({
  id: "user-a",
  handle: "ana_costa",
  name: "Ana Costa",
  avatarUrl: null,
  isBot: false,
  email: "ana@example.com",
  pixKeyType: null,
  pixKeyHint: null,
  onboarded: false,
  notificationPreferences: {},
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createClient.mockResolvedValue({
    auth: { getUser: mocks.getUser },
  });
  mocks.getUser.mockResolvedValue({ data: { user: { id: "user-a" } }, error: null });
  mocks.resolveAuthProfile.mockResolvedValue({ kind: "ok", me: profile() });
});


describe("server onboarding boundary", () => {
  async function renderedForm(next: string) {
    const result = await OnboardPage({ searchParams: Promise.resolve({ next }) });
    const form = Children.toArray(result.props.children).find(
      (
        child,
      ): child is ReactElement<{
        submit: (input: OnboardingInput) => Promise<unknown>;
        next?: string;
      }> =>
        isValidElement<{ submit?: unknown; next?: unknown }>(child) &&
        typeof child.props.submit === "function",
    );
    if (!form) throw new Error("onboarding form missing from the page");
    return form;
  }

  it("passes verified identity and destination through the server action closure", async () => {
    const form = await renderedForm("/groups");
    expect(form.props).toMatchObject({ next: "/groups" });

    await form.props.submit({ handle: "ana_costa", name: "Ana Costa", pix: null });

    expect(mocks.completeOnboarding).toHaveBeenCalledWith("user-a", "/groups", expect.any(FormData));
    const formData = mocks.completeOnboarding.mock.calls[0][2] as FormData;
    expect(formData.get("intent")).toBe("skip");
    expect(formData.get("handle")).toBe("ana_costa");
    expect(formData.get("name")).toBe("Ana Costa");
  });

  it("sends a Pix key as the fields the onboarding action reads", async () => {
    const form = await renderedForm("/groups");

    await form.props.submit({
      handle: "ana_costa",
      name: "Ana Costa",
      pix: { v: 1, type: "random", key: "0f1e2d3c-4b5a-6978-8976-a5b4c3d2e1f0" },
    });

    const formData = mocks.completeOnboarding.mock.calls[0][2] as FormData;
    expect(formData.get("intent")).toBeNull();
    expect(formData.get("pixKeyType")).toBe("random");
    expect(formData.get("pixKey")).toBe("0f1e2d3c-4b5a-6978-8976-a5b4c3d2e1f0");
  });

  it("does not render the form when the profile is already onboarded", async () => {
    mocks.resolveAuthProfile.mockResolvedValue({ kind: "ok", me: profile({ onboarded: true }) });

    await expect(
      OnboardPage({ searchParams: Promise.resolve({ next: "/groups" }) }),
    ).rejects.toThrow("REDIRECT:/groups");
  });

  it("sends a missing session to auth with the full safe destination", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });

    await expect(
      OnboardPage({ searchParams: Promise.resolve({ next: "/invite?token=abc" }) }),
    ).rejects.toThrow("REDIRECT:/auth?next=%2Finvite%3Ftoken%3Dabc");

    expect(mocks.resolveAuthProfile).not.toHaveBeenCalled();
  });
});
