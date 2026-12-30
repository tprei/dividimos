import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/shared/device/haptics", () => ({ haptics: { selectionChanged: vi.fn() } }));

import { AmountRuler } from "./amount-ruler";

/** R$ 172,38 has a tick every R$ 1,00, seven pixels apart. */
const TICK_PX = 7;

function setup(start: number, maxCents = 17238) {
  const onChange = vi.fn();
  function Harness() {
    const [cents, setCents] = useState(start);
    return (
      <AmountRuler
        maxCents={maxCents}
        valueCents={cents}
        label="Valor"
        onChange={(next) => {
          onChange(next);
          setCents(next);
        }}
      />
    );
  }
  render(<Harness />);
  const scroller = screen.getByTestId("amount-ruler");
  const slideTo = (reais: number) => {
    scroller.scrollLeft = reais * TICK_PX;
    fireEvent.scroll(scroller);
  };
  return { onChange, scroller, slideTo, slider: screen.getByRole("slider", { name: "Valor" }) };
}

describe("AmountRuler", () => {
  it("starts with the pointer on the amount", () => {
    const { scroller } = setup(5000);
    expect(scroller.scrollLeft).toBe(50 * TICK_PX);
  });

  it("reads whole reais while sliding and the exact half and whole when it comes close", () => {
    const { onChange, slideTo } = setup(17238);
    slideTo(50.2);
    expect(onChange).toHaveBeenLastCalledWith(5000);
    slideTo(87);
    expect(onChange).toHaveBeenLastCalledWith(8619);
    slideTo(171.5);
    expect(onChange).toHaveBeenLastCalledWith(17238);
  });

  it("keeps an exact amount that sits between two ticks until someone slides", () => {
    const { onChange, scroller } = setup(3712);
    fireEvent.scroll(scroller);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("does not pull the scale away from the finger", () => {
    const { scroller, slideTo } = setup(17238);
    slideTo(50.3);
    expect(scroller.scrollLeft).toBeCloseTo(50.3 * TICK_PX);
  });

  it("moves a whole tick when a screen reader steps by one cent", () => {
    const { onChange, slider } = setup(5000);
    fireEvent.change(slider, { target: { value: "5001" } });
    expect(onChange).toHaveBeenLastCalledWith(5100);
    fireEvent.change(slider, { target: { value: "5099" } });
    expect(onChange).toHaveBeenLastCalledWith(5000);
  });

  it("moves tick by tick with the keyboard and jumps to both ends", () => {
    const { onChange, slider } = setup(3712);
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith(3800);
    fireEvent.keyDown(slider, { key: "PageUp" });
    expect(onChange).toHaveBeenLastCalledWith(4800);
    fireEvent.keyDown(slider, { key: "End" });
    expect(onChange).toHaveBeenLastCalledWith(17238);
    fireEvent.keyDown(slider, { key: "Home" });
    expect(onChange).toHaveBeenLastCalledWith(100);
    expect(slider).toHaveAttribute("aria-valuetext", "R$\u00a01,00");
  });
});
