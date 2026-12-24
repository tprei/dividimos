import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RoomActivity } from "./room-activity";

describe("RoomActivity", () => {
  it("announces activity politely and omits the connection dot offline", () => {
    render(
      <RoomActivity
        activity={{ kind: "updated", revision: 2, observedAt: 1 }}
        participants={[]}
        items={[]}
        selfParticipantId="a"
        connected={false}
      />,
    );
    expect(screen.getByText("Sala atualizada")).toHaveAttribute("aria-live", "polite");
    expect(screen.queryByLabelText("Conectado")).not.toBeInTheDocument();
  });
});
