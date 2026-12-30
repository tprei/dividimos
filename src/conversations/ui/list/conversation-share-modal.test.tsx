import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import toast from "react-hot-toast";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { isContactPickerSupported, pickContacts } from "@/people/infrastructure/phone-contacts";
import type { Me } from "@/people/domain/person";
import { qrShape } from "@/shared/ui/qr-shape";
import { ConversationShareModal } from "./conversation-share-modal";
import type * as QrModule from "@/shared/ui/qr-shape";

vi.mock("@/shared/ui/qr-shape", async (importOriginal) => ({
  ...(await importOriginal<typeof QrModule>()),
  qrShape: vi.fn(() => Promise.resolve({ size: 21, path: "M0 0h7v1H0z" })),
}));

vi.mock("react-hot-toast", () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/people/infrastructure/phone-contacts", () => ({
  isContactPickerSupported: vi.fn(() => false),
  pickContacts: vi.fn(),
}));

const ME: Me = {
  id: "user-me",
  handle: "larasouza",
  name: "Lara Souza",
  avatarUrl: null,
  isBot: false,
  email: "lara@example.com",
  onboarded: true,
  notificationPreferences: { expenses: true, settlements: true, nudges: true },
};

const open = vi.spyOn(window, "open").mockImplementation(() => null);

beforeEach(() => {
  open.mockClear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(isContactPickerSupported).mockReturnValue(false);
});

describe("ConversationShareModal", () => {
  it("shows the person's own code, name and handle", async () => {
    render(<ConversationShareModal open onClose={vi.fn()} me={ME} />);

    const dialog = screen.getByRole("dialog", { name: "Seu perfil" });
    expect(dialog).toHaveTextContent("Lara Souza");
    expect(dialog).toHaveTextContent("@larasouza");
    expect(await screen.findByRole("img", { name: "QR code do perfil de Lara Souza" })).toBeInTheDocument();
    expect(qrShape).toHaveBeenCalledWith("http://localhost:3000/u/larasouza");
  });

  it("opens WhatsApp with the profile link", async () => {
    const user = userEvent.setup();
    render(<ConversationShareModal open onClose={vi.fn()} me={ME} />);

    await user.click(screen.getByRole("button", { name: "Mandar no WhatsApp" }));

    expect(open).toHaveBeenCalledExactlyOnceWith(
      "https://wa.me/?text=Me%20adiciona%20no%20Dividimos%2C%20sou%20%40larasouza%3A%0Ahttp%3A%2F%2Flocalhost%3A3000%2Fu%2Flarasouza",
      "_blank",
    );
  });

  it("opens one chat per picked contact and marks each one", async () => {
    const user = userEvent.setup();
    vi.mocked(isContactPickerSupported).mockReturnValue(true);
    vi.mocked(pickContacts).mockResolvedValue({
      status: "ok",
      contacts: [
        { name: "Ana", phone: "5511999999999" },
        { name: "Bruno", phone: "5522888888888" },
      ],
    });
    render(<ConversationShareModal open onClose={vi.fn()} me={ME} />);

    await user.click(screen.getByRole("button", { name: "Escolher dos contatos" }));
    await user.click(await screen.findByRole("button", { name: "Enviar para todos (2)" }));

    expect(open).toHaveBeenCalledTimes(2);
    expect(open.mock.calls.map(([href]) => String(href).split("?")[0])).toEqual([
      "https://wa.me/5511999999999",
      "https://wa.me/5522888888888",
    ]);
    expect(toast.success).toHaveBeenCalledWith("Abrindo WhatsApp para 2 contatos");
    await waitFor(() => expect(screen.getAllByText("Aberto")).toHaveLength(2));
  });

  it("holds the contact button while the phone's picker is open", async () => {
    const user = userEvent.setup();
    vi.mocked(isContactPickerSupported).mockReturnValue(true);
    vi.mocked(pickContacts).mockReturnValue(new Promise<never>(() => {}));
    render(<ConversationShareModal open onClose={vi.fn()} me={ME} />);

    await user.click(screen.getByRole("button", { name: "Escolher dos contatos" }));

    expect(screen.getByRole("button", { name: "Abrindo contatos…" })).toBeDisabled();
  });
});
