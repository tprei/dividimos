import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor, act, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { ReceiptText } from "lucide-react";
import { ChatAiInput } from "./chat-ai-input";
import {
  __resetAiConsentForTests,
  grantAiConsent,
  revokeAiConsent,
} from "@/expenses/infrastructure/ai-consent";
import { useAppStore } from "@/store/app-store";
import type { Me } from "@/people/domain/person";
import type { TypedExpense } from "@/expenses/domain/parsed-expense";

const mutations = vi.hoisted(() => ({ abandonChatDraft: vi.fn(), isChatDraftRevoked: vi.fn(() => false) }));
vi.mock("@/conversations/application/send-message", () => mutations);

const { playSound } = vi.hoisted(() => ({ playSound: vi.fn<(name: string) => void>() }));
vi.mock("@/shared/device/sounds", () => ({ playSound }));

const mockResult: TypedExpense = {
  title: "Uber",
  amountCents: 2500,
  expenseType: "single_amount",
  splitType: "equal",
  allocations: [],
  items: [],
  participants: [],
  payerHandle: "SELF",
  merchantName: null,
  confidence: "high",
};

const defaultProps = {
  groupId: "group-1",
  onStartDraft: vi.fn(),
  onConfirmDraft: vi.fn().mockResolvedValue({ expenseId: "expense-1" }),
  onEditDraft: vi.fn(),
  pendingDraft: null,
};

function setup(props = {}) {
  const user = userEvent.setup();
  const utils = render(<ChatAiInput {...defaultProps} {...props} />);
  return { user, ...utils };
}

