import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { namedMember, snapshot } from "@/test/store-fixtures";
import { RoomCompany, type RoomCompanyProps } from "./room-company";

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn() }) }));

const NOTICE = "O grupo recebe um aviso na hora.";

const names = ["Truco", "Vizinhos", "Floripa", "Firma", "Banda", "Futebol"];
const groups = names.map((name) => {
  const base = snapshot(name);
  return { ...base, group: { ...base.group, name }, members: [namedMember("caio", "accepted", "Caio Nunes")] };
});

function renderCompany(overrides: Partial<RoomCompanyProps> = {}) {
  const props: RoomCompanyProps = {
    bill: { title: "Boteco da Esquina", occurredOn: "2026-12-25", totalCents: 25_289 },
    meId: "user-1",
    groups,
    groupsPending: false,
    suggestedName: "Boteco da Esquina",
    pending: null,
    error: null,
    onPickGroup: vi.fn(),
    onCreateGroup: vi.fn(),
    onBack: vi.fn(),
    ...overrides,
  };
  const { rerender } = render(<RoomCompany {...props} />);
  return { ...props, update: (next: Partial<RoomCompanyProps>) => rerender(<RoomCompany {...props} {...next} />) };
}

describe("RoomCompany", () => {
  it("creates no room when a double tap on Ver mais lands on the group that took its place", () => {
    const { onPickGroup } = renderCompany();

    fireEvent.click(screen.getByRole("button", { name: "Ver mais 2 grupos" }), { detail: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Banda" }), { detail: 2 });
    expect(onPickGroup).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Banda" }), { detail: 1 });
    expect(onPickGroup).toHaveBeenCalledExactlyOnceWith("Banda");
  });

  it("says which group is being answered and takes no other answer meanwhile", () => {
    renderCompany({ pending: { kind: "group", groupId: "Truco" } });

    expect(screen.getByRole("button", { name: "Truco" })).toHaveAccessibleDescription("Criando sala…");
    for (const name of ["Truco", "Vizinhos", "Ver mais 2 grupos", "Criar um novo grupo"]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }
  });

  it("replaces the suggested name with what is typed", async () => {
    const user = userEvent.setup();
    const { onCreateGroup } = renderCompany();

    await user.click(screen.getByRole("button", { name: "Criar um novo grupo" }));
    await user.keyboard("Galera do boteco");
    await user.click(screen.getByRole("button", { name: "Criar sala" }));

    expect(onCreateGroup).toHaveBeenCalledExactlyOnceWith("Galera do boteco");
  });

  it("falls back to the suggested name when it is left blank", async () => {
    const user = userEvent.setup();
    const { onCreateGroup } = renderCompany();

    await user.click(screen.getByRole("button", { name: "Criar um novo grupo" }));
    await user.clear(screen.getByRole("textbox", { name: "Nome do grupo" }));
    await user.keyboard("  {Enter}");

    expect(onCreateGroup).toHaveBeenCalledExactlyOnceWith("Boteco da Esquina");
  });

  it("goes back to the row, with focus on it, after giving up on the name", async () => {
    const user = userEvent.setup();
    const { onCreateGroup, onBack } = renderCompany();

    await user.click(screen.getByRole("button", { name: "Criar um novo grupo" }));
    await user.click(screen.getByRole("button", { name: "Desistir do grupo novo" }));

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Criar um novo grupo" })).toHaveFocus();
    expect(onCreateGroup).not.toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();
  });

  it("holds the new group while its room is created and keeps the typed name if that fails", async () => {
    const user = userEvent.setup();
    const { onCreateGroup, onPickGroup, update } = renderCompany();
    await user.click(screen.getByRole("button", { name: "Criar um novo grupo" }));
    await user.keyboard("Galera");

    update({ pending: { kind: "new" } });
    const creating = screen.getByRole("button", { name: "Criando sala…" });
    expect(creating).toHaveAttribute("aria-busy", "true");
    expect(creating).toBeDisabled();
    expect(screen.getByRole("textbox")).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Truco" }));
    expect(onPickGroup).not.toHaveBeenCalled();
    expect(onCreateGroup).not.toHaveBeenCalled();

    update({ pending: null, error: "Parece que você está sem conexão." });
    expect(screen.getByRole("alert")).toHaveTextContent("Parece que você está sem conexão.");
    expect(screen.getByRole("textbox")).toHaveValue("Galera");
    expect(screen.getByRole("button", { name: "Criar sala" })).toBeEnabled();
  });

  it("warns that the group is told at once, but not while a new group is being named", async () => {
    const user = userEvent.setup();
    renderCompany();
    expect(screen.getByText(NOTICE)).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Criar um novo grupo" }));
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  });

  it("promises no notice when nobody else accepted any of the groups", () => {
    renderCompany({
      groups: groups.map((group) => ({ ...group, members: [namedMember("caio", "invited", "Caio Nunes")] })),
    });
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  });

  it("shows the groups on their way and still takes a new one", () => {
    renderCompany({ groups: [], groupsPending: true });
    expect(screen.getByRole("status", { name: "Carregando grupos" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Criar um novo grupo" })).toBeEnabled();
  });

  it("takes no new group before the camera while the groups are still being read", () => {
    const { update } = renderCompany({ bill: null, suggestedName: "", groups: [], groupsPending: true });
    expect(screen.getByRole("status", { name: "Carregando grupos" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Criar um novo grupo" })).not.toBeInTheDocument();

    update({ groups, groupsPending: false });
    expect(screen.getByRole("button", { name: "Criar um novo grupo" })).toBeEnabled();
  });

  it("keeps the name being typed while the groups are read again", async () => {
    const user = userEvent.setup();
    const { update } = renderCompany({ bill: null, suggestedName: "" });
    await user.click(screen.getByRole("button", { name: "Criar um novo grupo" }));
    await user.keyboard("Churras");

    update({ bill: null, suggestedName: "", groups: [], groupsPending: true });

    expect(screen.getByRole("textbox", { name: "Nome do grupo" })).toHaveValue("Churras");
  });

  it("leads to the camera before anything was scanned, with no name needed", async () => {
    const user = userEvent.setup();
    const { onCreateGroup } = renderCompany({ bill: null, suggestedName: "" });

    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Criar um novo grupo" }));
    await user.click(screen.getByRole("button", { name: "Escanear nota" }));

    expect(onCreateGroup).toHaveBeenCalledExactlyOnceWith("");
  });
});
