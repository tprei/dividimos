import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VoiceReview } from "./voice-review";
import type { SpokenExpense } from "@/expenses/domain/parsed-expense";
import { VOICE_SELF_HANDLE } from "@/expenses/domain/spoken-self";
import { spokenExpense } from "@/test/receipt-fixtures";

const singleResult: SpokenExpense = spokenExpense({
  title: "Uber",
  amountCents: 2500,
  participants: [{ spokenName: "João", matchedHandle: "joao123", confidence: "high" }],
  merchantName: null,
});

const itemizedResult: SpokenExpense = spokenExpense({
  title: "Bar do Zé",
  amountCents: 5500,
  expenseType: "itemized",
  items: [
    { description: "Cerveja", quantity: 2000, unitPriceCents: 1500, totalCents: 3000 },
    { description: "Pizza", quantity: 1000, unitPriceCents: 2500, totalCents: 2500 },
  ],
  merchantName: "Bar do Zé",
});

const signedInUser = { id: "user-me", handle: "marina", name: "Marina Neves", avatarUrl: null, isBot: false };

const people = [
  { id: "user-joao", handle: "joao123", name: "João Silva", avatarUrl: null, isBot: false },
  { id: "user-maria", handle: "maria_s", name: "Maria Santos", avatarUrl: null, isBot: false },
];

