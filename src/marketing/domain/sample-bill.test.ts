import { describe, expect, it } from "vitest";
import { applyItemEdits } from "@/rooms/domain/item-edits";
import { pickLine } from "@/rooms/domain/old-board/pick-line";
import type { RoomView } from "@/rooms/domain/room";
import { roomLines } from "@/rooms/domain/room-lines";
import { projectRoomMoney } from "@/rooms/domain/room-preview";
import { printedBill, visitorRoom, VISITOR } from "./sample-bill";

function pick(view: RoomView, description: string): RoomView {
  const line = roomLines(view.room.items).find((candidate) =>
    candidate.kind === "units" ? candidate.items[0].description === description : candidate.item.description === description,
  );
  if (!line) throw new Error(`${description} is not on the bill`);
  const picked = pickLine(view, line, { kind: "person", participantId: VISITOR.id });
  if (picked.kind === "refused") throw new Error(`${description} was refused`);
  return applyItemEdits(view, Object.fromEntries(picked.changes.map(({ itemId, edit }) => [itemId, edit])));
}

function centsByPerson(view: RoomView): Record<string, number> {
  const money = projectRoomMoney(view.room);
  if (!money.ok) throw new Error(money.issue.code);
  return Object.fromEntries(Object.entries(money.value.byParticipant).map(([id, person]) => [id, person.withFeeCents]));
}

describe("bar bill", () => {
  it("prints the same items and total the phone splits", () => {
    const { lines, totalCents } = printedBill();
    expect(lines.map(({ description, quantity, cents }) => `${quantity} ${description} ${cents}`)).toEqual([
      "1 Picanha na chapa 8990",
      "1 Porção de fritas 3200",
      "5 Chopp 300ml 6450",
      "2 Caipirinha 3600",
      "1 Guaraná lata 750",
    ]);
    expect(totalCents).toBe(25289);
    const { room } = visitorRoom();
    expect(room.totalCents).toBe(25289);
    expect(room.items.reduce((sum, item) => sum + item.totalPriceCents, 0)).toBe(22990);
  });

  it("takes the visitor from nothing to the amount on the bill", () => {
    const empty = visitorRoom();
    expect(centsByPerson(empty)[VISITOR.id]).toBe(0);
    const marked = ["Porção de fritas", "Caipirinha", "Guaraná lata"].reduce(pick, empty);
    expect(centsByPerson(marked)).toEqual({
      "0": 6157,
      "1": 8434,
      "2": 3685,
      "3": 7013,
    });
  });
});
