import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { runBackHandlers } from "@/shared/device/back-handler";
import type { Person } from "@/people/domain/person";
import { QuickSplitSheet, type QuickSplitSheetProps } from "./quick-split-sheet";

const person = (id: string, name: string): Person => ({ id, handle: id, name, avatarUrl: null, isBot: false });
const two = [person("ana", "Ana Souza"), person("bia", "Bia Ramos")];
const three = [...two, person("caio", "Caio Lima")];

function renderSheet(overrides: Partial<QuickSplitSheetProps> = {}) {
  const user = userEvent.setup();
  const onClose = vi.fn();
  const onConfirm = vi.fn();
  const props: QuickSplitSheetProps = { viewerId: "ana", people: three, onClose, onConfirm, ...overrides };
  const result = render(<QuickSplitSheet {...props} />);
  const show = (next: Partial<QuickSplitSheetProps>) => result.rerender(<QuickSplitSheet {...props} {...next} />);
  return { user, onClose, onConfirm, show, unmount: result.unmount };
}

const amount = () => screen.getByRole("textbox", { name: "Valor total" });
const save = () => screen.getByTestId("quick-split-confirm");
const payer = (name: string) =>
  within(screen.getByRole("radiogroup", { name: "Quem pagou?" })).getByRole("radio", { name });
const rows = () =>
  within(screen.getByRole("list", { name: "Quem consumiu" }))
    .getAllByRole("listitem")
    .map((row) => (row.textContent ?? "").replace(/\u00a0/g, " "));

function fillForm(title: string, total: string) {
  fireEvent.change(screen.getByTestId("quick-split-title"), { target: { value: title } });
  fireEvent.change(amount(), { target: { value: total } });
}

