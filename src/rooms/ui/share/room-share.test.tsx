import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { shareKeyedLinkToWhatsApp } from "@/shared/device/share";
import { RoomShare } from "./room-share";

vi.mock("@/shared/device/share", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  shareKeyedLinkToWhatsApp: vi.fn(),
}));

const url = "https://dividimos.test/room/room-id#token";
const props = {
  url,
  open: true,
  onOpenChange: vi.fn(),
  rotating: false,
  rotationDisabled: false,
  errorMessage: null,
  onRotate: vi.fn(),
  selfParticipantId: "viewer",
  primary: true,
};

beforeEach(() => {
  vi.mocked(shareKeyedLinkToWhatsApp).mockReset().mockResolvedValue("dismissed");
  vi.spyOn(window, "open").mockImplementation(() => null);
});

describe("RoomShare", () => {
  it("shows the latest activity inside the invite dialog", () => {
    render(
      <RoomShare
        {...props}
        latestActivity={{
          kind: "joined",
          revision: 2,
          observedAt: Date.parse("2026-09-21T14:32:00Z"),
          burstStartedAt: Date.parse("2026-09-21T14:32:00Z"),
          participantIds: ["person-1"],
        }}
        participants={[
          {
            id: "person-1",
            ordinal: 0,
            displayName: "Bia",
            avatarUrl: null,
            isGuest: true,
            erased: false,
            removed: false,
            done: false,
          },
        ]}
        items={[]}
        connected
      />,
    );

    expect(screen.getByText("Bia entrou")).toBeInTheDocument();
    expect(screen.getByText("Bia entrou")).toHaveAttribute("aria-live", "polite");
  });

  it("names the bill and its total under the code", () => {
    render(<RoomShare {...props} roomTitle="Bar do Zé" totalCents={19800} />);

    expect(screen.getByText("Bar do Zé")).toBeInTheDocument();
    expect(screen.getByText(/R\$\s*198,00/)).toBeInTheDocument();
  });

  it("shows the code and the number together", async () => {
    render(<RoomShare {...props} number={{ state: { status: "ready", digits: "4827" }, onRenew: vi.fn() }} />);

    expect(await screen.findByRole("img", { name: "QR code do convite" })).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Número da sala" })).getByText("4827")).toBeInTheDocument();
  });

  it.each([
    ["expired", { status: "expired" as const }, "Esse número venceu", "Novo número"],
    ["could not be made", { status: "failed" as const, message: "Sem conexão." }, "Sem conexão.", "Tentar de novo"],
  ])("keeps the code usable when the number %s, and offers another", async (_, state, message, action) => {
    const user = userEvent.setup();
    const onRenew = vi.fn();
    render(<RoomShare {...props} number={{ state, onRenew }} />);

    expect(await screen.findByRole("img", { name: "QR code do convite" })).toBeInTheDocument();
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Número da sala" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: action }));
    expect(onRenew).toHaveBeenCalledOnce();
  });

  it("sends the keyed room link through the platform router, never in a WhatsApp text URL", async () => {
    const user = userEvent.setup();
    render(<RoomShare {...props} roomTitle="Bar do Zé" totalCents={19800} />);

    await user.click(screen.getByRole("button", { name: "Mandar no WhatsApp" }));

    expect(shareKeyedLinkToWhatsApp).toHaveBeenCalledExactlyOnceWith({
      message: 'Marque o que você consumiu em "Bar do Zé" no Dividimos!',
      url: "https://dividimos.test/room/room-id#token",
    });
    expect(window.open).not.toHaveBeenCalled();
  });
});