async function enterAiMode(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: "Adicionar" }));
  await user.click(screen.getByRole("button", { name: "Conta com IA" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  useAppStore.setState({ me: makeMe("user-a") });
  grantAiConsent("user-a");
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  __resetAiConsentForTests();
  useAppStore.setState({ me: null });
  vi.restoreAllMocks();
});

describe("ChatAiInput", () => {

  it("lists AI by name after the chat's own actions, behind the plus", async () => {
    const onSelect = vi.fn();
    const { user } = setup({ menu: [{ label: "Dividir conta", icon: ReceiptText, onSelect }] });
    expect(screen.queryByRole("button", { name: "Conta com IA" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Adicionar" }));
    const menu = within(screen.getByRole("dialog", { name: "Adicionar" }));
    expect(menu.getAllByRole("button").map((item) => item.textContent)).toEqual(["Dividir conta", "Conta com IA"]);

    await user.click(menu.getByRole("button", { name: "Dividir conta" }));
    expect(onSelect).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Adicionar" })).toBeNull());
  });

  it("shows AI mode lit in place of the plus and leaves it from there", async () => {
    const { user } = setup();
    await enterAiMode(user);

    expect(screen.queryByRole("button", { name: "Adicionar" })).toBeNull();
    expect(screen.getByRole("textbox", { name: "Descrever conta com IA" })).toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: "Desativar IA", pressed: true });

    await user.click(toggle);
    expect(screen.getByRole("button", { name: "Adicionar" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Mensagem" })).toBeInTheDocument();
  });

  it("calls onSend when submitting in normal mode", async () => {
    const onSend = vi.fn().mockResolvedValue({ ok: true });
    const { user } = setup({ onSend });

    await user.type(screen.getByTestId("chat-input"), "Olá");
    await user.click(screen.getByTestId("send-button"));

    expect(onSend).toHaveBeenCalledWith("Olá", expect.any(String));
  });

  it("keeps the authored text when onSend rejects", async () => {
    const onSend = vi.fn().mockRejectedValue(new Error("send failed"));
    const { user } = setup({ onSend });

    await user.type(screen.getByTestId("chat-input"), "Olá");
    await user.click(screen.getByTestId("send-button"));

    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith("Olá", expect.any(String));
    });
    expect(screen.getByTestId("chat-input")).toHaveValue("Olá");
  });

  it("calls parse API when submitting in AI mode", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockResult),
    });
    vi.stubGlobal("fetch", fetchMock);

    const { user } = setup();

    await enterAiMode(user);
    await user.type(screen.getByTestId("chat-input"), "uber 25 eu paguei");
    await user.click(screen.getByTestId("send-button"));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/chat/parse",
        expect.objectContaining({ method: "POST" }),
      );
    });
  });

  it("shows the parsing skeleton and a busy send button while loading", async () => {
    let resolve!: (v: unknown) => void;
    const fetchMock = vi.fn().mockReturnValue(
      new Promise((r) => {
        resolve = r;
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { user } = setup();

    await enterAiMode(user);
    await user.type(screen.getByTestId("chat-input"), "uber 25");
    await user.click(screen.getByTestId("send-button"));

    expect(screen.getByTestId("parsing-skeleton")).toBeInTheDocument();
    expect(screen.getByTestId("send-button")).toBeDisabled();
    expect(screen.getByTestId("send-button")).toHaveAttribute("aria-busy", "true");

    resolve({
      ok: true,
      json: () => Promise.resolve(mockResult),
    });

    await waitFor(() => {
      expect(screen.queryByTestId("parsing-skeleton")).not.toBeInTheDocument();
    });
  });

  it("shows draft card after successful parse", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockResult),
      }),
    );

    const { user } = setup();

    await enterAiMode(user);
    await user.type(screen.getByTestId("chat-input"), "uber 25");
    await user.click(screen.getByTestId("send-button"));

    await waitFor(() => {
      expect(screen.getByTestId("chat-draft-card")).toBeInTheDocument();
    });

    expect(screen.getByTestId("draft-title")).toHaveTextContent("Uber");
  });

  it("calls onConfirmDraft when confirm button clicked, awaits it, and clears the draft only on success", async () => {
    const onConfirmDraft = vi.fn().mockResolvedValue({ expenseId: "expense-1" });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockResult),
      }),
    );

    const { user } = setup({ onConfirmDraft });

    await enterAiMode(user);
    await user.type(screen.getByTestId("chat-input"), "uber 25");
    await user.click(screen.getByTestId("send-button"));

    await waitFor(() => {
      expect(screen.getByTestId("draft-confirm-button")).toBeInTheDocument();
    });

    await user.click(screen.getByTestId("draft-confirm-button"));
    expect(onConfirmDraft).toHaveBeenCalledWith(mockResult);

    // Committed: the draft card clears.
    await waitFor(() => {
      expect(screen.queryByTestId("chat-draft-card")).not.toBeInTheDocument();
    });
    expect(playSound.mock.calls).toEqual([["nota"]]);
  });

  it("clears the draft without the saved sound when the bill still has to be finished in the wizard", async () => {
    const onConfirmDraft = vi.fn().mockResolvedValue({ openedWizard: true });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(mockResult) }));
    const { user } = setup({ onConfirmDraft });
    await enterAiMode(user);
    await user.type(screen.getByTestId("chat-input"), "uber 25");
    await user.click(screen.getByTestId("send-button"));
    await user.click(await screen.findByTestId("draft-confirm-button"));

    await waitFor(() => expect(screen.queryByTestId("chat-draft-card")).not.toBeInTheDocument());
    expect(playSound).not.toHaveBeenCalled();
  });

  it("retains the reviewed draft and shows the error inline when confirmation is rejected", async () => {
    const onConfirmDraft = vi.fn().mockResolvedValue({ error: "Muitas requisições." });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockResult),
      }),
    );

    const { user } = setup({ onConfirmDraft });

    await enterAiMode(user);
    await user.type(screen.getByTestId("chat-input"), "uber 25");
    await user.click(screen.getByTestId("send-button"));

    await waitFor(() => {
      expect(screen.getByTestId("draft-confirm-button")).toBeInTheDocument();
    });

    await user.click(screen.getByTestId("draft-confirm-button"));

    await waitFor(() => {
      expect(screen.getByTestId("draft-error")).toHaveTextContent("Muitas requisições.");
    });

    // Rejected: the reviewed draft card stays visible (not silently reset).
    expect(screen.getByTestId("chat-draft-card")).toBeInTheDocument();
    expect(screen.getByTestId("draft-title")).toHaveTextContent("Uber");
    expect(playSound).not.toHaveBeenCalled();
  });

  it("disables the confirm button while a confirmation is in flight (blocks duplicate submits)", async () => {
    let resolveConfirm: (value: { expenseId: string }) => void = () => {};
    const onConfirmDraft = vi.fn(
      () => new Promise<{ expenseId: string }>((resolve) => { resolveConfirm = resolve; }),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockResult),
      }),
    );

    const { user } = setup({ onConfirmDraft });

    await enterAiMode(user);
    await user.type(screen.getByTestId("chat-input"), "uber 25");
    await user.click(screen.getByTestId("send-button"));

    await waitFor(() => {
      expect(screen.getByTestId("draft-confirm-button")).toBeInTheDocument();
    });

    await user.click(screen.getByTestId("draft-confirm-button"));

    await waitFor(() => {
      expect(screen.getByTestId("draft-confirm-button")).toBeDisabled();
    });
    expect(onConfirmDraft).toHaveBeenCalledTimes(1);

    resolveConfirm({ expenseId: "expense-1" });
    await waitFor(() => {
      expect(screen.queryByTestId("chat-draft-card")).not.toBeInTheDocument();
    });
  });

  it("calls onEditDraft when edit button clicked", async () => {
    const onEditDraft = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockResult),
      }),
    );

    const { user } = setup({ onEditDraft });

    await enterAiMode(user);
    await user.type(screen.getByTestId("chat-input"), "uber 25");
    await user.click(screen.getByTestId("send-button"));

    await waitFor(() => {
      expect(screen.getByTestId("draft-edit-button")).toBeInTheDocument();
    });

    await user.click(screen.getByTestId("draft-edit-button"));
    expect(onEditDraft).toHaveBeenCalledWith(mockResult);
  });

  it("goes back to normal messages once the draft is discarded", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockResult),
      }),
    );
    const onSend = vi.fn().mockResolvedValue({ ok: true });
    const { user } = setup({ onSend });

    await enterAiMode(user);
    await user.type(screen.getByTestId("chat-input"), "uber 25");
    await user.click(screen.getByTestId("send-button"));
    await user.click(await screen.findByRole("button", { name: "Descartar" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Descartar" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "Adicionar" })).toBeInTheDocument());
    await user.type(screen.getByTestId("chat-input"), "oi");
    await user.click(screen.getByTestId("send-button"));
    expect(onSend).toHaveBeenCalledWith("oi", expect.any(String));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("shows error state when parse fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        json: () => Promise.resolve({ error: "Erro ao processar mensagem" }),
      }),
    );

    const { user } = setup();

    await enterAiMode(user);
    await user.type(screen.getByTestId("chat-input"), "xyz");
    await user.click(screen.getByTestId("send-button"));

    await waitFor(() => {
      expect(screen.getByTestId("parse-error")).toBeInTheDocument();
    });
  });

  it("send button disabled when input is empty", () => {
    setup();
    expect(screen.getByTestId("send-button")).toBeDisabled();
  });

  it("pressing Enter submits in normal mode", async () => {
    const onSend = vi.fn().mockResolvedValue({ ok: true });
    const { user } = setup({ onSend });

    await user.type(screen.getByTestId("chat-input"), "Oi{Enter}");
    expect(onSend).toHaveBeenCalledWith("Oi", expect.any(String));
  });

  it("sends the characters an IME still holds in marked text", async () => {
    const onSend = vi.fn().mockResolvedValue({ ok: true });
    const { user } = setup({ onSend });

    const input = screen.getByTestId<HTMLInputElement>("chat-input");
    await user.type(input, "Ol");
    fireEvent.compositionStart(input);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "Ola");
    fireEvent.click(screen.getByTestId("send-button"));

    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith("Ola", expect.any(String));
    });
  });

  it("an Enter that confirms an IME candidate does not send", async () => {
    const onSend = vi.fn().mockResolvedValue({ ok: true });
    const { user } = setup({ onSend });

    const input = screen.getByTestId("chat-input");
    await user.type(input, "ni hao");
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });

    expect(onSend).not.toHaveBeenCalled();
  });

  it("says when a message starts a new bill, and only then", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(mockResult) }));
    const onStartDraft = vi.fn();
    const onConfirmDraft = vi.fn().mockResolvedValue({ error: "Grupo travado" });
    const { user } = setup({ onStartDraft, onConfirmDraft });
    await enterAiMode(user);
    await user.type(screen.getByTestId("chat-input"), "uber 25");
    expect(onStartDraft).not.toHaveBeenCalled();
    await user.click(screen.getByTestId("send-button"));
    expect(onStartDraft).toHaveBeenCalledTimes(1);

    await user.click(await screen.findByTestId("draft-confirm-button"));
    await user.click(await screen.findByTestId("draft-confirm-button"));
    expect(onConfirmDraft).toHaveBeenCalledTimes(2);
    expect(onStartDraft).toHaveBeenCalledTimes(1);
  });

  it("clears a draft that turns out saved after its answer was lost, and keeps one refused by its retry", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(mockResult) }));
    const onConfirmDraft = vi.fn().mockResolvedValue({ unresolved: true });
    const { user, rerender } = setup({ onConfirmDraft });
    const show = (status: "confirming" | "unknown" | null) => rerender(
      <ChatAiInput
        {...defaultProps}
        onConfirmDraft={onConfirmDraft}
        pendingDraft={status === null ? null : { view: mockResult, status }}
      />,
    );
    await enterAiMode(user);
    await user.type(screen.getByTestId("chat-input"), "uber 25");
    await user.click(screen.getByTestId("send-button"));
    await user.click(await screen.findByTestId("draft-confirm-button"));

    show("unknown");
    show("confirming");
    show(null);
    expect(screen.getByTestId("chat-draft-card")).toBeInTheDocument();

    show("unknown");
    show(null);
    await waitFor(() => expect(screen.queryByTestId("chat-draft-card")).not.toBeInTheDocument());
    expect(screen.getByRole("textbox", { name: "Mensagem" })).toBeInTheDocument();
  });

  it("keeps a pending draft locked with confirm enabled while unknown", () => {
    setup({ pendingDraft: { view: mockResult, status: "unknown" } });

    expect(screen.getByTestId("draft-unknown")).toBeInTheDocument();
    expect(screen.getByTestId("draft-edit-button")).toBeDisabled();
    expect(screen.getByTestId("draft-confirm-button")).toBeEnabled();
  });
});

