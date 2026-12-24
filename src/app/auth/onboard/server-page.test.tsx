import { Children, isValidElement, type ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "@/people/domain/person";
import { OnboardVaultForm } from "@/account/ui/onboarding/onboard-form-vault";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  createClient: vi.fn(),
  resolveAuthProfile: vi.fn(),
  redirect: vi.fn((destination: string): never => {
    throw new Error(`REDIRECT:${destination}`);
  }),
}));

vi.mock("@/shared/backend/supabase-server", () => ({ createClient: mocks.createClient }));
vi.mock("@/account/server/signed-in-profile", () => ({ resolveAuthProfile: mocks.resolveAuthProfile }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

import OnboardPage from "./page";

const profile = (overrides: Partial<Me> = {}): Me => ({
  id: "user-a",
  handle: "ana_costa",
  name: "Ana Costa",
  avatarUrl: null,
  isBot: false,
  email: "ana@example.com",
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
      (child): child is ReactElement<{ me: Me; next: string }> =>
        isValidElement(child) && child.type === OnboardVaultForm,
    );
    if (!form) throw new Error("onboarding form missing from the page");
    return form;
  }

  it("passes the verified identity and safe destination to the vault form", async () => {
    const form = await renderedForm("/groups");
    expect(form.props).toEqual({ me: profile(), next: "/groups" });
  });

  it("sanitizes an external destination before it reaches the vault form", async () => {
    const form = await renderedForm("https://evil.example/steal");
    expect(form.props.next).toBe("/app");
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
