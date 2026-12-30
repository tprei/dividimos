import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ComputedAmount, type ComputedAmountPerson } from "./computed-amount";

const people = new Map<string, ComputedAmountPerson>([
  ["p-mari", { displayName: "Mari", avatarUrl: null }],
  ["p-ana", { displayName: "Ana", avatarUrl: null, isViewer: true }],
  ["p-joao", { displayName: "João", avatarUrl: null }],
]);

describe("ComputedAmount", () => {
  it("opens the calculation with each operand, the people it is divided among, and the result", async () => {
    const user = userEvent.setup();
    render(
      <ComputedAmount
        cents={3334}
        label="Por pessoa"
        people={people}
        explanation={{
          operands: [
            { op: "start", label: "Porção de camarão", cents: 9000 },
            { op: "add", label: "Taxa de serviço (10%)", cents: 1002 },
            { op: "divide", label: "3 pessoas", people: ["p-ana", "p-mari", "p-gone", "p-joao"] },
          ],
          resultCents: 3334,
        }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "R$ 33,34 ver cálculo" }));

    const calculation = await screen.findByRole("dialog");
    expect(within(calculation).getByText("Porção de camarão")).toBeVisible();
    expect(within(calculation).getByText("R$ 90,00")).toBeVisible();
    expect(within(calculation).getByText("Taxa de serviço (10%)")).toBeVisible();
    expect(within(calculation).getByText("R$ 10,02")).toBeVisible();
    expect(within(calculation).getByText("3 pessoas")).toBeVisible();
    expect(within(calculation).getByText("Mari, João e você")).toBeVisible();
    expect(within(calculation).getByText("Por pessoa")).toBeVisible();
    expect(within(calculation).getByText("R$ 33,34")).toBeVisible();
  });

  it("reads a discount as money taken off", async () => {
    const user = userEvent.setup();
    render(
      <ComputedAmount
        cents={3875}
        label="Sua parte"
        explanation={{
          operands: [
            { op: "start", label: "Feijoada", cents: 4500 },
            { op: "subtract", label: "Desconto", cents: 625 },
          ],
          resultCents: 3875,
        }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "R$ 38,75 ver cálculo" }));

    const terms = within(await screen.findByRole("dialog")).getAllByRole("term");
    expect(terms.map(({ textContent }) => textContent)).toEqual(["Feijoada", "−menos Desconto", "=Sua parte"]);
  });

  it("shows a plain amount when there is nothing to explain", () => {
    render(<ComputedAmount cents={3334} label="Sua parte" explanation={{ operands: [], resultCents: 0 }} />);

    expect(screen.getByText("R$ 33,34")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
