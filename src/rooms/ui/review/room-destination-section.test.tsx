import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { snapshot } from "@/test/store-fixtures";
import { RoomDestinationSection } from "./room-destination-section";

const truco = snapshot("truco");
const caio = { id: "caio", handle: "caio", name: "Caio Nunes", avatarUrl: null, isBot: false };

describe("RoomDestinationSection", () => {
  it("names the group and who becomes a member of it", () => {
    render(
      <RoomDestinationSection
        destination={{ kind: "group", snapshot: { ...truco, group: { ...truco.group, name: "Truco de quinta" } } }}
        joining={["Bia Ferraz", "Rafa Moreira"]}
      />,
    );

    const place = screen.getByRole("region", { name: "Grupo" });
    expect(place).toHaveTextContent("Truco de quinta");
    expect(place).toHaveTextContent("Ao criar essa conta, Bia Ferraz e Rafa Moreira farão parte do grupo.");
  });

  it("calls a conversation by the other person's name, not a group", () => {
    render(
      <RoomDestinationSection
        destination={{ kind: "group", snapshot: { ...truco, dmCounterparty: caio } }}
        joining={[]}
      />,
    );

    expect(screen.getByRole("region", { name: "Conversa" })).toHaveTextContent("Caio Nunes");
  });

  it("shows the group on its way instead of an empty name", () => {
    render(<RoomDestinationSection destination={{ kind: "group", snapshot: null }} joining={[]} />);

    expect(screen.getByRole("status", { name: "Carregando o grupo" })).toBeInTheDocument();
  });
});
