import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { router } from "@/test/next-navigation";

const decodeHolder = vi.hoisted(() => ({ payload: "" }));

vi.mock("@/shared/backend/supabase-browser", () => ({
  createClient: () => ({ auth: {} }),
}));

const mockGoogleSignIn = vi.fn();
const mockAppleSignIn = vi.fn();
const mockIsNativePlatform = vi.fn(() => true);
const mockIsAppleSignInAvailable = vi.fn(() => false);
const mockIsNativeGoogleSignInAvailable = vi.fn(() => true);
const mockStartGoogleRedirect = vi.fn<(next: string) => Promise<void>>(async () => undefined);

vi.mock("@/account/infrastructure/native-sign-in", () => ({
  googleSignIn: () => mockGoogleSignIn(),
  appleSignIn: () => mockAppleSignIn(),
  isAppleSignInAvailable: () => mockIsAppleSignInAvailable(),
  isNativeGoogleSignInAvailable: () => mockIsNativeGoogleSignInAvailable(),
  prepareGoogleSignIn: async () => undefined,
  startGoogleRedirect: (next: string) => mockStartGoogleRedirect(next),
}));
vi.mock("@/shared/device/native-platform", () => ({
  isNativePlatform: () => mockIsNativePlatform(),
}));

const mockStoreAppleAuthorization = vi.fn();
vi.mock("@/account/application/store-apple-credential", () => ({
  storeAppleAuthorization: (code: string | null) => mockStoreAppleAuthorization(code),
}));

import { AuthPanel } from "./auth-panel";

describe("sign-in destination", () => {
  beforeEach(() => {
    mockGoogleSignIn.mockResolvedValue({
      status: "signed_in",
      provider: "google",
      authorizationCode: null,
    });
    mockAppleSignIn.mockResolvedValue({
      status: "signed_in",
      provider: "apple",
      authorizationCode: "apple-auth-code",
    });
    mockIsNativePlatform.mockReturnValue(true);
    mockIsAppleSignInAvailable.mockReturnValue(false);
    mockIsNativeGoogleSignInAvailable.mockReturnValue(true);
    decodeHolder.payload = "";
    window.history.replaceState(null, "", "?next=/join/abc123");
  });

  it("keeps a failed Google sign-in inline and allows retry", async () => {
    mockGoogleSignIn.mockResolvedValueOnce({ status: "failed", reason: "rejected" });
    render(<AuthPanel />);
    fireEvent.click(screen.getByRole("button", { name: /google/i }));
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.getByRole("button", { name: /google/i })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: /google/i }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/auth/continue?next=%2Fjoin%2Fabc123"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("routes a sign-in through the onboarding decision, keeping the destination", async () => {
    render(<AuthPanel />);

    fireEvent.click(screen.getByRole("button", { name: /google/i }));

    await waitFor(() => {
      expect(router.replace).toHaveBeenCalled();
    });

    // Going straight to /join/<token> would run the membership mutation
    // before a brand-new user has onboarded.
    const target = router.replace.mock.calls[0]?.[0] as string;
    expect(target).toBe(`/auth/continue?next=${encodeURIComponent("/join/abc123")}`);
  });

  it("refuses an external destination before redirecting", async () => {
    window.history.replaceState(null, "", "?next=https://evil.example.com/steal");
    render(<AuthPanel />);

    fireEvent.click(screen.getByRole("button", { name: /google/i }));

    await waitFor(() => {
      expect(router.replace).toHaveBeenCalled();
    });

    const target = router.replace.mock.calls[0]?.[0] as string;
    expect(target).toBe(`/auth/continue?next=${encodeURIComponent("/app")}`);
  });

  it("hands the sanitized destination to the web redirect instead of navigating itself", async () => {
    mockIsNativePlatform.mockReturnValue(false);
    window.history.replaceState(null, "", "?next=https://evil.example.com/steal");
    render(<AuthPanel />);

    fireEvent.click(screen.getByRole("button", { name: /google/i }));

    await waitFor(() => {
      expect(mockStartGoogleRedirect).toHaveBeenCalledWith("/app");
    });
    expect(mockGoogleSignIn).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });
});