function makeMe(id: string): Me {
  return {
    id,
    email: `${id}@example.com`,
    handle: id,
    name: id,
    avatarUrl: null,
    isBot: false,
    onboarded: true,
    notificationPreferences: {},
  };
}

describe("send acknowledgement", () => {
  it("keeps the text until the send is acknowledged, then clears it", async () => {
    const gate = Promise.withResolvers<{ ok: true }>();
    const onSend = vi.fn().mockReturnValue(gate.promise);
    const { user } = setup({ onSend });

    const input = screen.getByTestId("chat-input") as HTMLInputElement;
    await user.type(input, "Oi");
    await user.click(screen.getByTestId("send-button"));

    // Still in flight: discarding the text now would lose it on failure.
    expect(input.value).toBe("Oi");

    gate.resolve({ ok: true });
    await waitFor(() => expect(input.value).toBe(""));
  });

  it("preserves the exact text and shows a retry when the send fails", async () => {
    const onSend = vi
      .fn()
      .mockResolvedValue({ ok: false, message: "Sem conexão." });
    const { user } = setup({ onSend });

    const input = screen.getByTestId("chat-input") as HTMLInputElement;
    await user.type(input, "  Oi  tudo bem");
    await user.click(screen.getByTestId("send-button"));

    await waitFor(() => {
      expect(screen.getByTestId("send-error")).toBeInTheDocument();
    });
    // Whitespace the user typed is untouched, so retrying sends the same thing.
    expect(input.value).toBe("  Oi  tudo bem");
    expect(onSend).toHaveBeenCalledWith("Oi  tudo bem", expect.any(String));
  });

  it("locks out a second submit while the first is in flight", async () => {
    const gate = Promise.withResolvers<{ ok: true }>();
    const onSend = vi.fn().mockReturnValue(gate.promise);
    const { user } = setup({ onSend });

    await user.type(screen.getByTestId("chat-input"), "Oi");
    await user.click(screen.getByTestId("send-button"));
    await user.click(screen.getByTestId("send-button"));

    expect(onSend).toHaveBeenCalledTimes(1);

    gate.resolve({ ok: true });
    await waitFor(() => {
      expect((screen.getByTestId("chat-input") as HTMLInputElement).value).toBe("");
    });
  });

  it("does not overwrite newer text typed while the send was in flight", async () => {
    const gate = Promise.withResolvers<{ ok: true }>();
    const onSend = vi.fn().mockReturnValue(gate.promise);
    const { user } = setup({ onSend });

    const input = screen.getByTestId("chat-input") as HTMLInputElement;
    await user.type(input, "primeira");
    await user.click(screen.getByTestId("send-button"));
    await user.type(input, " e segunda");

    gate.resolve({ ok: true });
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));

    // The success belongs to an older edit generation, so it must not clear
    // what the user has typed since.
    expect(input.value).toBe("primeira e segunda");
  });

  it("clears the sent text when the IME commits it after the send", async () => {
    const gate = Promise.withResolvers<{ ok: true }>();
    const onSend = vi.fn().mockReturnValue(gate.promise);
    const { user } = setup({ onSend });

    const input = screen.getByTestId<HTMLInputElement>("chat-input");
    await user.type(input, "Ol");
    fireEvent.compositionStart(input);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "Ola");
    fireEvent.click(screen.getByTestId("send-button"));
    fireEvent.compositionEnd(input);
    fireEvent.change(input, { target: { value: "Ola" } });

    gate.resolve({ ok: true });
    await waitFor(() => expect(input.value).toBe(""));
    expect(onSend).toHaveBeenCalledWith("Ola", expect.any(String));
  });

  it("treats a thrown send as failure and keeps the text", async () => {
    const onSend = vi.fn().mockRejectedValue(new Error("boom"));
    const { user } = setup({ onSend });

    const input = screen.getByTestId("chat-input") as HTMLInputElement;
    await user.type(input, "Oi{Enter}");

    await waitFor(() => {
      expect(screen.getByTestId("send-error")).toBeInTheDocument();
    });
    expect(input.value).toBe("Oi");
  });
});

