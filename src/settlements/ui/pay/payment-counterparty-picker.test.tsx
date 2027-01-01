import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { person } from "@/test/store-fixtures";
import { PaymentCounterpartyPicker } from "./payment-counterparty-picker";

const ana = person({ id: "ana", handle: "ana", name: "Ana" });
const bia = person({ id: "bia", handle: "bia", name: "Bia" });

function renderPicker(selectedId: string) {
  const onPick = vi.fn();
  render(
    <PaymentCounterpartyPicker
      people={[ana, bia]}
      guests={[{ id: "guest-joao", name: "João" }]}
      selectedId={selectedId}
      onPick={onPick}
      names={new Map()}
      shortNames={new Map()}
      disabled={false}
    />,
  );
  return onPick;
}

const radio = (name: string) => screen.getByRole("radio", { name });

describe("PaymentCounterpartyPicker with a guest", () => {
  it("takes End to the last member, not to the guest", async () => {
    const user = userEvent.setup();
    const onPick = renderPicker("ana");

    radio("Ana").focus();
    await user.keyboard("{End}");

    expect(onPick).toHaveBeenCalledExactlyOnceWith(bia);
    expect(radio("Bia")).toHaveFocus();
  });

  it("wraps the right arrow from the last member to the first", async () => {
    const user = userEvent.setup();
    const onPick = renderPicker("bia");

    radio("Bia").focus();
    await user.keyboard("{ArrowRight}");

    expect(onPick).toHaveBeenCalledExactlyOnceWith(ana);
    expect(radio("Ana")).toHaveFocus();
  });

  it("says why a tapped guest cannot be picked", async () => {
    const user = userEvent.setup();
    const onPick = renderPicker("ana");

    await user.click(radio("João"));

    expect(onPick).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("João ainda não tem cadastro");
  });
});
