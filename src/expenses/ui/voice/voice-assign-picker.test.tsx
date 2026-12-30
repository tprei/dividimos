import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VoiceAssignPicker, type VoiceAssignPickerProps } from "./voice-assign-picker";
import type { Person } from "@/people/domain/person";

function person(id: string, handle: string, name: string): Person {
  return { id, handle, name, avatarUrl: null, isBot: false };
}

const me = person("user-me", "marina", "Marina Neves");
const bergson = person("user-bergson", "bergson", "Bergson Lima");
const joao = person("user-joao", "joao123", "João Silva");
const maria = person("user-maria", "maria_s", "Maria Santos");

const crowd = [
  person("user-ana", "ana_l", "Ana Lima"),
  person("user-bia", "bia", "Beatriz Souza"),
  person("user-caio", "caio", "Caio Prado"),
  person("user-davi", "davi", "Davi Rocha"),
  person("user-edu", "edu", "Eduardo Reis"),
  person("user-fabi", "fabi", "Fabiana Melo"),
  person("user-gabi", "gabi", "Gabriela Dias"),
  person("user-jose", "ze_lima", "José Lima"),
  person("user-lu", "lu_c", "Lúcia Costa"),
  person("user-nina", "nina", "Nina Alves"),
];

function renderPicker(overrides: Partial<VoiceAssignPickerProps> = {}) {
  const props: VoiceAssignPickerProps = {
    spokenName: "Berg",
    people: [bergson, joao, maria],
    suggestedCount: 1,
    inGroup: false,
    me,
    open: true,
    onOpenChange: vi.fn(),
    onPickPerson: vi.fn(),
    onPickMe: vi.fn(),
    onAddGuest: vi.fn(),
    ...overrides,
  };
  render(<VoiceAssignPicker {...props} />);
  return props;
}

function StatefulPicker(props: Omit<VoiceAssignPickerProps, "open" | "onOpenChange">) {
  const [open, setOpen] = useState(false);
  return <VoiceAssignPicker {...props} open={open} onOpenChange={setOpen} />;
}

function sectionItems(label: string): string[] {
  return within(screen.getByRole("list", { name: label }))
    .getAllByRole("button")
    .map((button) => [...button.querySelectorAll("[title]")].map((node) => node.getAttribute("title")).join(" "));
}