describe("ChatAiInput AI consent gate", () => {
  it("asks before entering AI mode and declines back to normal without parsing", async () => {
    __resetAiConsentForTests();
    const { user } = setup();
    await enterAiMode(user);

    expect(screen.getByText("Usar IA no Dividimos?")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Desativar IA", hidden: true })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Continuar sem IA" }));

    expect(screen.queryByText("Usar IA no Dividimos?")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Adicionar" })).toBeInTheDocument();
    expect(vi.mocked(globalThis.fetch)).not.toHaveBeenCalled();
  });

  it("enters AI mode after accepting the consent dialog", async () => {
    __resetAiConsentForTests();
    const { user } = setup();
    await enterAiMode(user);
    await user.click(screen.getByRole("button", { name: "Permitir uso de IA" }));

    expect(screen.getByRole("button", { name: "Desativar IA", pressed: true })).toBeInTheDocument();
    expect(screen.queryByText("Usar IA no Dividimos?")).not.toBeInTheDocument();
  });

  it("declining an AI submit keeps the typed text and the normal send", async () => {
    const onSend = vi.fn().mockResolvedValue({ ok: true });
    const { user } = setup({ onSend });
    await enterAiMode(user);
    await user.type(screen.getByTestId("chat-input"), "pizza 80 com João");
    act(() => {
      revokeAiConsent("user-a");
    });

    await user.click(screen.getByTestId("send-button"));

    expect(screen.getByText("Usar IA no Dividimos?")).toBeInTheDocument();
    expect(vi.mocked(globalThis.fetch)).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Continuar sem IA" }));

    expect(screen.getByTestId("chat-input")).toHaveValue("pizza 80 com João");
    expect(screen.getByRole("button", { name: "Adicionar" })).toBeInTheDocument();

    await user.click(screen.getByTestId("send-button"));

    expect(onSend).toHaveBeenCalledWith("pizza 80 com João", expect.any(String));
    expect(vi.mocked(globalThis.fetch)).not.toHaveBeenCalled();
  });

  it("accepting an AI submit proceeds to the parse transport", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockResult),
    });
    vi.stubGlobal("fetch", fetchMock);
    const { user } = setup();
    await enterAiMode(user);
    await user.type(screen.getByTestId("chat-input"), "pizza 80 com João");
    act(() => {
      revokeAiConsent("user-a");
    });

    await user.click(screen.getByTestId("send-button"));
    await user.click(screen.getByRole("button", { name: "Permitir uso de IA" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/chat/parse",
        expect.anything(),
      );
    });
  });
});

