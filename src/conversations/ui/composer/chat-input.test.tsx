import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, it, expect, vi } from "vitest";
import { ChatInput } from "./chat-input";

const mutations = vi.hoisted(() => ({ abandonChatDraft: vi.fn(), isChatDraftRevoked: vi.fn(() => false) }));
vi.mock("@/conversations/application/send-message", () => mutations);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("ChatInput", () => {
  it("renders textarea and send button", () => {
    render(<ChatInput groupId="group-1" onSend={vi.fn()} />);

    expect(
      screen.getByPlaceholderText("Mensagem..."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Enviar mensagem" }),
    ).toBeInTheDocument();
  });

  it("send button is disabled when input is empty", () => {
    render(<ChatInput groupId="group-1" onSend={vi.fn()} />);

    const button = screen.getByRole("button", { name: "Enviar mensagem" });
    expect(button).toBeDisabled();
  });

  it("send button is enabled when input has text", async () => {
    const user = userEvent.setup();
    render(<ChatInput groupId="group-1" onSend={vi.fn()} />);

    const textarea = screen.getByPlaceholderText("Mensagem...");
    await user.type(textarea, "Olá");

    const button = screen.getByRole("button", { name: "Enviar mensagem" });
    expect(button).not.toBeDisabled();
  });

  it("calls onSend with trimmed content and a draft id on button click", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<ChatInput groupId="group-1" onSend={onSend} />);

    const textarea = screen.getByPlaceholderText("Mensagem...");
    await user.type(textarea, "  Olá mundo  ");

    const button = screen.getByRole("button", { name: "Enviar mensagem" });
    await user.click(button);

    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith("Olá mundo", expect.any(String));
    });
  });

  it("clears input after successful send", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<ChatInput groupId="group-1" onSend={onSend} />);

    const textarea = screen.getByPlaceholderText("Mensagem...");
    await user.type(textarea, "Olá");
    await user.click(
      screen.getByRole("button", { name: "Enviar mensagem" }),
    );

    await waitFor(() => {
      expect(textarea).toHaveValue("");
    });
  });
  it("keeps input and reports a failed send", async () => {
    const error = new Error("offline");
    const onSend = vi.fn().mockRejectedValue(error);
    const onError = vi.fn();
    const user = userEvent.setup();
    render(<ChatInput groupId="group-1" onSend={onSend} onError={onError} />);

    const textarea = screen.getByPlaceholderText("Mensagem...");
    await user.type(textarea, "Olá");
    await user.click(screen.getByRole("button", { name: "Enviar mensagem" }));

    await waitFor(() => {
      expect(onError).toHaveBeenCalledWith(error);
      expect(textarea).toHaveValue("Olá");
    });
    expect(screen.getByRole("button", { name: "Enviar mensagem" })).not.toBeDisabled();
  });

  it("sends on Enter key (without Shift)", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<ChatInput groupId="group-1" onSend={onSend} />);

    const textarea = screen.getByPlaceholderText("Mensagem...");
    await user.type(textarea, "Olá");
    await user.keyboard("{Enter}");

    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith("Olá", expect.any(String));
    });
  });

  it("does not send on Shift+Enter (allows newline)", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<ChatInput groupId="group-1" onSend={onSend} />);

    const textarea = screen.getByPlaceholderText("Mensagem...");
    await user.type(textarea, "Olá");
    await user.keyboard("{Shift>}{Enter}{/Shift}");

    expect(onSend).not.toHaveBeenCalled();
  });

  it("does not send whitespace-only messages", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<ChatInput groupId="group-1" onSend={onSend} />);

    const textarea = screen.getByPlaceholderText("Mensagem...");
    await user.type(textarea, "   ");

    const button = screen.getByRole("button", { name: "Enviar mensagem" });
    expect(button).toBeDisabled();
  });

  it("disables input when disabled prop is true", () => {
    render(<ChatInput groupId="group-1" onSend={vi.fn()} disabled />);

    const textarea = screen.getByPlaceholderText("Mensagem...");
    expect(textarea).toBeDisabled();
  });

  it("sends the characters an IME still holds in marked text", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<ChatInput groupId="group-1" onSend={onSend} />);

    const textarea = screen.getByPlaceholderText<HTMLTextAreaElement>("Mensagem...");
    await user.type(textarea, "Ol");
    fireEvent.compositionStart(textarea);
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(textarea, "Ola");
    fireEvent.click(screen.getByRole("button", { name: "Enviar mensagem" }));

    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith("Ola", expect.any(String));
    });
  });

  it("an Enter that confirms an IME candidate does not send", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<ChatInput groupId="group-1" onSend={onSend} />);

    const textarea = screen.getByPlaceholderText("Mensagem...");
    await user.type(textarea, "ni hao");
    fireEvent.keyDown(textarea, { key: "Enter", isComposing: true });
    fireEvent.keyDown(textarea, { key: "Enter", keyCode: 229 });

    expect(onSend).not.toHaveBeenCalled();
  });
});

