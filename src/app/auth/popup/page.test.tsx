import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, waitFor } from "@testing-library/react";

const mockReplace = vi.fn();
const mockRefresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mockReplace, refresh: mockRefresh }),
}));

vi.mock("@/shared/backend/supabase-browser", () => ({
  createClient: () => ({ auth: {} }),
}));

const mockCompleteGoogleRedirect = vi.fn<() => Promise<{ signedIn: boolean; next: string }>>();
vi.mock("@/account/infrastructure/native-sign-in", () => ({
  completeGoogleRedirect: () => mockCompleteGoogleRedirect(),
}));

import AuthPopupPage from "./page";

describe("google redirect return page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("continues to the onboarding decision with the destination it stored", async () => {
    mockCompleteGoogleRedirect.mockResolvedValue({ signedIn: true, next: "/join/abc123" });
    render(<AuthPopupPage />);

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith(
        `/auth/continue?next=${encodeURIComponent("/join/abc123")}`,
      );
    });
  });

  it("sends a failed sign-in back to the sign-in screen with the destination it stored", async () => {
    mockCompleteGoogleRedirect.mockResolvedValue({ signedIn: false, next: "/join/abc123?handoff=1" });
    render(<AuthPopupPage />);

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/auth?error=callback_failed&next=%2Fjoin%2Fabc123%3Fhandoff%3D1");
    });
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it("sends a thrown exchange back to the sign-in screen", async () => {
    mockCompleteGoogleRedirect.mockRejectedValue(new Error("offline"));
    render(<AuthPopupPage />);

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/auth?error=callback_failed");
    });
  });
});
