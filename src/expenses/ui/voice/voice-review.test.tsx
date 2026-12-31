import { describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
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

function renderReview(
  props: Pick<ComponentProps<typeof VoiceReview>, "result"> & Partial<ComponentProps<typeof VoiceReview>>,
) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  const user = userEvent.setup();
  const view = render(<VoiceReview me={signedInUser} onConfirm={onConfirm} onCancel={onCancel} {...props} />);
  return { ...view, onConfirm, onCancel, user };
}

function unmatched(spokenName: string): SpokenExpense {
  return { ...singleResult, participants: [{ spokenName, matchedHandle: null, confidence: "low" }] };
}

const noParticipants: SpokenExpense = { ...singleResult, participants: [] };

describe("VoiceReview", () => {
  it("auto-resolves high-confidence member matches and confirms them", async () => {
    const { onConfirm, user } = renderReview({ result: singleResult, people });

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
    renderReview({ result: unmatched("Maria") });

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
    const { user } = renderReview({ result: unmatched("Pedro"), people, inGroup: true });

    await user.click(screen.getByRole("button", { name: "Atribuir Pedro" }));

    expect(screen.getByRole("dialog", { name: "Quem é Pedro?" })).toBeInTheDocument();
    expect(screen.getByText("Pessoas do grupo")).toBeInTheDocument();
    expect(screen.getByText("João Silva")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Sou eu/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Adicionar Pedro como convidado" })).toBeInTheDocument();
  });

  it("passes the exact member when an unresolved participant is matched", async () => {
    const { onConfirm, user } = renderReview({ result: unmatched("Pedro"), people });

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
    const { onConfirm, user } = renderReview({ result: unmatched("Pedro"), people });

    await user.click(screen.getByRole("button", { name: "Atribuir Pedro" }));
    await user.click(screen.getByRole("button", { name: "Adicionar Pedro como convidado" }));

    expect(screen.getByText("Novo convidado")).toBeInTheDocument();
    expect(screen.queryByText("Atribua todos os participantes antes de confirmar")).not.toBeInTheDocument();

    await user.click(screen.getByText("Confirmar"));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onConfirm.mock.calls[0][1]).toEqual([{ type: "guest", name: "Pedro" }]);
  });

  it("assigns a participant to the signed-in user from Sou eu and keeps one entry per person", async () => {
    const selfAndMariana: SpokenExpense = {
      ...singleResult,
      participants: [
        { spokenName: "Eu", matchedHandle: VOICE_SELF_HANDLE, confidence: "high" },
        { spokenName: "Mariana", matchedHandle: null, confidence: "low" },
      ],
    };
    const { onConfirm, user } = renderReview({ result: selfAndMariana, people });

    await user.click(screen.getByRole("button", { name: "Atribuir Mariana" }));
    await user.click(screen.getByRole("button", { name: /^Sou eu/ }));

    expect(screen.getAllByText("@marina")).toHaveLength(2);
    await user.click(screen.getByText("Confirmar"));
    expect(onConfirm.mock.calls[0][1]).toEqual([
      { type: "member", userId: "user-me", handle: "marina", name: "Marina Neves", avatarUrl: null },
    ]);
  });

  it("clears a resolved match and blocks confirm again", async () => {
    const { user } = renderReview({ result: singleResult, people });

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
    const { onConfirm, user } = renderReview({ result: multiUnmatched, people });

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
    const { onConfirm, user } = renderReview({ result: noParticipants });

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
    const { onConfirm, user } = renderReview({ result: noParticipants });

    await user.click(screen.getByRole("button", { name: /Valor total: R\$\s25,00/ }));

    const amountInput = screen.getByRole("textbox", { name: "Valor total" });
    expect(amountInput).toHaveValue("25,00");
    fireEvent.change(amountInput, { target: { value: "42,50" } });

    await user.click(screen.getByText("Confirmar"));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onConfirm.mock.calls[0][0].amountCents).toBe(4250);
  });

  it("finishes a typed amount with its own OK", async () => {
    const { user } = renderReview({ result: noParticipants });

    await user.click(screen.getByRole("button", { name: /Valor total: R\$\s25,00/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Valor total" }), { target: { value: "42,50" } });
    await user.click(screen.getByRole("button", { name: "OK" }));

    expect(screen.queryByRole("textbox", { name: "Valor total" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Valor total: R\$\s42,50/ })).toBeInTheDocument();
  });

  it("passes the original title and amount when nothing was edited", async () => {
    const { onConfirm, user } = renderReview({ result: noParticipants });

    await user.click(screen.getByText("Confirmar"));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onConfirm.mock.calls[0][0].title).toBe("Uber");
    expect(onConfirm.mock.calls[0][0].amountCents).toBe(2500);
    expect(onConfirm.mock.calls[0][0].merchantName).toBeNull();
  });

  it("blocks zero amount only for single_amount", () => {
    const { unmount } = renderReview({ result: { ...noParticipants, amountCents: 0 } });

    expect(screen.getByText("Informe o valor antes de confirmar")).toBeInTheDocument();
    expect(screen.getByText("Confirmar").closest("button")).toBeDisabled();
    unmount();

    renderReview({ result: { ...itemizedResult, amountCents: 0 } });
    expect(screen.queryByText("Informe o valor antes de confirmar")).not.toBeInTheDocument();
    expect(screen.getByText("Confirmar").closest("button")).not.toBeDisabled();
  });

  it("reaches onConfirm with an edited merchant", async () => {
    const { onConfirm, user } = renderReview({ result: { ...noParticipants, merchantName: "Padaria Central" } });

    const merchantInput = screen.getByRole("textbox", { name: "Estabelecimento" });
    expect(merchantInput).toHaveValue("Padaria Central");
    fireEvent.change(merchantInput, { target: { value: "Boteco Legal" } });

    await user.click(screen.getByText("Confirmar"));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onConfirm.mock.calls[0][0].merchantName).toBe("Boteco Legal");
  });

  it("has no merchant field when the parser returned none", () => {
    renderReview({ result: singleResult });
    expect(screen.queryByRole("textbox", { name: "Estabelecimento" })).not.toBeInTheDocument();
  });

  it("falls back to Sem título for an empty title", () => {
    renderReview({ result: { ...noParticipants, title: "" } });
    expect(screen.getByRole("button", { name: "Nome da conta: Sem título" })).toBeInTheDocument();
  });

  it("cancels right away when the review is untouched", async () => {
    const { onCancel, user } = renderReview({ result: noParticipants });

    await user.click(screen.getByText("Voltar"));
    expect(onCancel).toHaveBeenCalledOnce();
    expect(screen.queryByText("Descartar o rascunho?")).not.toBeInTheDocument();
  });

  it("treats assigning a participant as an edit, so Voltar asks before discarding", async () => {
    const { onCancel, user } = renderReview({ result: unmatched("Pedro"), people });

    await user.click(screen.getByRole("button", { name: "Atribuir Pedro" }));
    await user.click(screen.getByText("Maria Santos"));

    await user.click(screen.getByText("Voltar"));
    expect(screen.getByText("Descartar o rascunho?")).toBeInTheDocument();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("finishes title editing on Enter", () => {
    renderReview({ result: noParticipants });

    fireEvent.click(screen.getByRole("button", { name: "Nome da conta: Uber" }));
    const titleInput = screen.getByRole("textbox", { name: "Nome da conta" });
    fireEvent.change(titleInput, { target: { value: "Táxi" } });
    fireEvent.keyDown(titleInput, { key: "Enter" });

    expect(screen.queryByRole("textbox", { name: "Nome da conta" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Nome da conta: Táxi" })).toBeInTheDocument();
  });

  it("only cancels after the discard dialog confirms an edited review", async () => {
    const { onCancel, user } = renderReview({ result: { ...noParticipants, merchantName: "Padaria Central" } });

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
    renderReview({ result: itemizedResult });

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
    renderReview({ result: mediumResult, people: [] });

    expect(screen.getByText("@joao123 ?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Atribuir Jo" })).toBeInTheDocument();
  });

  it("shows Não identificado for low confidence without a handle", () => {
    renderReview({ result: unmatched("???"), people: [] });

    expect(screen.getByText("Não identificado")).toBeInTheDocument();
  });

  it("resolves a self mention to the signed-in user", async () => {
    const selfResult: SpokenExpense = {
      ...singleResult,
      participants: [{ spokenName: "Eu", matchedHandle: VOICE_SELF_HANDLE, confidence: "high" }],
    };
    const { onConfirm, user } = renderReview({ result: selfResult, people });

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
    renderReview({ result: unmatched("Eu"), people });

    expect(screen.getByText("@marina")).toBeInTheDocument();
    expect(screen.queryByText("Não identificado")).not.toBeInTheDocument();
  });

  it("offers the people list without a group and assigns from it", async () => {
    const berg = { id: "user-berg", handle: "berg", name: "Berg Lopes", avatarUrl: null, isBot: false };
    const { onConfirm, user } = renderReview({ result: unmatched("Lopes"), people: [...people, berg] });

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
    const { user } = renderReview({ result: unmatched("Mari"), people: [signedInUser, ...people] });

    await user.click(screen.getByRole("button", { name: "Atribuir Mari" }));

    expect(screen.getByText("João Silva")).toBeInTheDocument();
    expect(screen.queryByText("Marina Neves")).not.toBeInTheDocument();
  });

  it("resolves an unresolved participant whose spoken first name matches exactly one person", async () => {
    const berg = { id: "user-berg", handle: "berg", name: "Berg Lopes", avatarUrl: null, isBot: false };
    const { onConfirm, user } = renderReview({ result: unmatched("Berg"), people: [...people, berg] });

    expect(screen.getByText("@berg")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Atribuir Berg" })).not.toBeInTheDocument();

    await user.click(screen.getByText("Confirmar"));
    expect(onConfirm.mock.calls[0][1]).toEqual([
      { type: "member", userId: "user-berg", handle: "berg", name: "Berg Lopes", avatarUrl: null },
    ]);
  });

  it("lists the people whose name fits the spoken name first when several share it", async () => {
    const mariaClara = { id: "user-clara", handle: "mclara", name: "Maria Clara", avatarUrl: null, isBot: false };
    const { user } = renderReview({ result: unmatched("Maria"), people: [people[0], mariaClara, people[1]] });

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
    renderReview({ result: sharedFirstName, people: [signedInUser, ...people] });

    expect(screen.getByRole("button", { name: "Atribuir Marina" })).toBeInTheDocument();
    expect(screen.getByText("@maria_s")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Atribuir Maria" })).not.toBeInTheDocument();
  });

  it("keeps one entry when the self mention and the signed-in handle name the same person", async () => {
    const bothResult: SpokenExpense = {
      ...singleResult,
      participants: [
        { spokenName: "Eu", matchedHandle: VOICE_SELF_HANDLE, confidence: "high" },
        { spokenName: "Marina", matchedHandle: "marina", confidence: "high" },
      ],
    };
    const { onConfirm, user } = renderReview({ result: bothResult, people: [signedInUser, ...people] });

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
    const selfResult: SpokenExpense = {
      ...singleResult,
      participants: [{ spokenName: "Eu", matchedHandle: VOICE_SELF_HANDLE, confidence: "high" }],
    };
    const { user } = renderReview({ result: selfResult, people });

    await user.click(screen.getByRole("button", { name: "Alterar Eu" }));

    expect(screen.getByText("Não identificado")).toBeInTheDocument();
    expect(screen.queryByText(/SELF/)).not.toBeInTheDocument();
  });
});
