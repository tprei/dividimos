import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AddPersonTile, PersonTile, PersonTileGrid } from "./person-tile";

const BIA = { id: "u2", name: "Bianca Rocha", label: "Bia", avatarUrl: null, isGuest: false };

describe("PersonTile", () => {
  it("says who, whether they are in and their part", async () => {
    const onPress = vi.fn();
    render(
      <PersonTileGrid label="Quem consumiu" words={["Bia"]}>
        <PersonTile {...BIA} selected detail="R$ 46,50" onPress={onPress} />
      </PersonTileGrid>,
    );
    const tile = screen.getByRole("button", { name: "Bia", description: "R$ 46,50", pressed: true });
    await userEvent.setup().click(tile);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("names the last tile by what it does when its text is short", () => {
    render(
      <PersonTileGrid label="Quem consumiu" words={["Outra"]}>
        <AddPersonTile label="Outra" actionLabel="Outra pessoa" onPress={vi.fn()} />
      </PersonTileGrid>,
    );
    expect(screen.getByRole("button", { name: "Outra pessoa" })).toHaveTextContent("Outra");
  });
});