describe("VoiceReview", () => {
  it("auto-resolves high-confidence member matches and confirms them", async () => {
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    render(
      <VoiceReview me={signedInUser} result={singleResult} people={people} onConfirm={onConfirm} onCancel={vi.fn()} />,
    );

    expect(screen.getByText("@joao123")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Alterar João" })).toBeInTheDocument();

    await user.click(screen.getByText("Confirmar"));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onConfirm.mock.calls[0][1]).toEqual([
      {
        type: "member",
        userId: "user-joao",
        handle: "joao123",
        name: "João Silva",
        avatarUrl: null,
      },
    ]);
  });

  it("blocks confirm and warns while participants are unresolved", () => {
    const unmatched: SpokenExpense = {
      ...singleResult,
      participants: [{ spokenName: "Maria", matchedHandle: null, confidence: "low" }],
    };
    render(<VoiceReview result={unmatched} me={signedInUser} onConfirm={vi.fn()} onCancel={vi.fn()} />);

    expect(screen.getByText("Atribua todos os participantes antes de confirmar")).toBeInTheDocument();
    expect(screen.getByText("Confirmar").closest("button")).toBeDisabled();
  });

  it("knows a guest the group already has by the name that was spoken", async () => {
    const lu = { id: "guest-lu", name: "Lu", handle: "", avatarUrl: null, isBot: false, guestLabel: "Lu" };
    const spoken: SpokenExpense = {
      ...singleResult,
      participants: [{ spokenName: "lu", matchedHandle: null, confidence: "low" }],
    };
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    render(
      <VoiceReview
        me={signedInUser}
        result={spoken}
        people={[...people, lu]}
        inGroup
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByText("Convidado existente")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Confirmar" }));
    expect(onConfirm.mock.calls[0][1]).toEqual([{ type: "guest", name: "Lu", guestId: "guest-lu" }]);
  });

  it.each([
    ["the parser is sure it is the member", { spokenName: "João", matchedHandle: "joao123", confidence: "high" }],
    ["the parser does not know", { spokenName: "João", matchedHandle: null, confidence: "low" }],
  ] as const)("asks who it is when a member and a guest have the spoken name and %s", async (_, participant) => {
    const joao = { id: "guest-joao", name: "João", handle: "", avatarUrl: null, isBot: false, guestLabel: "João" };
    const spoken: SpokenExpense = { ...singleResult, participants: [participant] };
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    render(
      <VoiceReview
        me={signedInUser}
        result={spoken}
        people={[...people, joao]}
        inGroup
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Confirmar" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Atribuir João" }));
    await user.click(screen.getByRole("button", { name: /Convidado existente/ }));
    await user.click(screen.getByRole("button", { name: "Confirmar" }));

    expect(onConfirm.mock.calls[0][1]).toEqual([{ type: "guest", name: "João", guestId: "guest-joao" }]);
  });

  it.each(["@joao123", "João Silva"])("takes the member when %j says which João it is", (spokenName) => {
    const guests = ["guest-1", "guest-2"].map((id) => ({
      id,
      name: "João",
      handle: "",
      avatarUrl: null,
      isBot: false,
      guestLabel: "João",
    }));
    const spoken: SpokenExpense = {
      ...singleResult,
      participants: [{ spokenName, matchedHandle: "joao123", confidence: "high" }],
    };
    render(
      <VoiceReview
        me={signedInUser}
        result={spoken}
        people={[...people, ...guests]}
        inGroup
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: `Alterar ${spokenName}` })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirmar" })).toBeEnabled();
  });

  it("asks when two guests have the name the parser gave to a member", () => {
    const guests = [
      ["guest-1", "João"],
      ["guest-2", "João 2"],
    ].map(([id, guestLabel]) => ({ id, name: "João", handle: "", avatarUrl: null, isBot: false, guestLabel }));
    render(
      <VoiceReview
        me={signedInUser}
        result={singleResult}
        people={[...people, ...guests]}
        inGroup
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Atribuir João" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirmar" })).toBeDisabled();
  });

  it("opens the member picker from Atribuir", async () => {
    const unmatched: SpokenExpense = {
      ...singleResult,
      participants: [{ spokenName: "Pedro", matchedHandle: null, confidence: "low" }],
    };
    const user = userEvent.setup();
    render(
      <VoiceReview
        me={signedInUser}
        result={unmatched}
        people={people}
        inGroup
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Atribuir Pedro" }));

    expect(screen.getByRole("dialog", { name: "Quem é Pedro?" })).toBeInTheDocument();
    expect(screen.getByText("Pessoas do grupo")).toBeInTheDocument();
    expect(screen.getByText("João Silva")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Sou eu/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Adicionar Pedro como convidado" })).toBeInTheDocument();
  });

  it("passes the exact member when an unresolved participant is matched", async () => {
    const unmatched: SpokenExpense = {
      ...singleResult,
      participants: [{ spokenName: "Pedro", matchedHandle: null, confidence: "low" }],
    };
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    render(
      <VoiceReview me={signedInUser} result={unmatched} people={people} onConfirm={onConfirm} onCancel={vi.fn()} />,
    );

    await user.click(screen.getByRole("button", { name: "Atribuir Pedro" }));
    await user.click(screen.getByText("Maria Santos"));

    expect(screen.getByText("@maria_s")).toBeInTheDocument();
    expect(screen.queryByText("Atribua todos os participantes antes de confirmar")).not.toBeInTheDocument();

    await user.click(screen.getByText("Confirmar"));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onConfirm.mock.calls[0][1]).toEqual([
      {
        type: "member",
        userId: "user-maria",
        handle: "maria_s",
        name: "Maria Santos",
        avatarUrl: null,
      },
    ]);
  });

  it("passes a guest when the participant is added as convidado", async () => {
    const unmatched: SpokenExpense = {
      ...singleResult,
      participants: [{ spokenName: "Pedro", matchedHandle: null, confidence: "low" }],
    };
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    render(
      <VoiceReview me={signedInUser} result={unmatched} people={people} onConfirm={onConfirm} onCancel={vi.fn()} />,
    );

    await user.click(screen.getByRole("button", { name: "Atribuir Pedro" }));
    await user.click(screen.getByRole("button", { name: "Adicionar Pedro como convidado" }));

    expect(screen.getByText("Novo convidado")).toBeInTheDocument();
    expect(screen.queryByText("Atribua todos os participantes antes de confirmar")).not.toBeInTheDocument();

    await user.click(screen.getByText("Confirmar"));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onConfirm.mock.calls[0][1]).toEqual([{ type: "guest", name: "Pedro" }]);
  });

  it("assigns a participant to the signed-in user from Sou eu and keeps one entry per person", async () => {
    const unmatched: SpokenExpense = {
      ...singleResult,
      participants: [
        { spokenName: "Eu", matchedHandle: VOICE_SELF_HANDLE, confidence: "high" },
        { spokenName: "Mariana", matchedHandle: null, confidence: "low" },
      ],
    };
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    render(
      <VoiceReview me={signedInUser} result={unmatched} people={people} onConfirm={onConfirm} onCancel={vi.fn()} />,
    );

    await user.click(screen.getByRole("button", { name: "Atribuir Mariana" }));
    await user.click(screen.getByRole("button", { name: /^Sou eu/ }));

    expect(screen.getAllByText("@marina")).toHaveLength(2);
    await user.click(screen.getByText("Confirmar"));
    expect(onConfirm.mock.calls[0][1]).toEqual([
      { type: "member", userId: "user-me", handle: "marina", name: "Marina Neves", avatarUrl: null },
    ]);
  });

  it("clears a resolved match and blocks confirm again", async () => {
    const user = userEvent.setup();
    render(
      <VoiceReview me={signedInUser} result={singleResult} people={people} onConfirm={vi.fn()} onCancel={vi.fn()} />,
    );

    await user.click(screen.getByRole("button", { name: "Alterar João" }));

    expect(screen.getByRole("button", { name: "Atribuir João" })).toBeInTheDocument();
    expect(screen.getByText("Atribua todos os participantes antes de confirmar")).toBeInTheDocument();
    expect(screen.getByText("Confirmar").closest("button")).toBeDisabled();
  });

  it("resolves multiple participants independently in spoken order", async () => {
    const multiUnmatched: SpokenExpense = {
      ...singleResult,
      participants: [
        { spokenName: "Ana", matchedHandle: null, confidence: "low" },
        { spokenName: "Bruno", matchedHandle: null, confidence: "low" },
      ],
    };
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    render(
      <VoiceReview
        me={signedInUser}
        result={multiUnmatched}
        people={people}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Atribuir Ana" }));
    await user.click(screen.getByText("João Silva"));

    expect(screen.getByText("Confirmar").closest("button")).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Atribuir Bruno" }));
    await user.click(screen.getByRole("button", { name: "Adicionar Bruno como convidado" }));

    expect(screen.getByText("Confirmar").closest("button")).not.toBeDisabled();

    await user.click(screen.getByText("Confirmar"));
    expect(onConfirm).toHaveBeenCalledOnce();
    const resolved = onConfirm.mock.calls[0][1];
    expect(resolved).toHaveLength(2);
    expect(resolved[0]).toMatchObject({ type: "member", name: "João Silva" });
    expect(resolved[1]).toEqual({ type: "guest", name: "Bruno" });
  });

  it("reaches onConfirm with an edited title", async () => {
    const noParticipantResult: SpokenExpense = {
      ...singleResult,
      participants: [],
    };
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    render(<VoiceReview me={signedInUser} result={noParticipantResult} onConfirm={onConfirm} onCancel={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Nome da conta: Uber" }));

    const titleInput = screen.getByRole("textbox", { name: "Nome da conta" });
    expect(titleInput).toHaveValue("Uber");
    fireEvent.change(titleInput, { target: { value: "Táxi" } });
    fireEvent.blur(titleInput);

    expect(screen.getByRole("button", { name: "Nome da conta: Táxi" })).toBeInTheDocument();

    await user.click(screen.getByText("Confirmar"));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onConfirm.mock.calls[0][0].title).toBe("Táxi");
  });

  it("reaches onConfirm with an edited amount", async () => {
    const noParticipantResult: SpokenExpense = {
      ...singleResult,
      participants: [],
    };
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    render(<VoiceReview me={signedInUser} result={noParticipantResult} onConfirm={onConfirm} onCancel={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: /Valor total: R\$\s25,00/ }));

    const amountInput = screen.getByRole("textbox", { name: "Valor total" });
    expect(amountInput).toHaveValue("25,00");
    fireEvent.change(amountInput, { target: { value: "42,50" } });

    await user.click(screen.getByText("Confirmar"));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onConfirm.mock.calls[0][0].amountCents).toBe(4250);
  });

  it("finishes a typed amount with its own OK", async () => {
    const user = userEvent.setup();
    render(
      <VoiceReview
        me={signedInUser}
        result={{ ...singleResult, participants: [] }}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: /Valor total: R\$\s25,00/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Valor total" }), { target: { value: "42,50" } });
    await user.click(screen.getByRole("button", { name: "OK" }));

    expect(screen.queryByRole("textbox", { name: "Valor total" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Valor total: R\$\s42,50/ })).toBeInTheDocument();
  });

  it("passes the original title and amount when nothing was edited", async () => {
    const noParticipantResult: SpokenExpense = {
      ...singleResult,
      participants: [],
    };
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    render(<VoiceReview me={signedInUser} result={noParticipantResult} onConfirm={onConfirm} onCancel={vi.fn()} />);

    await user.click(screen.getByText("Confirmar"));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onConfirm.mock.calls[0][0].title).toBe("Uber");
    expect(onConfirm.mock.calls[0][0].amountCents).toBe(2500);
    expect(onConfirm.mock.calls[0][0].merchantName).toBeNull();
  });

  it("blocks zero amount only for single_amount", () => {
    const zeroResult: SpokenExpense = {
      ...singleResult,
      amountCents: 0,
      participants: [],
    };
    const { unmount } = render(
      <VoiceReview result={zeroResult} me={signedInUser} onConfirm={vi.fn()} onCancel={vi.fn()} />,
    );

    expect(screen.getByText("Informe o valor antes de confirmar")).toBeInTheDocument();
    expect(screen.getByText("Confirmar").closest("button")).toBeDisabled();
    unmount();

    const itemizedZero: SpokenExpense = {
      ...itemizedResult,
      amountCents: 0,
    };
    render(<VoiceReview result={itemizedZero} me={signedInUser} onConfirm={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.queryByText("Informe o valor antes de confirmar")).not.toBeInTheDocument();
    expect(screen.getByText("Confirmar").closest("button")).not.toBeDisabled();
  });

  it("reaches onConfirm with an edited merchant", async () => {
    const merchantResult: SpokenExpense = {
      ...singleResult,
      merchantName: "Padaria Central",
      participants: [],
    };
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    render(<VoiceReview me={signedInUser} result={merchantResult} onConfirm={onConfirm} onCancel={vi.fn()} />);

    const merchantInput = screen.getByRole("textbox", { name: "Estabelecimento" });
    expect(merchantInput).toHaveValue("Padaria Central");
    fireEvent.change(merchantInput, { target: { value: "Boteco Legal" } });

    await user.click(screen.getByText("Confirmar"));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onConfirm.mock.calls[0][0].merchantName).toBe("Boteco Legal");
  });

  it("has no merchant field when the parser returned none", () => {
    render(<VoiceReview result={singleResult} me={signedInUser} onConfirm={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.queryByRole("textbox", { name: "Estabelecimento" })).not.toBeInTheDocument();
  });

  it("falls back to Sem título for an empty title", () => {
    const emptyTitleResult: SpokenExpense = {
      ...singleResult,
      title: "",
      participants: [],
    };
    render(<VoiceReview result={emptyTitleResult} me={signedInUser} onConfirm={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Nome da conta: Sem título" })).toBeInTheDocument();
  });

  it("cancels right away when the review is untouched", async () => {
    const noParticipantResult: SpokenExpense = {
      ...singleResult,
      participants: [],
    };
    const onCancel = vi.fn();
    const user = userEvent.setup();
    render(<VoiceReview me={signedInUser} result={noParticipantResult} onConfirm={vi.fn()} onCancel={onCancel} />);

    await user.click(screen.getByText("Voltar"));
    expect(onCancel).toHaveBeenCalledOnce();
    expect(screen.queryByText("Descartar o rascunho?")).not.toBeInTheDocument();
  });

  it("treats assigning a participant as an edit, so Voltar asks before discarding", async () => {
    const unmatched: SpokenExpense = {
      ...singleResult,
      participants: [{ spokenName: "Pedro", matchedHandle: null, confidence: "low" }],
    };
    const onCancel = vi.fn();
    const user = userEvent.setup();
    render(
      <VoiceReview me={signedInUser} result={unmatched} people={people} onConfirm={vi.fn()} onCancel={onCancel} />,
    );

    await user.click(screen.getByRole("button", { name: "Atribuir Pedro" }));
    await user.click(screen.getByText("Maria Santos"));

    await user.click(screen.getByText("Voltar"));
    expect(screen.getByText("Descartar o rascunho?")).toBeInTheDocument();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("finishes title editing on Enter", () => {
    const noParticipantResult: SpokenExpense = {
      ...singleResult,
      participants: [],
    };
    render(<VoiceReview result={noParticipantResult} me={signedInUser} onConfirm={vi.fn()} onCancel={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Nome da conta: Uber" }));
    const titleInput = screen.getByRole("textbox", { name: "Nome da conta" });
    fireEvent.change(titleInput, { target: { value: "Táxi" } });
    fireEvent.keyDown(titleInput, { key: "Enter" });

    expect(screen.queryByRole("textbox", { name: "Nome da conta" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Nome da conta: Táxi" })).toBeInTheDocument();
  });

  it("only cancels after the discard dialog confirms an edited review", async () => {
    const merchantResult: SpokenExpense = {
      ...singleResult,
      merchantName: "Padaria Central",
      participants: [],
    };
    const onCancel = vi.fn();
    const user = userEvent.setup();
    render(<VoiceReview me={signedInUser} result={merchantResult} onConfirm={vi.fn()} onCancel={onCancel} />);

    fireEvent.change(screen.getByRole("textbox", { name: "Estabelecimento" }), {
      target: { value: "Boteco Legal" },
    });

    await user.click(screen.getByText("Voltar"));
    expect(screen.getByText("Descartar o rascunho?")).toBeInTheDocument();
    expect(onCancel).not.toHaveBeenCalled();

    await user.click(screen.getByText("Manter rascunho"));
    expect(onCancel).not.toHaveBeenCalled();

    await user.click(screen.getByText("Voltar"));
    await user.click(screen.getByText("Descartar rascunho"));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("shows items and the quantity breakdown only for quantity above one", () => {
    render(<VoiceReview result={itemizedResult} me={signedInUser} onConfirm={vi.fn()} onCancel={vi.fn()} />);

    expect(screen.getByText("Cerveja")).toBeInTheDocument();
    expect(screen.getByText("Pizza")).toBeInTheDocument();
    expect(screen.getByText(/2x/)).toBeInTheDocument();
    expect(screen.getByText(/R\$ 15,00 un\./)).toBeInTheDocument();
    expect(screen.queryByText(/1x/)).not.toBeInTheDocument();
  });

  it("shows the suggested handle with a question mark for medium confidence", () => {
    const mediumResult: SpokenExpense = {
      ...singleResult,
      participants: [{ spokenName: "Jo", matchedHandle: "joao123", confidence: "medium" }],
    };
    render(<VoiceReview me={signedInUser} result={mediumResult} people={[]} onConfirm={vi.fn()} onCancel={vi.fn()} />);

    expect(screen.getByText("@joao123 ?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Atribuir Jo" })).toBeInTheDocument();
  });

  it("shows Não identificado for low confidence without a handle", () => {
    const lowResult: SpokenExpense = {
      ...singleResult,
      participants: [{ spokenName: "???", matchedHandle: null, confidence: "low" }],
    };
    render(<VoiceReview me={signedInUser} result={lowResult} people={[]} onConfirm={vi.fn()} onCancel={vi.fn()} />);

    expect(screen.getByText("Não identificado")).toBeInTheDocument();
  });

  it("resolves a self mention to the signed-in user", async () => {
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    const selfResult: SpokenExpense = {
      ...singleResult,
      participants: [{ spokenName: "Eu", matchedHandle: VOICE_SELF_HANDLE, confidence: "high" }],
    };
    render(
      <VoiceReview me={signedInUser} result={selfResult} people={people} onConfirm={onConfirm} onCancel={vi.fn()} />,
    );

    expect(screen.getByText("@marina")).toBeInTheDocument();
    expect(screen.queryByText(/SELF/)).not.toBeInTheDocument();

    await user.click(screen.getByText("Confirmar"));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onConfirm.mock.calls[0][1]).toEqual([
      {
        type: "member",
        userId: "user-me",
        handle: "marina",
        name: "Marina Neves",
        avatarUrl: null,
      },
    ]);
  });

  it("resolves a first-person word to the signed-in user even when the model returned no match", () => {
    const unmatchedSelf: SpokenExpense = {
      ...singleResult,
      participants: [{ spokenName: "Eu", matchedHandle: null, confidence: "low" }],
    };
    render(
      <VoiceReview me={signedInUser} result={unmatchedSelf} people={people} onConfirm={vi.fn()} onCancel={vi.fn()} />,
    );

    expect(screen.getByText("@marina")).toBeInTheDocument();
    expect(screen.queryByText("Não identificado")).not.toBeInTheDocument();
  });

  it("offers the people list without a group and assigns from it", async () => {
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    const berg = { id: "user-berg", handle: "berg", name: "Berg Lopes", avatarUrl: null, isBot: false };
    const bergResult: SpokenExpense = {
      ...singleResult,
      participants: [{ spokenName: "Lopes", matchedHandle: null, confidence: "low" }],
    };
    render(
      <VoiceReview
        me={signedInUser}
        result={bergResult}
        people={[...people, berg]}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Atribuir Lopes" }));
    expect(screen.getByText("Parece ser")).toBeInTheDocument();
    expect(screen.getByText("Outras pessoas")).toBeInTheDocument();
    expect(screen.queryByText(/pessoas do grupo/i)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Berg Lopes/ }));
    await user.click(screen.getByText("Confirmar"));
    expect(onConfirm.mock.calls[0][1]).toEqual([
      {
        type: "member",
        userId: "user-berg",
        handle: "berg",
        name: "Berg Lopes",
        avatarUrl: null,
      },
    ]);
  });

  it("does not offer the signed-in user as someone to assign", async () => {
    const user = userEvent.setup();
    const mariaResult: SpokenExpense = {
      ...singleResult,
      participants: [{ spokenName: "Mari", matchedHandle: null, confidence: "low" }],
    };
    render(
      <VoiceReview
        me={signedInUser}
        result={mariaResult}
        people={[signedInUser, ...people]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Atribuir Mari" }));

    expect(screen.getByText("João Silva")).toBeInTheDocument();
    expect(screen.queryByText("Marina Neves")).not.toBeInTheDocument();
  });

  it("resolves an unresolved participant whose spoken first name matches exactly one person", async () => {
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    const berg = { id: "user-berg", handle: "berg", name: "Berg Lopes", avatarUrl: null, isBot: false };
    const bergResult: SpokenExpense = {
      ...singleResult,
      participants: [{ spokenName: "Berg", matchedHandle: null, confidence: "low" }],
    };
    render(
      <VoiceReview
        me={signedInUser}
        result={bergResult}
        people={[...people, berg]}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByText("@berg")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Atribuir Berg" })).not.toBeInTheDocument();

    await user.click(screen.getByText("Confirmar"));
    expect(onConfirm.mock.calls[0][1]).toEqual([
      { type: "member", userId: "user-berg", handle: "berg", name: "Berg Lopes", avatarUrl: null },
    ]);
  });

  it("lists the people whose name fits the spoken name first when several share it", async () => {
    const mariaClara = { id: "user-clara", handle: "mclara", name: "Maria Clara", avatarUrl: null, isBot: false };
    const sharedResult: SpokenExpense = {
      ...singleResult,
      participants: [{ spokenName: "Maria", matchedHandle: null, confidence: "low" }],
    };
    const user = userEvent.setup();
    render(
      <VoiceReview
        me={signedInUser}
        result={sharedResult}
        people={[people[0], mariaClara, people[1]]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Atribuir Maria" }));

    expect(
      screen
        .getAllByRole("button", { name: /^(João Silva|Maria Clara|Maria Santos)/ })
        .map((node) => node.querySelector("[title]")?.getAttribute("title")),
    ).toEqual(["Maria Clara", "Maria Santos", "João Silva"]);
  });

  it("resolves a unique first name but never to the signed-in user", () => {
    const sharedFirstName: SpokenExpense = {
      ...singleResult,
      participants: [
        { spokenName: "Marina", matchedHandle: null, confidence: "low" },
        { spokenName: "Maria", matchedHandle: null, confidence: "low" },
      ],
    };
    render(
      <VoiceReview
        me={signedInUser}
        result={sharedFirstName}
        people={[signedInUser, ...people]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Atribuir Marina" })).toBeInTheDocument();
    expect(screen.getByText("@maria_s")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Atribuir Maria" })).not.toBeInTheDocument();
  });

  it("keeps one entry when the self mention and the signed-in handle name the same person", async () => {
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    const bothResult: SpokenExpense = {
      ...singleResult,
      participants: [
        { spokenName: "Eu", matchedHandle: VOICE_SELF_HANDLE, confidence: "high" },
        { spokenName: "Marina", matchedHandle: "marina", confidence: "high" },
      ],
    };
    render(
      <VoiceReview
        me={signedInUser}
        result={bothResult}
        people={[signedInUser, ...people]}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );

    await user.click(screen.getByText("Confirmar"));
    expect(onConfirm.mock.calls[0][1]).toEqual([
      {
        type: "member",
        userId: "user-me",
        handle: "marina",
        name: "Marina Neves",
        avatarUrl: null,
      },
    ]);
  });

  it("clears a self mention back to unidentified without showing the raw token", async () => {
    const user = userEvent.setup();
    const selfResult: SpokenExpense = {
      ...singleResult,
      participants: [{ spokenName: "Eu", matchedHandle: VOICE_SELF_HANDLE, confidence: "high" }],
    };
    render(
      <VoiceReview me={signedInUser} result={selfResult} people={people} onConfirm={vi.fn()} onCancel={vi.fn()} />,
    );

    await user.click(screen.getByRole("button", { name: "Alterar Eu" }));

    expect(screen.getByText("Não identificado")).toBeInTheDocument();
    expect(screen.queryByText(/SELF/)).not.toBeInTheDocument();
  });
});
