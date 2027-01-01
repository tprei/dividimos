import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { snapshot } from "@/test/store-fixtures";
import { GroupPeople, type GroupPeopleProps } from "./group-people";

const caio = { id: "caio", name: "Caio Nunes", label: "Caio", avatarUrl: null, isGuest: false, invited: false };
const joao = { id: "g-joao", name: "João", label: "João", avatarUrl: null, isGuest: true, invited: false };
const calls = {
  onToggle: vi.fn(),
  onAddGuest: vi.fn(),
  onOtherPerson: vi.fn(),
  onChangeGroup: vi.fn(),
  onContinue: vi.fn(),
};

function show(overrides: Partial<GroupPeopleProps> = {}) {
  render(
    <GroupPeople
      group={snapshot("g1")}
      meId="me"
      people={[caio, joao]}
      includedIds={new Set([caio.id])}
      read={{ status: "ready" }}
      {...calls}
      {...overrides}
    />,
  );
  return userEvent.setup();
}

const button = (name: string) => screen.getByRole("button", { name });
const field = () => screen.getByRole("textbox", { name: "Novo convidado" });

beforeEach(() => {
  for (const call of Object.values(calls)) call.mockReset();
});

describe("who of the group is in the bill", () => {
  it("suggests the group's guests apart from its members", async () => {
    const user = show();
    expect(within(screen.getByRole("list", { name: "Membros" })).getByRole("button", { name: "Caio" })).toBePressed();
    const suggested = within(screen.getByRole("list", { name: "Convidados" })).getByRole("button", { name: "João" });
    expect(suggested).not.toBePressed();

    await user.click(suggested);
    expect(calls.onToggle).toHaveBeenCalledWith("g-joao");
  });

  it("creates a new guest, even with the name of one the group has", async () => {
    const user = show();
    await user.click(button("Novo convidado"));
    expect(button("Adicionar")).toBeDisabled();
    await user.type(field(), " João ");
    await user.click(button("Adicionar"));

    expect(calls.onAddGuest).toHaveBeenCalledExactlyOnceWith("João");
    expect(calls.onContinue).not.toHaveBeenCalled();
    expect(button("Novo convidado")).toBeInTheDocument();
  });

  it("brings a typed name along when the person goes on without adding it", async () => {
    const user = show();
    await user.click(button("Novo convidado"));
    await user.type(field(), "Tainá");
    await user.click(button("Continuar com 2 pessoas"));

    expect(calls.onAddGuest).toHaveBeenCalledExactlyOnceWith("Tainá");
    expect(calls.onContinue).toHaveBeenCalledTimes(1);
  });

  it("adds nobody when the person gives up on the name", async () => {
    const user = show();
    await user.click(button("Novo convidado"));
    await user.type(field(), "Tainá");
    await user.click(button("Desistir do convidado novo"));
    await user.click(button("Continuar só com Caio"));

    expect(calls.onAddGuest).not.toHaveBeenCalled();
  });

  it("shows the members and takes a new guest while the group's guests are still loading", async () => {
    const user = show({ people: [caio], read: { status: "pending" } });
    expect(screen.getByRole("status")).toHaveTextContent("Carregando os convidados do grupo");
    expect(button("Caio")).toBeInTheDocument();
    await user.click(button("Novo convidado"));
    expect(field()).toHaveFocus();
  });
});
