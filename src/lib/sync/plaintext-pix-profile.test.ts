import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PixVaultV1 } from "@/lib/e2ee/pix-vault";
import { useAppStore } from "@/stores/app-store";
import type { Me } from "@/types/ledger";
import { savePlaintextProfilePix, selectPlaintextOwnPix } from "./plaintext-pix-profile";

const { updatePixKeyMock } = vi.hoisted(() => ({ updatePixKeyMock: vi.fn() }));

vi.mock("@/app/app/profile/actions", () => ({ updatePixKey: updatePixKeyMock }));

const ME_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ID = "22222222-2222-4222-8222-222222222222";
const HINT = "0f1e2d3c...e1f0";
const PIX: PixVaultV1 = { v: 1, type: "random", key: "0f1e2d3c-4b5a-6978-8976-a5b4c3d2e1f0" };

const ME: Me = {
  id: ME_ID,
  handle: "alice",
  name: "Alice",
  avatarUrl: null,
  isBot: false,
  email: "alice@example.com",
  pixKeyType: null,
  pixKeyHint: null,
  onboarded: true,
  notificationPreferences: {},
};

beforeEach(() => {
  updatePixKeyMock.mockReset();
  useAppStore.setState({ me: ME });
});

describe("selectPlaintextOwnPix", () => {
  it("reports loading until the profile is known", () => {
    useAppStore.setState({ me: null });
    expect(selectPlaintextOwnPix(useAppStore.getState())).toEqual({ kind: "loading" });
  });

  it("maps an empty hint to missing and a stored hint to ready", () => {
    expect(selectPlaintextOwnPix(useAppStore.getState())).toEqual({ kind: "missing" });
    useAppStore.setState({ me: { ...ME, pixKeyType: "random", pixKeyHint: HINT } });
    expect(selectPlaintextOwnPix(useAppStore.getState())).toEqual({
      kind: "ready",
      type: "random",
      hint: HINT,
    });
  });

  it("defaults the type to email when a hint has none", () => {
    useAppStore.setState({ me: { ...ME, pixKeyHint: "a***@example.com" } });
    expect(selectPlaintextOwnPix(useAppStore.getState())).toEqual({
      kind: "ready",
      type: "email",
      hint: "a***@example.com",
    });
  });

  it("returns the same status object for the same profile", () => {
    useAppStore.setState({ me: { ...ME, pixKeyType: "random", pixKeyHint: HINT } });
    const first = selectPlaintextOwnPix(useAppStore.getState());
    expect(selectPlaintextOwnPix(useAppStore.getState())).toBe(first);
  });
});

describe("savePlaintextProfilePix", () => {
  it.each([
    ["Sessao expirada", "unauthenticated"],
    ["Dados incompletos", "invalid_argument"],
    ["Chave Pix invalida para o tipo selecionado", "invalid_argument"],
    ["Falha inesperada", "unknown"],
  ])("maps the refusal %s to the %s code", async (error, code) => {
    updatePixKeyMock.mockResolvedValueOnce({ error });
    await expect(savePlaintextProfilePix(ME_ID, PIX)).rejects.toMatchObject({ code });
  });

  it("patches the profile only for the account that saved", async () => {
    updatePixKeyMock
      .mockResolvedValueOnce({ pixKeyType: "random", pixKeyHint: HINT })
      .mockResolvedValueOnce({ pixKeyType: "email", pixKeyHint: "b***@example.com" });
    await savePlaintextProfilePix(ME_ID, PIX);
    expect(updatePixKeyMock.mock.calls[0]?.[0]).toBe(ME_ID);
    expect(updatePixKeyMock.mock.calls[0]?.[1].get("pixKey")).toBe(PIX.key);
    expect(useAppStore.getState().me).toMatchObject({ pixKeyType: "random", pixKeyHint: HINT });
    await savePlaintextProfilePix(OTHER_ID, PIX);
    expect(useAppStore.getState().me).toMatchObject({ pixKeyType: "random", pixKeyHint: HINT });
  });
});
