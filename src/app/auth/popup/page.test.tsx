import { describe, it, expect, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { router } from "@/test/next-navigation";

vi.mock("@/shared/backend/supabase-browser", () => ({
  createClient: () => ({ auth: {} }),
}));

const mockCompleteGoogleRedirect = vi.fn<() => Promise<{ signedIn: boolean; next: string }>>();
vi.mock("@/account/infrastructure/native-sign-in", () => ({
  completeGoogleRedirect: () => mockCompleteGoogleRedirect(),
}));

import AuthPopupPage from "./page";

describe("google redirect return page", () => {
  it("continues to the onboarding decision with the destination it stored", async () => {
    mockCompleteGoogleRedirect.mockResolvedValue({ signedIn: true, next: "/join/abc123" });
    render(<AuthPopupPage />);

    await waitFor(() => {
      expect(router.replace).toHaveBeenCalledWith(`/auth/continue?next=${encodeURIComponent("/join/abc123")}`);
    });
  });

  it("sends a failed sign-in back to the sign-in screen with the destination it stored", async () => {
    mockCompleteGoogleRedirect.mockResolvedValue({ signedIn: false, next: "/join/abc123?handoff=1" });
    render(<AuthPopupPage />);

    await waitFor(() => {
      expect(router.replace).toHaveBeenCalledWith("/auth?error=callback_failed&next=%2Fjoin%2Fabc123%3Fhandoff%3D1");
    });
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("sends a thrown exchange back to the sign-in screen", async () => {
    mockCompleteGoogleRedirect.mockRejectedValue(new Error("offline"));
    render(<AuthPopupPage />);

    await waitFor(() => {
      expect(router.replace).toHaveBeenCalledWith("/auth?error=callback_failed");
    });
  });
});