describe("ChatAiInput draft identity", () => {
  it("retries a refused send under the same draft id and retires it on delivery", async () => {
    const onSend = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, message: "Sem conexão." })
      .mockResolvedValueOnce({ ok: false, message: "Sem conexão." })
      .mockResolvedValueOnce({ ok: true });
    const { user } = setup({ onSend });

    const input = screen.getByTestId("chat-input") as HTMLInputElement;
    await user.type(input, "Oi");
    await user.click(screen.getByTestId("send-button"));
    await user.click(screen.getByTestId("send-button"));
    await user.click(screen.getByTestId("send-button"));

    const id = onSend.mock.calls[0]![1];
    expect(onSend).toHaveBeenCalledTimes(3);
    expect(onSend.mock.calls[1]![1]).toBe(id);
    expect(onSend.mock.calls[2]![1]).toBe(id);
    expect(mutations.abandonChatDraft).not.toHaveBeenCalled();
    await waitFor(() => expect(input.value).toBe(""));

    // The delivered send retired the draft: identical text is a new message.
    await user.type(input, "Oi");
    await user.click(screen.getByTestId("send-button"));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(4));
    expect(onSend.mock.calls[3]![1]).not.toBe(id);
  });

  it("abandons the refused draft when the authored text changes", async () => {
    const onSend = vi.fn().mockResolvedValue({ ok: false, message: "Sem conexão." });
    const { user } = setup({ onSend });

    const input = screen.getByTestId("chat-input") as HTMLInputElement;
    await user.type(input, "Oi");
    await user.click(screen.getByTestId("send-button"));
    await waitFor(() => {
      expect(onSend).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("send-error")).toBeInTheDocument();
    });
    const id = onSend.mock.calls[0]![1];

    await user.type(input, "!");
    expect(mutations.abandonChatDraft).toHaveBeenCalledWith("group-1", id);

    await user.click(screen.getByTestId("send-button"));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(2));
    expect(onSend.mock.calls[1]![1]).not.toBe(id);
  });

  it("abandons a retained refused draft when the composer unmounts", async () => {
    const onSend = vi.fn().mockResolvedValue({ ok: false, message: "Sem conexão." });
    const { user, unmount } = setup({ onSend });

    const input = screen.getByTestId("chat-input") as HTMLInputElement;
    await user.type(input, "Oi");
    await user.click(screen.getByTestId("send-button"));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    const id = onSend.mock.calls[0]![1];

    unmount();
    expect(mutations.abandonChatDraft).toHaveBeenCalledWith("group-1", id);
  });
});