describe("Sign in with Apple behavior", () => {
  beforeEach(() => {
    mockIsNativePlatform.mockReturnValue(true);
    mockIsAppleSignInAvailable.mockReturnValue(true);
    mockIsNativeGoogleSignInAvailable.mockReturnValue(true);
    window.history.replaceState(null, "", "?next=/app/groups");
  });

  it("renders Apple button above Google on iOS", () => {
    render(<AuthPanel />);
    const buttons = screen.getAllByRole("button");
    const appleBtn = screen.getByRole("button", { name: /apple/i });
    const googleBtn = screen.getByRole("button", { name: /google/i });
    expect(appleBtn).toBeInTheDocument();
    expect(googleBtn).toBeInTheDocument();
    expect(buttons.indexOf(appleBtn)).toBeLessThan(buttons.indexOf(googleBtn));
  });

  it("does not render Apple button when isAppleSignInAvailable is false", () => {
    mockIsAppleSignInAvailable.mockReturnValue(false);
    render(<AuthPanel />);
    expect(screen.queryByRole("button", { name: /apple/i })).not.toBeInTheDocument();
  });

  it("hides Google button on native when isNativeGoogleSignInAvailable is false", () => {
    mockIsNativeGoogleSignInAvailable.mockReturnValue(false);
    render(<AuthPanel />);
    expect(screen.queryByRole("button", { name: /google/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /apple/i })).toBeInTheDocument();
  });

  it("disables both buttons while Apple sign-in is pending", async () => {
    let resolveApple!: (val: unknown) => void;
    mockAppleSignIn.mockReturnValue(
      new Promise((res) => {
        resolveApple = res;
      }),
    );
    render(<AuthPanel />);

    const appleBtn = screen.getByRole("button", { name: /apple/i });
    const googleBtn = screen.getByRole("button", { name: /google/i });

    fireEvent.click(appleBtn);

    expect(appleBtn).toBeDisabled();
    expect(googleBtn).toBeDisabled();

    resolveApple({ status: "cancelled" });
    await waitFor(() => {
      expect(appleBtn).toBeEnabled();
      expect(googleBtn).toBeEnabled();
    });
  });

  it("disables both buttons while Google sign-in is pending", async () => {
    let resolveGoogle!: (val: unknown) => void;
    mockGoogleSignIn.mockReturnValue(
      new Promise((res) => {
        resolveGoogle = res;
      }),
    );
    render(<AuthPanel />);

    const appleBtn = screen.getByRole("button", { name: /apple/i });
    const googleBtn = screen.getByRole("button", { name: /google/i });

    fireEvent.click(googleBtn);

    expect(appleBtn).toBeDisabled();
    expect(googleBtn).toBeDisabled();

    resolveGoogle({ status: "cancelled" });
    await waitFor(() => {
      expect(appleBtn).toBeEnabled();
      expect(googleBtn).toBeEnabled();
    });
  });

  it("clears pending silently on user cancellation without showing error", async () => {
    mockAppleSignIn.mockResolvedValueOnce({ status: "cancelled" });
    render(<AuthPanel />);

    fireEvent.click(screen.getByRole("button", { name: /apple/i }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /apple/i })).toBeEnabled();
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows an error banner when Apple sign-in fails", async () => {
    mockAppleSignIn.mockResolvedValueOnce({ status: "failed", reason: "network" });
    render(<AuthPanel />);

    fireEvent.click(screen.getByRole("button", { name: /apple/i }));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("stores Apple's authorization code and keeps the destination on success", async () => {
    mockAppleSignIn.mockResolvedValueOnce({
      status: "signed_in",
      provider: "apple",
      authorizationCode: "apple-auth-code",
    });
    render(<AuthPanel />);

    fireEvent.click(screen.getByRole("button", { name: /apple/i }));

    await waitFor(() => {
      expect(router.replace).toHaveBeenCalledWith("/auth/continue?next=%2Fapp%2Fgroups");
      expect(router.refresh).toHaveBeenCalled();
    });
    expect(mockStoreAppleAuthorization).toHaveBeenCalledWith("apple-auth-code");
  });
});

describe("callback failure alert", () => {
  beforeEach(() => {
    decodeHolder.payload = "";
  });

  it("dismisses the alert and keeps next while dropping error", () => {
    window.history.replaceState(null, "", "?error=callback_failed&next=/join/test");
    render(<AuthPanel />);

    fireEvent.click(screen.getByRole("button", { name: "Dispensar aviso" }));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(router.replace).toHaveBeenCalledWith("/auth?next=%2Fjoin%2Ftest");
  });

  it("renders nothing for an unrecognized error value", () => {
    window.history.replaceState(null, "", "?error=random_error");
    render(<AuthPanel />);

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("joining a room without an account", () => {
  it("offers it beside the ways to sign in", () => {
    render(<AuthPanel />);

    expect(screen.getByRole("link", { name: "Entrar em sala" })).toHaveAttribute("href", "/sala");
  });
});
