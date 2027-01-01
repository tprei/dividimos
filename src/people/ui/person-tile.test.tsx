import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AddPersonTile, PersonTile, PersonTileGrid } from "./person-tile";

const BIA = { id: "u2", name: "Bianca Rocha", label: "Bia", avatarUrl: null, isGuest: false };
const ZECA = { id: "g1", name: "Zeca", label: "Zeca", avatarUrl: null, isGuest: true, selected: false };
const ZECA_CANNOT = "Zeca ainda não tem cadastro";

describe("PersonTile", () => {
  afterEach(() => vi.useRealTimers());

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

  it("says who is about to join the group along with their part", () => {
    render(
      <PersonTileGrid label="Quem pagou" words={["Bia"]}>
        <PersonTile {...BIA} joining selected detail="R$ 46,50" onPress={vi.fn()} />
      </PersonTileGrid>,
    );
    expect(screen.getByRole("button", { name: "Bia", description: "entra no grupo R$ 46,50" })).toBeInTheDocument();
  });

  it("says only on a tap that somebody has not accepted the invitation, and brings them in", async () => {
    const onPress = vi.fn();
    const tiles = (selected: boolean) => (
      <PersonTileGrid label="Membros" words={["Bia"]}>
        <PersonTile {...BIA} invited fadesOut selected={selected} onPress={onPress} />
      </PersonTileGrid>
    );
    const { rerender } = render(tiles(false));
    const user = userEvent.setup();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Bia", description: "ainda não aceitou o convite" }));
    expect(screen.getByRole("status")).toHaveTextContent("Bia ainda não aceitou o convite");
    expect(onPress).toHaveBeenCalledOnce();

    rerender(tiles(true));
    await user.click(screen.getByRole("button", { name: "Bia", pressed: true }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(onPress).toHaveBeenCalledTimes(2);
  });

  it("says under the faces why somebody cannot be picked, and does not pick them", async () => {
    const onPress = vi.fn();
    render(
      <PersonTileGrid label="Quem pagou" words={["Zeca"]}>
        <PersonTile {...ZECA} whyNot={ZECA_CANNOT} onPress={onPress} />
      </PersonTileGrid>,
    );
    const tile = screen.getByRole("button", { name: "Zeca", description: ZECA_CANNOT });
    expect(tile).toHaveAttribute("aria-disabled", "true");
    await userEvent.setup().click(tile);
    expect(screen.getByRole("status")).toHaveTextContent(ZECA_CANNOT);
    expect(onPress).not.toHaveBeenCalled();
  });

  it("says one thing at a time, and nothing once another face is tapped", async () => {
    const luCannot = "Lu ainda não tem cadastro";
    render(
      <PersonTileGrid label="Quem pagou" words={["Zeca", "Lu", "Bia", "Mais gente"]}>
        <PersonTile {...ZECA} whyNot={ZECA_CANNOT} onPress={vi.fn()} />
        <PersonTile {...ZECA} id="g2" name="Lu" label="Lu" whyNot={luCannot} onPress={vi.fn()} />
        <PersonTile {...BIA} selected={false} onPress={vi.fn()} />
        <AddPersonTile label="Mais gente" onPress={vi.fn()} />
      </PersonTileGrid>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Zeca" }));
    await user.click(screen.getByRole("button", { name: "Lu" }));
    expect(screen.getByRole("status")).toHaveTextContent(luCannot);

    await user.click(screen.getByRole("button", { name: "Bia" }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Zeca" }));
    await user.click(screen.getByRole("button", { name: "Mais gente" }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("stops saying it by itself after a few seconds, counted from the last tap", () => {
    vi.useFakeTimers();
    render(
      <PersonTileGrid label="Quem pagou" words={["Zeca"]}>
        <PersonTile {...ZECA} whyNot={ZECA_CANNOT} onPress={vi.fn()} />
      </PersonTileGrid>,
    );
    const tile = screen.getByRole("button", { name: "Zeca" });
    fireEvent.click(tile);
    act(() => vi.advanceTimersByTime(3000));
    fireEvent.click(tile);
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.getByRole("status")).toHaveTextContent(ZECA_CANNOT);
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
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