describe("QuickSplitSheet", () => {
  it("starts with everyone in, equal shares and the viewer paying", async () => {
    const { user, onConfirm } = renderSheet();
    expect(save()).toBeDisabled();
    fillForm("Pizza", "100,00");
    expect(rows()).toEqual([
      expect.stringContaining("VocêR$ 33,34"),
      expect.stringContaining("BiaR$ 33,33"),
      expect.stringContaining("CaioR$ 33,33"),
    ]);
    await user.click(save());
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        title: "Pizza",
        totalCents: 10000,
        payerId: "ana",
        mode: "equal",
        included: ["ana", "bia", "caio"],
        centsById: { ana: 3334, bia: 3333, caio: 3333 },
      }),
    );
  });

  it("starts with who it is told to, offers the others, and never lets a guest pay", async () => {
    const guests = [
      { id: "guest-lu", name: "Lu" },
      { id: "guest-joao", name: "João" },
    ];
    const { user, onConfirm } = renderSheet({ people: three, guests, includedIds: ["ana", "bia", "guest-lu"] });
    fillForm("Pizza", "90,00");
    await user.click(payer("Lu"));
    expect(screen.getByRole("status")).toHaveTextContent("Lu ainda não tem cadastro");
    expect(payer("Lu")).not.toBeChecked();
    expect(screen.getByRole("button", { name: /Lu/, pressed: true })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Caio/, pressed: false })).toBeInTheDocument();
    expect(payer("Caio Lima")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /João/, pressed: false }));
    await user.click(save());
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        payerId: "ana",
        included: ["ana", "bia", "guest-lu", "guest-joao"],
        centsById: { ana: 2250, bia: 2250, "guest-lu": 2250, "guest-joao": 2250 },
      }),
    );
  });

  it("leaves someone out and lets a person who consumed nothing pay", async () => {
    const { user, onConfirm } = renderSheet();
    fillForm("Uber", "30,00");
    await user.click(screen.getByRole("button", { name: /Você/, pressed: true }));
    await user.click(payer("Bia Ramos"));
    await user.click(save());
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        payerId: "bia",
        included: ["bia", "caio"],
        centsById: { bia: 1500, caio: 1500 },
      }),
    );
  });

  it("does not split a bill between the payer and nobody else", async () => {
    const { user } = renderSheet({ people: two });
    fillForm("Uber", "30,00");
    expect(save()).toBeEnabled();
    await user.click(screen.getByRole("button", { name: /Bia/, pressed: true }));
    expect(screen.getByText("Escolha mais alguém pra dividir.")).toBeInTheDocument();
    expect(save()).toBeDisabled();
    await user.click(payer("Bia Ramos"));
    expect(save()).toBeEnabled();
  });

  it("gives what is left to the others when one percentage is typed", async () => {
    const { user, onConfirm } = renderSheet({ people: two });
    fillForm("Almoço", "90,00");
    await user.click(screen.getByRole("radio", { name: "%" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Percentual que Ana Souza consumiu" }), {
      target: { value: "12,5" },
    });
    expect(screen.getByRole("textbox", { name: "Percentual que Bia Ramos consumiu" })).toHaveValue("87,50");
    await user.click(save());
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        mode: "percentage",
        centsById: { ana: 1125, bia: 7875 },
      }),
    );
  });

  it("gives what is left to the others when one value is typed", async () => {
    const { user, onConfirm } = renderSheet({ people: two });
    fillForm("Uber", "30,00");
    await user.click(screen.getByRole("radio", { name: "Valores" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Valor que Ana Souza consumiu" }), {
      target: { value: "20,00" },
    });
    await user.click(save());
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        mode: "fixed",
        centsById: { ana: 2000, bia: 1000 },
      }),
    );
  });

  it("never gives one person more than the total", async () => {
    const { user, onConfirm } = renderSheet({ people: two });
    fillForm("Uber", "30,00");
    await user.click(screen.getByRole("radio", { name: "Valores" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Valor que Ana Souza consumiu" }), {
      target: { value: "40,00" },
    });
    await user.click(save());
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ centsById: { ana: 3000, bia: 0 } }));
  });

  it("explains a total it cannot read", () => {
    renderSheet();
    fillForm("Pizza", "1.23.456");
    expect(screen.getByText("Valor inválido. Escreva assim: 10,50")).toBeInTheDocument();
    expect(save()).toBeDisabled();
  });

  it("asks before throwing away what was typed", async () => {
    const { user, onClose } = renderSheet();
    fillForm("Pizza", "80,00");
    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    await user.click(await screen.findByRole("button", { name: "Continuar editando" }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Nome da conta" })).toHaveValue("Pizza");
    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    await user.click(await screen.findByRole("button", { name: "Descartar" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it("closes an untouched form on Back, and stays while the send is in flight", () => {
    const idle = renderSheet();
    expect(runBackHandlers()).toBe(true);
    expect(idle.onClose).toHaveBeenCalledOnce();
    idle.unmount();

    const sending = renderSheet({ status: "confirming" });
    expect(runBackHandlers()).toBe(true);
    expect(sending.onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId("quick-split-title")).toBeDisabled();
    expect(amount()).toBeDisabled();
    expect(save()).toBeDisabled();
    expect(save()).toHaveTextContent("Dividindo…");
  });

  it("keeps the form after an error so it can be sent again", async () => {
    const { user, show } = renderSheet();
    fillForm("Pizza", "100,00");
    await user.click(payer("Bia Ramos"));
    show({ status: "error", errorMessage: "Falha ao salvar divisão" });
    expect(screen.getByTestId("quick-split-error")).toHaveTextContent("Falha ao salvar divisão");
    expect(payer("Bia Ramos")).toBeChecked();
    expect(save()).toBeEnabled();
  });

  it("says when it was saved", () => {
    renderSheet({ status: "confirmed" });
    expect(save()).toHaveTextContent("Dividido!");
  });

  it("locks what was sent while nobody knows if it arrived, and lets it be sent again", async () => {
    const frozen = {
      title: "Pizza",
      totalCents: 10000,
      payerId: "bia",
      mode: "fixed" as const,
      included: ["ana", "caio"],
      basisPointsById: { ana: 7000, caio: 3000 },
      centsById: { ana: 7000, caio: 3000 },
    };
    const { user, onConfirm } = renderSheet({ status: "unknown", frozen });
    expect(screen.getByTestId("quick-split-unknown")).toHaveTextContent("Não sabemos se foi salvo");
    expect(screen.getByTestId("quick-split-title")).toBeDisabled();
    expect(payer("Bia Ramos")).toBeChecked();
    await user.click(save());
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        title: "Pizza",
        totalCents: 10000,
        payerId: "bia",
        mode: "fixed",
        included: ["ana", "caio"],
        centsById: { ana: 7000, caio: 3000 },
      }),
    );
  });
});