describe("ChatInput draft identity", () => {
  it("reuses one draft id across retries of the same text and abandons it on a semantic edit", async () => {
    const onSend = vi.fn().mockRejectedValue(new Error("offline"));
    const user = userEvent.setup();
    render(<ChatInput groupId="group-1" onSend={onSend} />);

    const textarea = screen.getByPlaceholderText("Mensagem...");
    await user.type(textarea, "Oi");
    await user.click(screen.getByRole("button", { name: "Enviar mensagem" }));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole("button", { name: "Enviar mensagem" }));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(2));

    const firstId = onSend.mock.calls[0]![1];
    expect(onSend.mock.calls[1]![1]).toBe(firstId);
    expect(mutations.abandonChatDraft).not.toHaveBeenCalled();

    await user.type(textarea, "!");
    expect(mutations.abandonChatDraft).toHaveBeenCalledWith("group-1", firstId);

    await user.click(screen.getByRole("button", { name: "Enviar mensagem" }));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(3));
    expect(onSend.mock.calls[2]![1]).not.toBe(firstId);
  });

  it("retires the draft id after a delivered send and abandons nothing on unmount", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    const utils = render(<ChatInput groupId="group-1" onSend={onSend} />);
    const textarea = screen.getByPlaceholderText("Mensagem...");
    await user.type(textarea, "Oi");
    await user.click(screen.getByRole("button", { name: "Enviar mensagem" }));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    const firstId = onSend.mock.calls[0]![1];

    // A delivered send retires the draft: the next identical text is new.
    await user.type(textarea, "Oi");
    await user.click(screen.getByRole("button", { name: "Enviar mensagem" }));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(2));
    expect(onSend.mock.calls[1]![1]).not.toBe(firstId);
    expect(mutations.abandonChatDraft).not.toHaveBeenCalled();
    utils.unmount();
    expect(mutations.abandonChatDraft).not.toHaveBeenCalled();
  });

  it("blocks a second submit fired synchronously while the first is in flight", async () => {
    const gate = Promise.withResolvers<void>();
    const onSend = vi.fn().mockReturnValue(gate.promise);
    render(<ChatInput groupId="group-1" onSend={onSend} />);

    const textarea = screen.getByPlaceholderText("Mensagem...");
    fireEvent.change(textarea, { target: { value: "Oi" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar mensagem" }));
    fireEvent.click(screen.getByRole("button", { name: "Enviar mensagem" }));
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSend).toHaveBeenCalledTimes(1);

    gate.resolve(undefined);
    await waitFor(() => expect(textarea).toHaveValue(""));
  });

  it("abandons a retained failed draft when the composer unmounts", async () => {
    const onSend = vi.fn().mockRejectedValue(new Error("offline"));
    const user = userEvent.setup();
    const utils = render(<ChatInput groupId="group-1" onSend={onSend} />);

    const textarea = screen.getByPlaceholderText("Mensagem...");
    await user.type(textarea, "Oi");
    await user.click(screen.getByRole("button", { name: "Enviar mensagem" }));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    const id = onSend.mock.calls[0]![1];

    utils.unmount();
    expect(mutations.abandonChatDraft).toHaveBeenCalledWith("group-1", id);
  });
});