describe("VoiceAssignPicker", () => {
  it("asks who the spoken name is and sets the likely person apart from the rest", () => {
    renderPicker();

    expect(screen.getByRole("dialog", { name: "Quem é Berg?" })).toBeInTheDocument();
    expect(sectionItems("Parece ser")).toEqual(["Bergson Lima @bergson"]);
    expect(sectionItems("Outras pessoas")).toEqual(["João Silva @joao123", "Maria Santos @maria_s"]);
    expect(screen.getByText("Berg", { selector: "mark" })).toBeInTheDocument();
  });

  it("picks the suggested person in one tap", async () => {
    const user = userEvent.setup();
    const props = renderPicker();

    await user.click(within(screen.getByRole("list", { name: "Parece ser" })).getByRole("button"));

    expect(props.onPickPerson).toHaveBeenCalledWith(bergson);
  });

  it("offers several likely people, at most three, ahead of the group", () => {
    const anas = [
      person("user-ana-1", "ana_s", "Ana Souza"),
      person("user-ana-2", "ana_l", "Ana Lima"),
      person("user-ana-3", "aninha", "Ana Prado"),
      person("user-ana-4", "ana_r", "Ana Reis"),
    ];
    renderPicker({ spokenName: "Ana", people: [...anas, joao], suggestedCount: 4, inGroup: true });

    expect(sectionItems("Pode ser")).toEqual(["Ana Souza @ana_s", "Ana Lima @ana_l", "Ana Prado @aninha"]);
    expect(sectionItems("Outras pessoas")).toEqual(["Ana Reis @ana_r", "João Silva @joao123"]);
  });

  it("lists the group as is when nobody fits the spoken name", () => {
    renderPicker({ spokenName: "Pedro", people: [joao, maria], suggestedCount: 0, inGroup: true });

    expect(screen.queryByRole("list", { name: "Parece ser" })).not.toBeInTheDocument();
    expect(sectionItems("Pessoas do grupo")).toEqual(["João Silva @joao123", "Maria Santos @maria_s"]);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(document.querySelector("mark")).toBeNull();
  });

  it("marks the spoken name inside a handle when the name itself does not contain it", () => {
    renderPicker({ spokenName: "Lopes", people: [person("user-b", "blopes", "Berg Silva")], suggestedCount: 1 });

    expect(screen.getByText("lopes", { selector: "mark" })).toBeInTheDocument();
  });

  it("keeps the accent of the name in the marked text", () => {
    renderPicker({ spokenName: "Lucia", people: [person("user-lu", "lu_c", "Lúcia Costa")], suggestedCount: 1 });

    expect(screen.getByText("Lúcia", { selector: "mark" })).toBeInTheDocument();
  });

  it("assigns the row to the signed-in user from Sou eu", async () => {
    const user = userEvent.setup();
    const props = renderPicker();

    await user.click(screen.getByRole("button", { name: /^Sou eu/ }));

    expect(props.onPickMe).toHaveBeenCalledOnce();
    expect(props.onPickPerson).not.toHaveBeenCalled();
  });

  it("shows the spoken name in the guest fallback", async () => {
    const user = userEvent.setup();
    const props = renderPicker();
    const guest = screen.getByRole("button", { name: "Adicionar Berg como convidado" });

    expect(guest).toHaveTextContent(/Adicionar “Berg”/);
    await user.click(guest);

    expect(props.onAddGuest).toHaveBeenCalledOnce();
  });

  it("explains an empty list and still offers Sou eu and the guest", () => {
    renderPicker({ people: [], suggestedCount: 0 });

    expect(screen.getByText("Você ainda não dividiu contas com ninguém.")).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Sou eu/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Adicionar Berg como convidado" })).toBeInTheDocument();
  });

  it("explains an empty group in its own words", () => {
    renderPicker({ people: [], suggestedCount: 0, inGroup: true });

    expect(screen.getByText("Ainda não tem mais ninguém no grupo.")).toBeInTheDocument();
  });

  it("filters a long list by name or handle, ignoring accents and case", async () => {
    const user = userEvent.setup();
    renderPicker({ spokenName: "Pedro", people: crowd, suggestedCount: 0, inGroup: true });
    const filter = screen.getByRole("textbox", { name: "Buscar pessoa do grupo" });

    await user.type(filter, "JOSE");
    expect(sectionItems("Pessoas do grupo")).toEqual(["José Lima @ze_lima"]);

    await user.clear(filter);
    await user.type(filter, "@lu");
    expect(sectionItems("Pessoas do grupo")).toEqual(["Lúcia Costa @lu_c"]);
  });

  it("keeps the suggestion apart while filtering a long list", async () => {
    const user = userEvent.setup();
    renderPicker({
      spokenName: "Lima",
      people: [crowd[0], crowd[7], ...crowd.filter((_, index) => index !== 0 && index !== 7)],
      suggestedCount: 2,
    });

    await user.type(screen.getByRole("textbox", { name: "Buscar pessoa" }), "jo");

    expect(sectionItems("Parece ser")).toEqual(["José Lima @ze_lima"]);
    expect(screen.queryByRole("list", { name: "Outras pessoas" })).not.toBeInTheDocument();
  });

  it("says so when the filter finds nobody, and keeps the fallbacks", async () => {
    const user = userEvent.setup();
    renderPicker({ spokenName: "Pedro", people: crowd, suggestedCount: 0 });

    await user.type(screen.getByRole("textbox", { name: "Buscar pessoa" }), "xyz");

    expect(screen.getByRole("status")).toHaveTextContent("Ninguém encontrado para “xyz”.");
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Adicionar Pedro como convidado" })).toBeInTheDocument();
  });

  it("picks the first filtered person on Enter", async () => {
    const user = userEvent.setup();
    const props = renderPicker({ spokenName: "Pedro", people: crowd, suggestedCount: 0 });

    await user.type(screen.getByRole("textbox", { name: "Buscar pessoa" }), "nina{Enter}");

    expect(props.onPickPerson).toHaveBeenCalledWith(crowd[9]);
  });

  it("does not pick anyone on Enter with an empty filter", async () => {
    const user = userEvent.setup();
    const props = renderPicker({ spokenName: "Pedro", people: crowd, suggestedCount: 0 });

    await user.type(screen.getByRole("textbox", { name: "Buscar pessoa" }), "{Enter}");

    expect(props.onPickPerson).not.toHaveBeenCalled();
  });

  it("closes with Escape", () => {
    const props = renderPicker();

    fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });

    expect(props.onOpenChange).toHaveBeenCalledWith(false);
  });

  it("opens from Atribuir and returns focus there on Escape", async () => {
    const user = userEvent.setup();
    render(
      <StatefulPicker
        spokenName="Berg"
        people={[bergson, joao]}
        suggestedCount={1}
        inGroup={false}
        me={me}
        onPickPerson={vi.fn()}
        onPickMe={vi.fn()}
        onAddGuest={vi.fn()}
      />,
    );
    const trigger = screen.getByRole("button", { name: "Atribuir Berg" });

    await user.click(trigger);
    expect(screen.getByRole("dialog", { name: "Quem é Berg?" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("clears the filter when the long list is reopened", async () => {
    const user = userEvent.setup();
    render(
      <StatefulPicker
        spokenName="Pedro"
        people={crowd}
        suggestedCount={0}
        inGroup={false}
        me={me}
        onPickPerson={vi.fn()}
        onPickMe={vi.fn()}
        onAddGuest={vi.fn()}
      />,
    );
    const trigger = screen.getByRole("button", { name: "Atribuir Pedro" });

    await user.click(trigger);
    await user.type(screen.getByRole("textbox", { name: "Buscar pessoa" }), "nina");
    await user.keyboard("{Escape}");
    await user.click(trigger);

    expect(screen.getByRole("textbox", { name: "Buscar pessoa" })).toHaveValue("");
    expect(sectionItems("Pessoas")).toHaveLength(crowd.length);
  });
});
